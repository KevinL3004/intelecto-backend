/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
jest.mock('../correo/correo.service', () => ({ CorreoService: class {} }));
jest.mock('./sesiones.service', () => ({ SesionesService: class {} }));
jest.mock('bcryptjs', () => {
  const real = jest.requireActual('bcryptjs');
  // Costo 4 solo en pruebas: con 12 cada hash tarda 1-2 s y, bajo carga, supera el timeout de 5 s.
  return { ...real, hash: jest.fn((p: string) => real.hash(p, 4)), compare: jest.fn(real.compare) };
});
import * as bcrypt from 'bcryptjs';
import { falsoDs } from '../../../test/unit/nest-mocks';
import { hashToken } from './tokens-password.service';
import { RecuperacionService } from './recuperacion.service';

const USUARIO = {
  id: 5,
  username: 'ana',
  correo: 'Ana@Correo.com',
  nombres: 'Ana',
  apellidos: 'P',
};
const TOKEN_FILA = { id: 9, usuarioId: 5, username: 'ana', proposito: 'RECUPERACION' };

interface Opc {
  habilitado?: boolean;
  usuarios?: unknown[];
  recientes?: number;
  fila?: unknown;
}

function montar(o: Opc = {}) {
  const { ds, query, manager } = falsoDs((sql) => {
    if (/FROM usuario u\s+JOIN persona/.test(sql)) return o.usuarios ?? [];
    if (/count\(\*\)/.test(sql)) return [{ n: o.recientes ?? 0 }];
    if (/FROM token_password t/.test(sql)) return o.fila ? [o.fila] : [];
    return [];
  });
  const tokens = { generar: jest.fn(async () => 'TOKEN-CLARO'), vigenciaMin: jest.fn(() => 30) };
  const correo = { habilitado: o.habilitado ?? true, encolarTransaccional: jest.fn() };
  const sesiones = { revocarTodas: jest.fn(async () => 2) };
  const bitacora = { registrar: jest.fn() };
  const config = { get: (k: string) => (k === 'FRONTEND_URL' ? 'https://app.x.com' : undefined) };
  const svc = new RecuperacionService(
    ds as never,
    config as never,
    tokens as never,
    correo as never,
    sesiones as never,
    bitacora as never,
  );
  return { svc, query, manager, tokens, correo, sesiones, bitacora };
}

