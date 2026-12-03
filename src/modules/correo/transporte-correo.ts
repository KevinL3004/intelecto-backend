import nodemailer, { type Transporter } from 'nodemailer';

/** Mensaje listo para enviar, independiente del proveedor. `from` y `replyTo` en formato "Nombre <correo>" o "correo". */
export interface MensajeCorreo {
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Contrato mínimo de un transporte: lanza si no se pudo enviar. `permanente` = no reintentar. */
export interface TransporteCorreo {
  enviar(msg: MensajeCorreo): Promise<void>;
  cerrar?(): void;
}

/** Enmascara direcciones de correo en un texto (errores del proveedor): nunca deben guardarse ni registrarse. */
export const enmascararCorreos = (s: string) => s.replace(/[^\s<>"']+@[^\s<>"']+/g, '[correo]');

export class ErrorCorreo extends Error {
  constructor(
    message: string,
    readonly permanente: boolean,
    /** Código HTTP del proveedor (solo API), para que el servicio avise de credenciales rechazadas. */
    readonly status?: number,
  ) {
    super(message);
  }
}

export type ProveedorCorreo = 'smtp' | 'brevo-api';
export const PROVEEDORES_CORREO: readonly ProveedorCorreo[] = ['smtp', 'brevo-api'];

/** Lee CORREO_PROVEEDOR; vacío o ausente = smtp (comportamiento histórico). */
export const proveedorDe = (v?: string): string => String(v ?? '').trim() || 'smtp';

export interface Contacto {
  name?: string;
  email: string;
}

/** "Intelecto <a@b.com>" -> {name, email}; "a@b.com" -> {email}. */
export function parsearContacto(s: string): Contacto {
  const m = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(s);
  if (m) return m[1].trim() ? { name: m[1].trim(), email: m[2] } : { email: m[2] };
  return { email: s.trim() };
}

// ---------------------------------------------------------------- SMTP

export interface OpcionesSmtp {
  host?: string;
  puerto: number;
  tls: boolean;
  usuario?: string;
  password?: string;
}

export class TransporteSmtp implements TransporteCorreo {
  private readonly t: Transporter;

  constructor(o: OpcionesSmtp) {
    const seguro = o.puerto === 465;
    this.t = nodemailer.createTransport({
      host: o.host,
      port: o.puerto,
      secure: seguro, // 465: TLS desde el inicio; 587: STARTTLS obligatorio (requireTLS)
      requireTLS: !seguro && o.tls,
      ignoreTLS: !o.tls, // solo para pruebas locales; prohibido en producción (env.validation)
      auth: { user: o.usuario, pass: o.password },
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      pool: true,
      maxConnections: 2,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }

  async enviar(msg: MensajeCorreo) {
    try {
      await this.t.sendMail(msg);
    } catch (e) {
      const err = e as Error & { responseCode?: number };
      // 5xx = rechazo definitivo (p. ej. buzón inexistente): no tiene sentido reintentar.
      throw new ErrorCorreo(err.message, err.responseCode !== undefined && err.responseCode >= 500);
    }
  }

  cerrar() {
    this.t.close();
  }
}

// ---------------------------------------------------------------- Brevo API (HTTPS 443)

export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

export class TransporteBrevo implements TransporteCorreo {
  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  async enviar(msg: MensajeCorreo) {
    const cuerpo = {
      sender: parsearContacto(msg.from),
      to: [parsearContacto(msg.to)],
      ...(msg.replyTo ? { replyTo: parsearContacto(msg.replyTo) } : {}),
      subject: msg.subject,
      htmlContent: msg.html,
      textContent: msg.text,
    };
    let res: Response;
    try {
      res = await fetch(BREVO_URL, {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      // Timeout o red: transitorio. Solo el tipo de error, nunca el mensaje completo.
      const err = e as Error & { cause?: { code?: string } };
      throw new ErrorCorreo(
        `Brevo sin respuesta (${err.name}${err.cause?.code ? ` ${err.cause.code}` : ''})`,
        false,
      );
    }
    if (res.ok) return;

    let detalle = '';
    try {
      const j = (await res.json()) as { code?: unknown; message?: unknown };
      detalle = enmascararCorreos(
        [j.code, j.message].filter((x) => typeof x === 'string').join(': '),
      )
        .replace(/\s+/g, ' ')
        .slice(0, 150);
    } catch {
      /* cuerpo no JSON: se informa solo el código HTTP */
    }
    // Transitorios: 401/403 (clave, allowlist de IP o remitente: se arreglan sin perder el correo),
    // 408, 429 y 5xx. Resto de 4xx (400/404/422...): el mensaje en sí es inválido, permanentes.
    const transitorio = [401, 403, 408, 429].includes(res.status) || res.status >= 500;
    throw new ErrorCorreo(
      `Brevo HTTP ${res.status}${detalle ? ` ${detalle}` : ''}`,
      !transitorio,
      res.status,
    );
  }
}

// ---------------------------------------------------------------- Selección

/** Crea el transporte según CORREO_PROVEEDOR. `get` lee variables de entorno. */
export function crearTransporte(get: (clave: string) => string | undefined): TransporteCorreo {
  if (proveedorDe(get('CORREO_PROVEEDOR')) === 'brevo-api')
    return new TransporteBrevo(get('BREVO_API_KEY') ?? '');
  return new TransporteSmtp({
    host: get('SMTP_HOST'),
    puerto: Number(get('SMTP_PORT') ?? 587),
    tls: get('SMTP_REQUIERE_TLS') !== 'false',
    usuario: get('SMTP_USUARIO'),
    password: get('SMTP_PASSWORD'),
  });
}
