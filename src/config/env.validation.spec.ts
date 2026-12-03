import 'reflect-metadata';
import { validateEnv } from './env.validation';

const base = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://x',
  JWT_SECRET: 'a'.repeat(32),
  CORS_ORIGIN: 'http://localhost:4200',
};
const smtp = { SMTP_HOST: 'h', SMTP_USUARIO: 'u', SMTP_PASSWORD: 'p' };
const FRONT = { FRONTEND_URL: 'https://app.x.com' };
const ok = (o: Record<string, unknown>) => () => validateEnv({ ...base, ...o });

describe('validateEnv - correo', () => {
  it('correo deshabilitado no exige nada', () => {
    expect(ok({ CORREO_HABILITADO: 'false' })).not.toThrow();
  });

  describe('smtp (por defecto)', () => {
    it('exige SMTP_* y remitente', () => {
      expect(ok({ CORREO_HABILITADO: 'true' })).toThrow(/SMTP_HOST.*CORREO_REMITENTE/);
      expect(
        ok({ CORREO_HABILITADO: 'true', ...smtp, ...FRONT, CORREO_REMITENTE: 'a@b.com' }),
      ).not.toThrow();
    });
    it('no exige BREVO_API_KEY', () => {
      expect(
        ok({
          CORREO_HABILITADO: 'true',
          CORREO_PROVEEDOR: 'smtp',
          ...smtp,
          ...FRONT,
          CORREO_REMITENTE: 'a@b.com',
        }),
      ).not.toThrow();
    });
    it('mantiene regla de TLS en producción', () => {
      expect(
        ok({
          NODE_ENV: 'production',
          DATABASE_SSL: 'true',
          CORS_ORIGIN: 'https://x.com',
          DATABASE_URL: 'postgres://prod',
          JWT_SECRET: 'z'.repeat(40),
          CORREO_HABILITADO: 'true',
          ...smtp,
          CORREO_REMITENTE: 'a@b.com',
          SMTP_REQUIERE_TLS: 'false',
        }),
      ).toThrow(/SMTP_REQUIERE_TLS/);
    });
  });

  describe('brevo-api', () => {
    const b = { CORREO_HABILITADO: 'true', CORREO_PROVEEDOR: 'brevo-api' };
    it('no exige SMTP_* pero sí BREVO_API_KEY y remitente', () => {
      expect(ok({ ...b, ...FRONT, BREVO_API_KEY: 'k', CORREO_REMITENTE: 'a@b.com' })).not.toThrow();
      expect(ok({ ...b, CORREO_REMITENTE: 'a@b.com' })).toThrow(/BREVO_API_KEY/);
      expect(ok({ ...b, BREVO_API_KEY: 'k' })).toThrow(/CORREO_REMITENTE/);
      expect(ok({ ...b })).not.toThrow(/SMTP_/);
    });
    it('el mensaje no revela el valor de la key', () => {
      expect(ok({ ...b, BREVO_API_KEY: 'SECRETO-XYZ' })).toThrow(/^((?!SECRETO-XYZ).)*$/s);
    });
  });

  it('rechaza un proveedor desconocido', () => {
    expect(ok({ CORREO_PROVEEDOR: 'sendgrid' })).toThrow(/CORREO_PROVEEDOR/);
  });

  describe('FRONTEND_URL (enlaces de los correos de cuenta)', () => {
    const c = {
      CORREO_HABILITADO: 'true',
      CORREO_PROVEEDOR: 'brevo-api',
      BREVO_API_KEY: 'k',
      CORREO_REMITENTE: 'a@b.com',
    };
    const prod = {
      NODE_ENV: 'production',
      DATABASE_SSL: 'true',
      CORS_ORIGIN: 'https://x.com',
      DATABASE_URL: 'postgres://prod',
      JWT_SECRET: 'z'.repeat(40),
    };
    it('es obligatoria con CORREO_HABILITADO=true', () => {
      expect(ok({ ...c })).toThrow(/FRONTEND_URL/);
      expect(ok({ ...c, FRONTEND_URL: 'http://localhost:4200' })).not.toThrow();
    });
    it('con el correo apagado no se exige', () => {
      expect(ok({ CORREO_HABILITADO: 'false' })).not.toThrow();
    });
    it('debe ser una URL http(s) válida', () => {
      expect(ok({ ...c, FRONTEND_URL: 'no-es-url' })).toThrow(/FRONTEND_URL/);
      expect(ok({ ...c, FRONTEND_URL: 'javascript:alert(1)' })).toThrow(/FRONTEND_URL/);
    });
    it('debe ser un origen puro: sin credenciales, path ni query', () => {
      for (const malo of [
        'https://u:p@app.x.com',
        'https://app.x.com/app',
        'https://app.x.com/?a=1',
        'https://app.x.com/#x',
      ])
        expect(ok({ ...c, FRONTEND_URL: malo })).toThrow(/FRONTEND_URL/);
      expect(ok({ ...c, FRONTEND_URL: 'https://app.x.com/' })).not.toThrow();
      expect(ok({ ...c, FRONTEND_URL: 'http://localhost:4200' })).not.toThrow();
    });
    it('en producción solo https', () => {
      expect(ok({ ...prod, ...c, FRONTEND_URL: 'http://app.x.com' })).toThrow(/FRONTEND_URL/);
      expect(ok({ ...prod, ...c, FRONTEND_URL: 'https://app.x.com' })).not.toThrow();
    });
  });

  describe('vigencia de tokens', () => {
    it('TOKEN_RECUPERACION_MIN y TOKEN_BIENVENIDA_HORAS: enteros positivos si se definen', () => {
      expect(ok({ TOKEN_RECUPERACION_MIN: '15', TOKEN_BIENVENIDA_HORAS: '48' })).not.toThrow();
      expect(ok({ TOKEN_RECUPERACION_MIN: '0' })).toThrow(/TOKEN_RECUPERACION_MIN/);
      expect(ok({ TOKEN_BIENVENIDA_HORAS: 'abc' })).toThrow(/TOKEN_BIENVENIDA_HORAS/);
    });
  });
});
