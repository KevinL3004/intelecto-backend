import { esc } from './plantilla-comprobante';

export type TipoCorreoCuenta = 'BIENVENIDA' | 'RECUPERACION_PASSWORD' | 'AVISO_RESET_PASSWORD';

/** Enlace del frontend; el token va en el fragmento (#) para que no llegue a logs de servidores. */
export const enlaceRestablecer = (
  frontendUrl: string,
  token: string,
  tipo: 'recuperacion' | 'bienvenida',
) => `${frontendUrl.replace(/\/+$/, '')}/restablecer-password#token=${token}&tipo=${tipo}`;

const fechaHora = (iso: unknown) =>
  new Intl.DateTimeFormat('es-GT', {
    timeZone: 'America/Guatemala',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(String(iso)));

const marco = (
  empresa: string,
  titulo: string,
  cuerpo: string,
) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title></head>
<body style="margin:0;padding:16px;background:#fafafa;font-family:Arial,Helvetica,sans-serif;color:#18181b">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;padding:20px">
    <p style="margin:0;font-size:20px;font-weight:700;text-align:center">${esc(empresa)}</p>
    <p style="margin:12px 0 0;text-align:center;color:#52525b">${esc(titulo)}</p>
    ${cuerpo}
  </div>
</body></html>`;

const boton = (enlace: string, etiqueta: string) =>
  `<p style="margin:20px 0;text-align:center"><a href="${esc(enlace)}" style="display:inline-block;padding:10px 20px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${esc(etiqueta)}</a></p>
    <p style="margin:0;font-size:12px;color:#52525b;word-break:break-all">Si el botón no funciona, copie este enlace en su navegador:<br>${esc(enlace)}</p>`;

const vigencia = (d: Record<string, unknown>) =>
  d.vigenciaHoras ? `${Number(d.vigenciaHoras)} horas` : `${Number(d.vigenciaMin)} minutos`;

/** Arma asunto, HTML y texto de los correos de cuenta. Todo dato se escapa en el HTML. */
export function plantillaCuenta(
  tipo: TipoCorreoCuenta,
  datos: Record<string, unknown> | null,
  empresa: string,
) {
  if (!datos) throw new Error('Faltan los datos del correo');
  const usuario = String(datos.username ?? '');
  const enlace = String(datos.enlace ?? '');

  if (tipo === 'BIENVENIDA') {
    const asunto = `Bienvenido a ${empresa}: cree su contraseña`;
    const nombre = String(datos.nombre ?? '');
    const texto = [
      `Hola ${nombre},`,
      '',
      `Se creó una cuenta para usted en ${empresa}. Su usuario es: ${usuario}`,
      `Cree su contraseña con este enlace (vence en ${vigencia(datos)}):`,
      enlace,
    ].join('\n');
    const html = marco(
      empresa,
      'Bienvenido',
      `<p style="margin:16px 0 0">Hola ${esc(nombre)},</p>
    <p>Se creó una cuenta para usted. Su usuario es: <strong style="font-family:monospace">${esc(usuario)}</strong></p>
    <p>Cree su contraseña con el siguiente enlace. Vence en ${esc(vigencia(datos))}.</p>
    ${boton(enlace, 'Crear mi contraseña')}`,
    );
    return { asunto, html, texto };
  }

  if (tipo === 'RECUPERACION_PASSWORD') {
    const asunto = `Restablezca su contraseña · ${empresa}`;
    const texto = [
      `Recibimos una solicitud para restablecer la contraseña del usuario ${usuario}.`,
      `Use este enlace (vence en ${vigencia(datos)}):`,
      enlace,
      '',
      'Si usted no lo solicitó, ignore este correo: su contraseña no cambiará.',
    ].join('\n');
    const html = marco(
      empresa,
      'Restablecer contraseña',
      `<p style="margin:16px 0 0">Recibimos una solicitud para restablecer la contraseña del usuario <strong style="font-family:monospace">${esc(usuario)}</strong>.</p>
    <p>El enlace vence en ${esc(vigencia(datos))}.</p>
    ${boton(enlace, 'Restablecer mi contraseña')}
    <p style="margin:16px 0 0;font-size:13px;color:#52525b">Si usted no lo solicitó, ignore este correo: su contraseña no cambiará.</p>`,
    );
    return { asunto, html, texto };
  }

  // AVISO_RESET_PASSWORD: sin contraseña ni enlace.
  const asunto = `Su contraseña fue restablecida · ${empresa}`;
  const cuando = fechaHora(datos.fechaIso);
  const texto = [
    `Un administrador restableció la contraseña del usuario ${usuario} el ${cuando}.`,
    'Se le pedirá cambiarla al iniciar sesión.',
    '',
    'Si no reconoce este cambio, contacte al administrador.',
  ].join('\n');
  const html = marco(
    empresa,
    'Contraseña restablecida',
    `<p style="margin:16px 0 0">Un administrador restableció la contraseña del usuario <strong style="font-family:monospace">${esc(usuario)}</strong> el ${esc(cuando)}.</p>
    <p>Se le pedirá cambiarla al iniciar sesión.</p>
    <p style="margin:16px 0 0;font-size:13px;color:#52525b">Si no reconoce este cambio, contacte al administrador.</p>`,
  );
  return { asunto, html, texto };
}