describe('RecuperacionService.solicitar', () => {
  it('cuenta válida: crea token RECUPERACION y encola el correo con el enlace (sin enviar en línea)', async () => {
    const t = montar({ usuarios: [USUARIO] });
    await t.svc.procesarSolicitud('  ANA ', '1.1.1.1');
    expect(t.tokens.generar).toHaveBeenCalledWith(t.manager, 5, 'RECUPERACION');
    expect(t.correo.encolarTransaccional).toHaveBeenCalledTimes(1);
    const [, tipo, dest, datos] = t.correo.encolarTransaccional.mock.calls[0] as unknown[];
    expect(tipo).toBe('RECUPERACION_PASSWORD');
    expect(dest).toBe('Ana@Correo.com'); // encolarTransaccional lo normaliza a minúsculas
    expect(datos).toEqual({
      username: 'ana',
      enlace: 'https://app.x.com/restablecer-password#token=TOKEN-CLARO&tipo=recuperacion',
      vigenciaMin: 30,
    });
  });

  it('el identificador se recorta y se pasa en minúsculas a la consulta', async () => {
    const t = montar();
    await t.svc.procesarSolicitud('  ANA@Correo.COM ', 'ip');
    const q = t.query.mock.calls.find(([s]) => /FROM usuario u\s+JOIN persona/.test(s))!;
    expect(q[1]).toEqual(['ana@correo.com']);
  });

  it('cuenta inexistente / sin correo / inactiva: misma respuesta (void), sin token ni correo', async () => {
    for (const usuarios of [[], []]) {
      const t = montar({ usuarios });
      await expect(t.svc.procesarSolicitud('nadie', 'ip')).resolves.toBeUndefined();
      expect(t.tokens.generar).not.toHaveBeenCalled();
      expect(t.correo.encolarTransaccional).not.toHaveBeenCalled();
    }
    // La consulta ya filtra inactivos y sin correo: el SQL lo garantiza.
    const t = montar();
    await t.svc.procesarSolicitud('x', 'ip');
    const sql = t.query.mock.calls[0][0] as string;
    expect(sql).toMatch(/u\.activo/);
    expect(sql).toMatch(/p\.correo IS NOT NULL/);
  });

  it('respuesta idéntica con cuenta existente y sin cuenta', async () => {
    const a = await montar({ usuarios: [USUARIO] }).svc.procesarSolicitud('ana', 'ip');
    const b = await montar().svc.procesarSolicitud('nadie', 'ip');
    expect(a).toEqual(b);
  });

  it('no hace bcrypt en ninguna rama', async () => {
    const hash = bcrypt.hash as unknown as jest.Mock;
    const cmp = bcrypt.compare as unknown as jest.Mock;
    hash.mockClear();
    cmp.mockClear();
    await montar({ usuarios: [USUARIO] }).svc.procesarSolicitud('ana', 'ip');
    await montar().svc.procesarSolicitud('nadie', 'ip');
    expect(hash).not.toHaveBeenCalled();
    expect(cmp).not.toHaveBeenCalled();
  });

  it('límite: con 3 tokens en la última hora no crea token ni correo (y no falla)', async () => {
    const t = montar({ usuarios: [USUARIO], recientes: 3 });
    await expect(t.svc.procesarSolicitud('ana', 'ip')).resolves.toBeUndefined();
    expect(t.tokens.generar).not.toHaveBeenCalled();
    expect(t.correo.encolarTransaccional).not.toHaveBeenCalled();
    const cuenta = t.query.mock.calls.find(([s]) => /count\(\*\)/.test(s))!;
    expect(cuenta[0]).toMatch(/proposito = 'RECUPERACION'/);
    expect(cuenta[0]).toMatch(/interval '1 hour'/);
  });

  it('con 2 tokens aún permite el tercero', async () => {
    const t = montar({ usuarios: [USUARIO], recientes: 2 });
    await t.svc.procesarSolicitud('ana', 'ip');
    expect(t.tokens.generar).toHaveBeenCalled();
  });

  it('correo compartido por varios usuarios activos: un correo por usuario', async () => {
    const t = montar({ usuarios: [USUARIO, { ...USUARIO, id: 6, username: 'ana2' }] });
    await t.svc.procesarSolicitud('ana@correo.com', 'ip');
    expect(t.correo.encolarTransaccional).toHaveBeenCalledTimes(2);
    const usuarios = t.correo.encolarTransaccional.mock.calls.map(
      (c) => (c[3] as { username: string }).username,
    );
    expect(usuarios).toEqual(['ana', 'ana2']);
  });

  it('correo deshabilitado: no hace nada', async () => {
    const t = montar({ usuarios: [USUARIO], habilitado: false });
    await t.svc.solicitar('ana', 'ip');
    await new Promise((r) => setImmediate(r));
    expect(t.tokens.generar).not.toHaveBeenCalled();
    expect(t.query).not.toHaveBeenCalled();
  });

  it('la bitácora no lleva el token', async () => {
    const t = montar({ usuarios: [USUARIO] });
    await t.svc.procesarSolicitud('ana', 'ip');
    expect(JSON.stringify(t.bitacora.registrar.mock.calls)).not.toContain('TOKEN-CLARO');
  });
});

