import { enlaceRestablecer, plantillaCuenta } from './plantillas-cuenta';

const XSS = '<script>alert(1)</script>"&\'';

describe('enlaceRestablecer', () => {
  it('arma el enlace con fragmento (no llega a logs de servidores)', () => {
    expect(enlaceRestablecer('https://app.x.com/', 'T0K', 'recuperacion')).toBe(
      'https://app.x.com/restablecer-password#token=T0K&tipo=recuperacion',
    );
    expect(enlaceRestablecer('https://app.x.com', 'T0K', 'bienvenida')).toContain(
      'tipo=bienvenida',
    );
  });
});

describe('plantillaCuenta', () => {
  const enlace = 'https://app.x.com/restablecer-password#token=AbC_-1&tipo=recuperacion';

  it('recuperación: enlace, vigencia, aviso de ignorar y trato de usted', () => {
    const r = plantillaCuenta(
      'RECUPERACION_PASSWORD',
      { username: 'ana', enlace, vigenciaMin: 30 },
      'Intelecto',
    );
    expect(r.html).toContain(
      'href="https://app.x.com/restablecer-password#token=AbC_-1&amp;tipo=recuperacion"',
    );
    expect(r.texto).toContain(enlace);
    expect(r.texto).toContain('30 minutos');
    expect(r.texto).toContain('ana');
    expect(r.texto.toLowerCase()).toContain('si usted no lo solicitó');
    expect(r.asunto).toContain('Intelecto');
    expect(r.html).toContain('Restablecer mi contraseña');
    expect(r.html).not.toContain('Crear mi contraseña');
  });

  it('bienvenida: usuario, enlace y vigencia en horas', () => {
    const r = plantillaCuenta(
      'BIENVENIDA',
      { username: 'ana', nombre: 'Ana', enlace, vigenciaHoras: 72 },
      'Intelecto',
    );
    expect(r.texto).toContain('Ana');
    expect(r.texto).toContain('72 horas');
    expect(r.html).toContain('Crear mi contraseña');
    expect(r.html).toContain('ana');
  });

  it('aviso de reset: sin enlace ni contraseña, con usuario y fecha', () => {
    const r = plantillaCuenta(
      'AVISO_RESET_PASSWORD',
      { username: 'ana', fechaIso: '2026-03-04T15:30:00.000Z' },
      'Intelecto',
    );
    expect(r.html).not.toContain('href=');
    expect(r.texto).not.toMatch(/https?:\/\//);
    expect(r.texto).toContain('ana');
    expect(r.texto).toContain('2026');
    expect(r.texto).toContain('contacte al administrador');
  });

  it.each(['RECUPERACION_PASSWORD', 'BIENVENIDA', 'AVISO_RESET_PASSWORD'] as const)(
    '%s escapa todo dato en el HTML',
    (tipo) => {
      const r = plantillaCuenta(
        tipo,
        {
          username: XSS,
          nombre: XSS,
          enlace: `https://x.com/#a=${XSS}`,
          vigenciaMin: 1,
          vigenciaHoras: 1,
          fechaIso: '2026-01-01T00:00:00Z',
        },
        XSS,
      );
      expect(r.html).not.toContain('<script>');
      expect(r.html).toContain('&lt;script&gt;');
      expect(r.html).not.toMatch(/src=|<img|<link|url\(/); // sin recursos externos
    },
  );

  it('falla si faltan los datos', () => {
    expect(() => plantillaCuenta('BIENVENIDA', null, 'X')).toThrow();
  });
});
