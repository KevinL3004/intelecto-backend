/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('../ventas/consulta-venta', () => ({
  consultarVenta: jest.fn(),
  datosEmpresa: jest.fn(async () => ({ nombre: 'Intelecto' })),
}));
import { falsoDs } from '../../../test/unit/nest-mocks';
import { CorreoService } from './correo.service';

const PEND = { id: 1, ventaId: null, destinatario: 'a@b.com', intentos: 1 };

function montar(pendientes: unknown[], enviar: jest.Mock, habilitado = 'true') {
  const { ds, query, manager } = falsoDs((sql) =>
    /RETURNING id, venta_id/.test(sql) ? pendientes : [],
  );
  const config = {
    get: (k: string) => ({ CORREO_HABILITADO: habilitado, CORREO_REMITENTE: 'x@y.com' })[k],
  };
  const svc = new CorreoService(ds as never, config as never);
  (svc as unknown as { transporte: unknown }).transporte = { enviar };
  return { svc, query, manager };
}

describe('CorreoService - correos de cuenta', () => {
  const datos = {
    username: 'ana',
    enlace: 'https://app/x#token=SECRETO&tipo=recuperacion',
    vigenciaMin: 30,
  };

  it('encolarTransaccional guarda los datos en jsonb sin venta', async () => {
    const { svc, manager } = montar([], jest.fn());
    expect(
      await svc.encolarTransaccional(
        manager as never,
        'RECUPERACION_PASSWORD',
        'A@B.com',
        datos,
        3,
      ),
    ).toBe(true);
    const [sql, params] = (manager.query as jest.Mock).mock.calls[0];
    expect(sql).toMatch(/INSERT INTO correo_saliente/);
    expect(sql).toMatch(/datos/);
    expect(params).toContain('a@b.com');
    expect(params).toContain(JSON.stringify(datos));
    expect(params).toContain('RECUPERACION_PASSWORD');
  });

  it('con CORREO_HABILITADO=false no encola (comportamiento actual)', async () => {
    const { svc, manager } = montar([], jest.fn(), 'false');
    expect(
      await svc.encolarTransaccional(manager as never, 'BIENVENIDA', 'a@b.com', {}, null),
    ).toBe(false);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('ENVIADO: pone datos = NULL', async () => {
    const enviar = jest.fn(async (_m: unknown) => undefined);
    const { svc, query } = montar([{ ...PEND, tipo: 'RECUPERACION_PASSWORD', datos }], enviar);
    await svc.procesar();
    expect(enviar).toHaveBeenCalledTimes(1);
    const msg = enviar.mock.calls[0][0] as { html: string; text: string; to: string };
    expect(msg.to).toBe('a@b.com');
    expect(msg.text).toContain('SECRETO');
    const sql = query.mock.calls.map(([s]) => String(s)).find((s) => /'ENVIADO'/.test(s))!;
    expect(sql).toMatch(/datos = NULL/);
  });

  it('FALLIDO definitivo: pone datos = NULL y el error no lleva el enlace', async () => {
    const enviar = jest.fn(async () => {
      throw Object.assign(new Error('Brevo HTTP 400'), { permanente: true });
    });
    const { svc, query } = montar(
      [{ ...PEND, tipo: 'BIENVENIDA', datos: { ...datos, nombre: 'A', vigenciaHoras: 72 } }],
      enviar,
    );
    await svc.procesar();
    const upd = query.mock.calls.find(([s]) => /ultimo_error = \$3/.test(String(s)))!;
    expect(upd[0]).toMatch(/datos = NULL/);
    expect(JSON.stringify(upd[1])).not.toContain('SECRETO');
    expect(upd[1]).toContain('FALLIDO');
  });

  it('reintento transitorio: conserva datos', async () => {
    const enviar = jest.fn(async () => {
      throw Object.assign(new Error('Brevo HTTP 503'), { permanente: false });
    });
    const { svc, query } = montar(
      [
        {
          ...PEND,
          tipo: 'AVISO_RESET_PASSWORD',
          datos: { username: 'a', fechaIso: '2026-01-01T00:00:00Z' },
        },
      ],
      enviar,
    );
    await svc.procesar();
    const upd = query.mock.calls.find(([s]) => /ultimo_error = \$3/.test(String(s)))!;
    expect(upd[0]).not.toMatch(/datos = NULL/);
    expect(upd[1]).toContain('PENDIENTE');
  });

  it('sin datos en un correo de cuenta: falla definitiva (no se puede reconstruir)', async () => {
    const enviar = jest.fn();
    const { svc, query } = montar([{ ...PEND, tipo: 'BIENVENIDA', datos: null }], enviar);
    await svc.procesar();
    expect(enviar).not.toHaveBeenCalled();
    const upd = query.mock.calls.find(([s]) => /ultimo_error = \$3/.test(String(s)))!;
    expect(upd[1]).toContain('FALLIDO');
  });

  it('el lote pide la columna datos', async () => {
    const { svc, query } = montar([], jest.fn());
    await svc.procesar();
    expect(
      String(query.mock.calls.find(([s]) => /RETURNING id, venta_id/.test(String(s)))![0]),
    ).toMatch(/datos/);
  });

  it('borra tokens vencidos o usados con más de 7 días (como mucho una vez por hora)', async () => {
    const { svc, query } = montar([], jest.fn());
    await svc.mantener();
    await svc.mantener();
    const dels = query.mock.calls
      .map(([s]) => String(s))
      .filter((s) => /DELETE FROM token_password/.test(s));
    expect(dels).toHaveLength(1);
    expect(dels[0]).toMatch(/expira_en < now\(\) - interval '7 days'/);
    expect(dels[0]).toMatch(/usado_en < now\(\) - interval '7 days'/);
  });
});

describe('CorreoService - M3, B3 y envío', () => {
  it('M3: vence los correos de cuenta PENDIENTE más viejos que la vigencia de su token', async () => {
    const { svc, query } = montar([], jest.fn());
    await svc.mantener();
    const [sql, params] = query.mock.calls.find(([s]) => /enlace vencido/.test(String(s)))!;
    expect(sql).toMatch(/estado = 'FALLIDO'/);
    expect(sql).toMatch(/datos = NULL/);
    expect(sql).toMatch(/estado = 'PENDIENTE'/);
    expect(sql).toMatch(/tipo = 'RECUPERACION_PASSWORD'/);
    expect(sql).toMatch(/tipo = 'BIENVENIDA'/);
    expect(params).toEqual([30, 72 * 60]);
  });

  it('M3: la vigencia respeta las variables de entorno', async () => {
    const { ds, query } = falsoDs((sql) => (/RETURNING id, venta_id/.test(sql) ? [] : []));
    const env: Record<string, string> = {
      CORREO_HABILITADO: 'true',
      TOKEN_RECUPERACION_MIN: '10',
      TOKEN_BIENVENIDA_HORAS: '24',
    };
    const svc = new CorreoService(ds as never, { get: (k: string) => env[k] } as never);
    (svc as unknown as { transporte: unknown }).transporte = { enviar: jest.fn() };
    await svc.mantener();
    expect(query.mock.calls.find(([s]) => /enlace vencido/.test(String(s)))![1]).toEqual([
      10, 1440,
    ]);
  });

  it('B3: el error guardado y el log no contienen direcciones de correo', async () => {
    const enviar = jest.fn(async () => {
      throw Object.assign(new Error('550 <padre@correo.com>: buzón inexistente'), {
        permanente: true,
      });
    });
    const { svc, query } = montar(
      [
        {
          ...PEND,
          tipo: 'AVISO_RESET_PASSWORD',
          datos: { username: 'a', fechaIso: '2026-01-01T00:00:00Z' },
        },
      ],
      enviar,
    );
    await svc.procesar();
    const upd = query.mock.calls.find(([s]) => /ultimo_error = \$3/.test(String(s)))!;
    expect(JSON.stringify(upd[1])).not.toContain('padre@correo.com');
    expect(JSON.stringify(upd[1])).toContain('[correo]');
  });

  it('Revisión 6: si falla el UPDATE a ENVIADO no se marca como fallo ni se reprograma', async () => {
    const enviar = jest.fn(async () => undefined);
    const { ds, query } = falsoDs((sql) => {
      if (/RETURNING id, venta_id/.test(sql))
        return [
          {
            ...PEND,
            tipo: 'BIENVENIDA',
            datos: { username: 'a', nombre: 'A', enlace: 'x', vigenciaHoras: 72 },
          },
        ];
      if (/'ENVIADO'/.test(sql)) throw new Error('bd caída');
      return [];
    });
    const svc = new CorreoService(
      ds as never,
      {
        get: (k: string) => ({ CORREO_HABILITADO: 'true', CORREO_REMITENTE: 'x@y.com' })[k],
      } as never,
    );
    (svc as unknown as { transporte: unknown }).transporte = { enviar };
    await svc.procesar();
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.some(([s]) => /ultimo_error = \$3/.test(String(s)))).toBe(false);
  });

  it('Revisión 6: si falla el UPDATE del catch, el lote sigue con el siguiente correo', async () => {
    const enviar = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('x'), { permanente: false }))
      .mockResolvedValue(undefined);
    const dato = { username: 'a', fechaIso: '2026-01-01T00:00:00Z' };
    const { ds } = falsoDs((sql) => {
      if (/RETURNING id, venta_id/.test(sql))
        return [
          { ...PEND, id: 1, tipo: 'AVISO_RESET_PASSWORD', datos: dato },
          { ...PEND, id: 2, tipo: 'AVISO_RESET_PASSWORD', datos: dato },
        ];
      if (/ultimo_error = \$3/.test(sql)) throw new Error('bd caída');
      return [];
    });
    const svc = new CorreoService(
      ds as never,
      {
        get: (k: string) => ({ CORREO_HABILITADO: 'true', CORREO_REMITENTE: 'x@y.com' })[k],
      } as never,
    );
    (svc as unknown as { transporte: unknown }).transporte = { enviar };
    await svc.procesar();
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it('Revisión 1: con 401/403 de Brevo deja un log.error visible sin datos sensibles', async () => {
    const enviar = jest.fn(async () => {
      throw Object.assign(new Error('Brevo HTTP 401 unauthorized'), {
        permanente: false,
        status: 401,
      });
    });
    const { svc } = montar(
      [
        {
          ...PEND,
          tipo: 'AVISO_RESET_PASSWORD',
          datos: { username: 'a', fechaIso: '2026-01-01T00:00:00Z' },
        },
      ],
      enviar,
    );
    const error = jest
      .spyOn((svc as unknown as { log: { error: () => void } }).log, 'error')
      .mockImplementation(() => undefined);
    await svc.procesar();
    expect(error).toHaveBeenCalledTimes(1);
    const msg = String((error.mock.calls[0] as unknown[])[0]);
    expect(msg).toContain('BREVO_API_KEY');
    expect(msg).toContain('allowlist de IP');
    expect(msg).not.toContain('a@b.com');
  });
});

describe('CorreoService - mantenimiento independiente del transporte', () => {
  afterEach(() => jest.useRealTimers());

  it('con CORREO_HABILITADO=false, onModuleInit igual vence enlaces y limpia tokens', async () => {
    const { svc, query } = montar([], jest.fn(), 'false');
    svc.onModuleInit();
    await new Promise((r) => setImmediate(r));
    const sqls = query.mock.calls.map(([s]) => String(s));
    expect(sqls.some((s) => /enlace vencido/.test(s))).toBe(true);
    expect(sqls.some((s) => /DELETE FROM token_password/.test(s))).toBe(true);
    // Sin transporte no se toma ningún lote para enviar.
    expect(sqls.some((s) => /RETURNING id, venta_id/.test(s))).toBe(false);
    svc.onModuleDestroy();
  });

  it('con el correo deshabilitado, el vencimiento se repite en un intervalo propio', async () => {
    jest.useFakeTimers();
    const { svc, query } = montar([], jest.fn(), 'false');
    svc.onModuleInit();
    await jest.advanceTimersByTimeAsync(0);
    const antes = query.mock.calls.filter(([s]) => /enlace vencido/.test(String(s))).length;
    await jest.advanceTimersByTimeAsync(15_000);
    const despues = query.mock.calls.filter(([s]) => /enlace vencido/.test(String(s))).length;
    expect(despues).toBe(antes + 1);
    svc.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(query.mock.calls.filter(([s]) => /enlace vencido/.test(String(s))).length).toBe(despues);
  });

  it('procesar() ya no duplica el mantenimiento (lo hace mantener())', async () => {
    const { svc, query } = montar([], jest.fn());
    await svc.procesar();
    expect(query.mock.calls.some(([s]) => /enlace vencido/.test(String(s)))).toBe(false);
  });
});