describe('RecuperacionService.solicitar - M1 (sin diferencia de tiempo)', () => {
  const colgado = async (p: Promise<unknown>) =>
    Promise.race([p, new Promise((r) => setTimeout(() => r('colgado'), 100))]);

  it('responde sin esperar a la base de datos (rama con y sin cuenta igual)', async () => {
    for (const id of ['ana', 'nadie']) {
      const { ds } = falsoDs(() => new Promise(() => undefined)); // la BD nunca contesta
      const svc = new RecuperacionService(
        ds as never,
        { get: () => undefined } as never,
        {} as never,
        { habilitado: true } as never,
        {} as never,
        { registrar: jest.fn() } as never,
      );
      expect(await colgado(svc.solicitar(id, 'ip'))).toBeUndefined();
    }
  });

  it('un fallo del trabajo en segundo plano no rompe la respuesta ni filtra datos', async () => {
    const { ds } = falsoDs(() => {
      throw new Error('bd caída para ana@correo.com');
    });
    const svc = new RecuperacionService(
      ds as never,
      { get: () => undefined } as never,
      {} as never,
      { habilitado: true } as never,
      {} as never,
      { registrar: jest.fn() } as never,
    );
    await expect(svc.solicitar('ana@correo.com', 'ip')).resolves.toBeUndefined();
    await new Promise((r) => setImmediate(r)); // sin "unhandled rejection"
  });

  it('el trabajo sí se ejecuta en segundo plano', async () => {
    const t = montar({ usuarios: [USUARIO] });
    await t.svc.solicitar('ana', 'ip');
    await new Promise((r) => setTimeout(r, 20));
    expect(t.tokens.generar).toHaveBeenCalled();
  });
});

