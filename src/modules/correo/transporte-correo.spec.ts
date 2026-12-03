import {
  BREVO_URL,
  ErrorCorreo,
  TransporteBrevo,
  TransporteSmtp,
  crearTransporte,
  enmascararCorreos,
  parsearContacto,
  type MensajeCorreo,
} from './transporte-correo';

const KEY = 'xkeysib-SECRETA-123';
const msg: MensajeCorreo = {
  from: 'Intelecto <ventas@ejemplo.com>',
  replyTo: 'respuestas@ejemplo.com',
  to: 'padre@correo.com',
  subject: 'Comprobante',
  text: 'texto',
  html: '<p>html</p>',
};

const respuesta = (status: number, json?: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (json === undefined) throw new Error('no json');
      return json;
    },
  }) as unknown as Response;

describe('parsearContacto', () => {
  it('separa nombre y correo', () => {
    expect(parsearContacto('Intelecto <a@b.com>')).toEqual({ name: 'Intelecto', email: 'a@b.com' });
    expect(parsearContacto('"Intelecto S.A." <a@b.com>')).toEqual({
      name: 'Intelecto S.A.',
      email: 'a@b.com',
    });
  });
  it('acepta solo el correo', () => {
    expect(parsearContacto(' a@b.com ')).toEqual({ email: 'a@b.com' });
    expect(parsearContacto('<a@b.com>')).toEqual({ email: 'a@b.com' });
  });
});

describe('TransporteBrevo', () => {
  let fetchMock: jest.SpyInstance;
  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());

  it('envía el payload y headers esperados', async () => {
    fetchMock.mockResolvedValue(respuesta(201, { messageId: 'x' }));
    await new TransporteBrevo(KEY).enviar(msg);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(BREVO_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'api-key': KEY,
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      sender: { name: 'Intelecto', email: 'ventas@ejemplo.com' },
      to: [{ email: 'padre@correo.com' }],
      replyTo: { email: 'respuestas@ejemplo.com' },
      subject: 'Comprobante',
      htmlContent: '<p>html</p>',
      textContent: 'texto',
    });
  });

  it('omite replyTo si no hay', async () => {
    fetchMock.mockResolvedValue(respuesta(201, {}));
    await new TransporteBrevo(KEY).enviar({ ...msg, replyTo: undefined });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('replyTo');
  });

  it.each([400, 404, 422])('HTTP %i es permanente', async (status) => {
    fetchMock.mockResolvedValue(
      respuesta(status, { code: 'unauthorized', message: 'Key not found' }),
    );
    const e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorCorreo);
    expect(e.permanente).toBe(true);
    expect(e.message).toContain(`HTTP ${status}`);
    expect(e.message).toContain('unauthorized: Key not found');
  });

  it.each([401, 403, 408, 429, 500, 502, 503])('HTTP %i es transitorio', async (status) => {
    fetchMock.mockResolvedValue(respuesta(status, { code: 'x', message: 'y' }));
    const e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.permanente).toBe(false);
  });

  it('timeout y error de red son transitorios', async () => {
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }),
    );
    let e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.permanente).toBe(false);
    expect(e.message).toContain('TimeoutError');
    fetchMock.mockRejectedValueOnce(
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
    );
    e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.permanente).toBe(false);
    expect(e.message).toContain('ENOTFOUND');
  });

  it('el error nunca contiene la key, el destinatario ni el contenido', async () => {
    fetchMock.mockResolvedValue(
      respuesta(400, {
        code: 'invalid_parameter',
        message: `email padre@correo.com no válido ${'x'.repeat(500)}`,
      }),
    );
    const e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.message).not.toContain(KEY);
    expect(e.message).not.toContain('padre@correo.com');
    expect(e.message).not.toContain('<p>html</p>');
    expect(e.message.length).toBeLessThan(200);
    fetchMock.mockRejectedValue(new Error(`boom ${KEY}`));
    const e2 = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e2.message).not.toContain(KEY);
  });

  it('cuerpo de error no JSON: solo código HTTP', async () => {
    fetchMock.mockResolvedValue(respuesta(502));
    const e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.message).toBe('Brevo HTTP 502');
  });
});

describe('ErrorCorreo / enmascararCorreos', () => {
  it('401 y 403 llevan el status para que el servicio avise a operación', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(respuesta(401, { code: 'unauthorized', message: 'x' }));
    const e = await new TransporteBrevo(KEY).enviar(msg).catch((x) => x);
    expect(e.status).toBe(401);
    jest.restoreAllMocks();
  });
  it('enmascara cualquier correo del texto', () => {
    expect(enmascararCorreos('rechazado a@b.com y <c@d.org>.')).toBe(
      'rechazado [correo] y <[correo]>.'.replace('<[correo]>', '<[correo]>'),
    );
    expect(enmascararCorreos('sin correos')).toBe('sin correos');
  });
});

describe('crearTransporte', () => {
  const env = (o: Record<string, string | undefined>) => (k: string) => o[k];
  it('brevo-api -> TransporteBrevo', () => {
    expect(
      crearTransporte(env({ CORREO_PROVEEDOR: 'brevo-api', BREVO_API_KEY: KEY })),
    ).toBeInstanceOf(TransporteBrevo);
  });
  it('por defecto (ausente o vacío) y smtp -> TransporteSmtp', () => {
    for (const p of [{}, { CORREO_PROVEEDOR: '' }, { CORREO_PROVEEDOR: 'smtp' }]) {
      const t = crearTransporte(env({ SMTP_HOST: 'h', ...p }));
      expect(t).toBeInstanceOf(TransporteSmtp);
      t.cerrar?.();
    }
  });
});
