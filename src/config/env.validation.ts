import { plainToInstance, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Max,
  Min,
  IsString,
  MinLength,
  validateSync,
} from 'class-validator';
import { PROVEEDORES_CORREO, proveedorDe } from '../modules/correo/transporte-correo';

class EnvVars {
  @IsIn(['development', 'production', 'test']) NODE_ENV = 'development';
  @Type(() => Number) @IsInt() @IsOptional() PORT: number = 3000;
  @IsString() @IsNotEmpty() DATABASE_URL: string;
  /** Secreto HS256 del token de acceso: mínimo 32 caracteres (`openssl rand -hex 32`). */
  @IsString() @MinLength(32) JWT_SECRET: string;
  @IsString() @IsNotEmpty() CORS_ORIGIN: string;
  /** Minutos sin actividad tras los cuales la sesión expira (5 a 720; por defecto 30). */
  @Type(() => Number) @IsInt() @Min(5) @Max(720) @IsOptional() SESION_INACTIVIDAD_MIN: number = 30;
  /** Vigencia del enlace de recuperación (minutos; por defecto 30). */
  @Type(() => Number) @IsInt() @Min(1) @Max(1440) @IsOptional() TOKEN_RECUPERACION_MIN?: number;
  /** Vigencia del enlace de bienvenida (horas; por defecto 72). */
  @Type(() => Number) @IsInt() @Min(1) @Max(720) @IsOptional() TOKEN_BIENVENIDA_HORAS?: number;
}

/** Valores de ejemplo que nunca deben llegar a producción. */
const INSEGUROS = ['cambiar', 'changeme', 'secret', 'intelecto_dev', 'admin'];

export function validateEnv(config: Record<string, unknown>) {
  const env = plainToInstance(EnvVars, config, { enableImplicitConversion: true });
  const errores = validateSync(env, { skipMissingProperties: false }).map((e) => e.property);

  const origenes = String(env.CORS_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim());
  if (origenes.some((o) => o === '*' || o === ''))
    errores.push('CORS_ORIGIN (no se permite "*" ni orígenes vacíos)');

  if (env.NODE_ENV === 'production') {
    for (const clave of ['JWT_SECRET', 'DATABASE_URL'] as const) {
      const v = String(env[clave] ?? '').toLowerCase();
      if (INSEGUROS.some((x) => v.includes(x))) errores.push(`${clave} (valor de ejemplo)`);
    }
    if (!bool(String(config.DATABASE_SSL ?? '')))
      errores.push('DATABASE_SSL (debe ser true en producción)');
    if (origenes.some((o) => !o.startsWith('https://')))
      errores.push('CORS_ORIGIN (en producción solo https://)');
  }

  // Correo saliente (comprobantes): si se habilita, todo lo necesario debe estar.
  const proveedor = proveedorDe(String(config.CORREO_PROVEEDOR ?? ''));
  if (!(PROVEEDORES_CORREO as readonly string[]).includes(proveedor))
    errores.push(`CORREO_PROVEEDOR (valores: ${PROVEEDORES_CORREO.join(' | ')})`);
  if (bool(String(config.CORREO_HABILITADO ?? ''))) {
    // brevo-api va por HTTPS: no necesita SMTP_*.
    const requeridas =
      proveedor === 'brevo-api'
        ? ['BREVO_API_KEY', 'CORREO_REMITENTE']
        : ['SMTP_HOST', 'SMTP_USUARIO', 'SMTP_PASSWORD', 'CORREO_REMITENTE'];
    for (const clave of requeridas)
      if (!String(config[clave] ?? '').trim())
        errores.push(`${clave} (requerido con CORREO_HABILITADO)`);
    // Base de los enlaces de los correos de cuenta (restablecer contraseña).
    const front = String(config.FRONTEND_URL ?? '').trim();
    if (!front) errores.push('FRONTEND_URL (requerido con CORREO_HABILITADO)');
    else if (!urlHttp(front, env.NODE_ENV === 'production'))
      errores.push(
        `FRONTEND_URL (origen ${env.NODE_ENV === 'production' ? 'https' : 'http(s)'} sin ruta, credenciales ni parámetros)`,
      );
    if (proveedor === 'smtp') {
      const puerto = Number(config.SMTP_PORT ?? 587);
      if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) errores.push('SMTP_PORT');
      if (env.NODE_ENV === 'production' && String(config.SMTP_REQUIERE_TLS ?? 'true') === 'false')
        errores.push('SMTP_REQUIERE_TLS (en producción el correo siempre va cifrado)');
    }
  }

  if (errores.length)
    // Solo nombres de variables: nunca se imprimen los valores (podrían ser secretos).
    throw new Error(`Variables de entorno inválidas: ${errores.join(', ')}`);
  return config;
}

function urlHttp(v: string, soloHttps: boolean) {
  try {
    const u = new URL(v);
    // Origen puro: sin credenciales, path, query ni fragmento (si no, el enlace del correo se rompe o se manipula).
    if (u.origin !== v.replace(/\/$/, '')) return false;
    return soloHttps ? u.protocol === 'https:' : u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export const bool = (v?: string) => String(v).toLowerCase() === 'true';