describe('RecuperacionService.restablecer', () => {
  const NUEVA = 'Zorro-Veloz-4821';

  async function invalido(p: Promise<unknown>) {
    const e = (await p.catch((x) => x)) as {
      getStatus(): number;
      getResponse(): { error: string };
    };
    expect(e.getStatus()).toBe(400);
    expect(e.getResponse().error).toBe('TOKEN_INVALIDO');
  }

  it('token vencido, usado o inexistente: 400 TOKEN_INVALIDO y no cambia nada', async () => {
    const t = montar({ fila: undefined });
    await invalido(t.svc.restablecer('tok', NUEVA, 'ip'));
    expect(t.sesiones.revocarTodas).not.toHaveBeenCalled();
    expect(t.query.mock.calls.some(([s]) => /UPDATE usuario/.test(s))).toBe(false);
  });

  it('busca por hash con FOR UPDATE, no usado, no vencido y usuario activo', async () => {
    const t = montar({ fila: TOKEN_FILA });
    await t.svc.restablecer('tok-claro', NUEVA, 'ip');
    const [sql, params] = t.query.mock.calls.find(([s]) => /FROM token_password t/.test(s))!;
    expect(sql).toMatch(/token_hash = \$1/);
    expect(sql).toMatch(/usado_en IS NULL/);
    expect(sql).toMatch(/expira_en > now\(\)/);
    expect(sql).toMatch(/u\.activo/);
    expect(sql).toMatch(/FOR UPDATE/);
    expect(params).toEqual([hashToken('tok-claro')]);
  });

  it('éxito: contraseña con bcrypt, desbloquea, consume tokens, revoca sesiones, bitácora sin token', async () => {
    const t = montar({ fila: TOKEN_FILA });
    await t.svc.restablecer('tok-claro', NUEVA, '9.9.9.9');
    const upd = t.query.mock.calls.find(([s]) => /UPDATE usuario/.test(s))!;
    expect(upd[0]).toMatch(/debe_cambiar_password = false/);
    expect(upd[0]).toMatch(/intentos_fallidos = 0/);
    expect(upd[0]).toMatch(/bloqueado_hasta = NULL/);
    const hash = (upd[1] as string[])[0];
    expect(await bcrypt.compare(NUEVA, hash)).toBe(true);
    const cons = t.query.mock.calls.find(([s]) => /UPDATE token_password/.test(s))!;
    expect(cons[0]).toMatch(/usado_en = now\(\)/);
    expect(cons[0]).toMatch(/usuario_id = \$1/);
    expect(cons[0]).toMatch(/usado_en IS NULL/);
    expect(t.sesiones.revocarTodas).toHaveBeenCalledWith(5, 'RESET_PASSWORD');
    expect(t.bitacora.registrar).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(t.bitacora.registrar.mock.calls)).not.toContain('tok-claro');
    expect(t.bitacora.registrar.mock.calls[0][1]).toBe(t.manager);
  });

  it('política: contraseña débil o que contiene el usuario => 400 sin consumir el token', async () => {
    for (const mala of ['corta1A', 'sinnumerosNiMayus', 'Xana-Veloz-4821-ana']) {
      const t = montar({ fila: TOKEN_FILA });
      const e = (await t.svc.restablecer('tok', mala, 'ip').catch((x) => x)) as {
        getStatus(): number;
        getResponse(): { error: string };
      };
      expect(e.getStatus()).toBe(400);
      expect(e.getResponse().error).toBe('PASSWORD_DEBIL');
      expect(t.query.mock.calls.some(([s]) => /UPDATE token_password/.test(s))).toBe(false);
      expect(t.sesiones.revocarTodas).not.toHaveBeenCalled();
    }
  });

  it('doble uso: el segundo intento ya no encuentra el token', async () => {
    let usado = false;
    const { ds } = falsoDs((sql) => {
      if (/FROM token_password t/.test(sql)) return usado ? [] : [TOKEN_FILA];
      if (/UPDATE token_password/.test(sql)) usado = true;
      return [];
    });
    const svc = new RecuperacionService(
      ds as never,
      { get: () => undefined } as never,
      {} as never,
      { habilitado: true } as never,
      { revocarTodas: jest.fn(async () => 0) } as never,
      { registrar: jest.fn() } as never,
    );
    await svc.restablecer('tok', NUEVA, 'ip');
    await invalido(svc.restablecer('tok', NUEVA, 'ip'));
  });

  it('token con forma absurda se rechaza sin tocar la BD', async () => {
    const t = montar({ fila: TOKEN_FILA });
    await invalido(t.svc.restablecer('x'.repeat(500), NUEVA, 'ip'));
    expect(t.query).not.toHaveBeenCalled();
  });

  it('B1: token inválido deja RESTABLECER_FALLIDO con la IP y sin el token', async () => {
    const t = montar({ fila: undefined });
    await invalido(t.svc.restablecer('tok-secreto', NUEVA, '9.9.9.9'));
    expect(t.bitacora.registrar).toHaveBeenCalledTimes(1);
    expect(t.bitacora.registrar.mock.calls[0][0]).toMatchObject({
      usuarioId: null,
      accion: 'RESTABLECER_FALLIDO',
      ip: '9.9.9.9',
    });
    expect(JSON.stringify(t.bitacora.registrar.mock.calls)).not.toContain('tok-secreto');
  });

  it('B1: una contraseña débil con token válido no cuenta como intento fallido de token', async () => {
    const t = montar({ fila: TOKEN_FILA });
    await t.svc.restablecer('tok', 'corta1A', 'ip').catch(() => undefined);
    expect(t.bitacora.registrar).not.toHaveBeenCalled();
  });

  it('Revisión 3: las sesiones se revocan DESPUÉS del commit de la transacción', async () => {
    let dentro = false;
    const estados: boolean[] = [];
    const { ds } = falsoDs((sql) => (/FROM token_password t/.test(sql) ? [TOKEN_FILA] : []));
    ds.transaction.mockImplementation(async (fn: (m: unknown) => unknown) => {
      dentro = true;
      try {
        return await fn(ds.manager);
      } finally {
        dentro = false;
      }
    });
    const sesiones = {
      revocarTodas: jest.fn(async () => {
        estados.push(dentro);
        return 1;
      }),
    };
    const svc = new RecuperacionService(
      ds as never,
      { get: () => undefined } as never,
      {} as never,
      { habilitado: true } as never,
      sesiones as never,
      { registrar: jest.fn() } as never,
    );
    await svc.restablecer('tok', NUEVA, 'ip');
    expect(estados).toEqual([false]);
  });

  it('si revocar sesiones falla tras el commit, no devuelve error (la contraseña ya cambió)', async () => {
    const t = montar({ fila: TOKEN_FILA });
    t.sesiones.revocarTodas.mockRejectedValue(new Error('bd'));
    await expect(t.svc.restablecer('tok', NUEVA, 'ip')).resolves.toBeUndefined();
  });
});
