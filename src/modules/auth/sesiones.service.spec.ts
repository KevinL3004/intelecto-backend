// Jest (CJS) no carga los paquetes ESM de Nest: se sustituyen por dobles mínimos.
jest.mock('@nestjs/common', () => ({
  Injectable: () => () => undefined,
  UnauthorizedException: class UnauthorizedException extends Error {},
}));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { SesionesService } from './sesiones.service';
import { sesionCache } from '../../common/guards/estado-usuario';
import { validateEnv } from '../../config/env.validation';

const ID = '11111111-1111-4111-8111-111111111111';

function crear(env: Record<string, unknown> = {}) {
  const query = jest.fn();
  const registrar = jest.fn();
  const manager = { query };
  const ds = {
    query,
    manager,
    transaction: jest.fn((fn: (m: unknown) => unknown) => fn(manager)),
  };
  const config = { get: (k: string, d?: unknown) => (k in env ? env[k] : d) };
  const svc = new SesionesService(ds as never, config as never, { registrar } as never);
  return { svc, query, ds, registrar };
}

describe('SesionesService.inactividadSeg', () => {
  it('30 min por defecto', () => expect(crear().svc.inactividadSeg()).toBe(1800));
  it('respeta SESION_INACTIVIDAD_MIN', () =>
    expect(crear({ SESION_INACTIVIDAD_MIN: '45' }).svc.inactividadSeg()).toBe(2700));
  it('valor inválido vuelve al defecto', () =>
    expect(crear({ SESION_INACTIVIDAD_MIN: 'abc' }).svc.inactividadSeg()).toBe(1800));
});

describe('SesionesService.activa', () => {
  beforeEach(() => sesionCache.invalidar(ID));

  it('rechaza ids que no son UUID sin tocar la BD', async () => {
    const { svc, query } = crear();
    expect(await svc.activa('x')).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('inactiva más allá del límite: false y revocada como EXPIRADA', async () => {
    const { svc, query, registrar } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: true, tocar: true }]);
    query.mockResolvedValueOnce([[{ usuarioId: 7 }], 1]);
    expect(await svc.activa(ID, { ip: '1.1.1.1' })).toBe(false);
    expect(query.mock.calls[0][1]).toEqual([ID, 1800, 60]);
    expect(query.mock.calls[1][0]).toContain("motivo_revocacion = 'EXPIRADA'");
    expect(query.mock.calls[1][0]).toContain('ultimo_uso < now()'); // revocación condicional
    expect(sesionCache.leer(ID)).toBe(false);
    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar.mock.calls[0][0]).toMatchObject({
      usuarioId: 7,
      accion: 'SESION_EXPIRADA_INACTIVIDAD',
      entidad: 'sesion',
      entidadId: ID,
      ip: '1.1.1.1',
    });
  });

  it('inactiva pero otra petición ya la revocó (0 filas): no duplica bitácora', async () => {
    const { svc, query, registrar } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: true, tocar: true }]);
    query.mockResolvedValueOnce([[], 0]);
    expect(await svc.activa(ID)).toBe(false);
    expect(registrar).not.toHaveBeenCalled();
  });

  it('falla la bitácora: propaga el error, rollback y la caché no queda en false', async () => {
    const { svc, query, ds, registrar } = crear();
    // Transacción simulada: si el callback lanza, no hay commit (la revocación se deshace).
    let confirmada = false;
    ds.transaction.mockImplementation(async (fn: (m: unknown) => unknown) => {
      await fn(ds.manager);
      confirmada = true;
    });
    query.mockResolvedValueOnce([{ vigente: true, inactiva: true, tocar: true }]);
    query.mockResolvedValueOnce([[{ usuarioId: 7 }], 1]);
    registrar.mockRejectedValueOnce(new Error('bitacora caída'));
    await expect(svc.activa(ID)).rejects.toThrow('bitacora caída');
    expect(ds.transaction).toHaveBeenCalledTimes(1);
    expect(confirmada).toBe(false);
    expect(sesionCache.leer(ID)).toBeUndefined();
  });

  it('tocar:false y activa: true y NO escribe ultimo_uso', async () => {
    const { svc, query } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: false, tocar: true }]);
    expect(await svc.activa(ID, { tocar: false })).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('tocar:false e inactiva: no escribe ultimo_uso pero sí revoca', async () => {
    const { svc, query, registrar } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: true, tocar: true }]);
    query.mockResolvedValueOnce([[{ usuarioId: 7 }], 1]);
    expect(await svc.activa(ID, { tocar: false })).toBe(false);
    expect(query.mock.calls.some((c) => String(c[0]).includes('SET ultimo_uso'))).toBe(false);
    expect(query.mock.calls[1][0]).toContain("motivo_revocacion = 'EXPIRADA'");
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it('dentro del límite: true y actualiza ultimo_uso (acotado)', async () => {
    const { svc, query } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: false, tocar: true }]);
    query.mockResolvedValueOnce(undefined);
    expect(await svc.activa(ID)).toBe(true);
    expect(query.mock.calls[1][0]).toContain('SET ultimo_uso = now()');
  });

  it('actividad reciente (< 1 min): true sin escribir', async () => {
    const { svc, query } = crear();
    query.mockResolvedValueOnce([{ vigente: true, inactiva: false, tocar: false }]);
    expect(await svc.activa(ID)).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('revocada o vencida: false sin escribir', async () => {
    const { svc, query } = crear();
    query.mockResolvedValueOnce([{ vigente: false, inactiva: false, tocar: false }]);
    expect(await svc.activa(ID)).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('sesión inexistente: false', async () => {
    const { svc, query } = crear();
    query.mockResolvedValueOnce([]);
    expect(await svc.activa(ID)).toBe(false);
  });

  it('usa la caché y no consulta la BD', async () => {
    const { svc, query } = crear();
    sesionCache.guardar(ID, true);
    expect(await svc.activa(ID)).toBe(true);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('SesionesService.rotar', () => {
  const token = `${ID}.secreto`;
  const sha = (x: string) => createHash('sha256').update(x).digest('hex');
  function conSesion(fila: Record<string, unknown>, env = {}) {
    const { svc, ds, registrar } = crear(env);
    const m = { query: jest.fn() };
    m.query.mockResolvedValueOnce([
      {
        id: ID,
        usuarioId: 1,
        hash: sha('secreto'),
        revocadaEn: null,
        vencida: false,
        inactiva: false,
        ...fila,
      },
    ]);
    ds.transaction.mockImplementation((fn: (mm: unknown) => unknown) => fn(m));
    return { svc, m, registrar };
  }

  it('inactiva: rechaza, revoca como EXPIRADA y registra bitácora una vez', async () => {
    const { svc, m, registrar } = conSesion({ inactiva: true });
    m.query.mockResolvedValueOnce([[{ usuarioId: 1 }], 1]);
    await expect(svc.rotar(token, '1.1.1.1')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(m.query.mock.calls[0][1]).toEqual([ID, 1800]); // límite configurado, calculado en SQL
    expect(m.query.mock.calls[1][0]).toContain("motivo_revocacion = 'EXPIRADA'");
    expect(registrar).toHaveBeenCalledTimes(1);
    expect(registrar.mock.calls[0][0]).toMatchObject({
      accion: 'SESION_EXPIRADA_INACTIVIDAD',
      ip: '1.1.1.1',
    });
  });

  it('vencida (vida máxima): rechaza y revoca como EXPIRADA', async () => {
    const { svc, m, registrar } = conSesion({ vencida: true });
    await expect(svc.rotar(token, '1.1.1.1')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(m.query.mock.calls[1][1]).toEqual([ID, 'EXPIRADA']);
    expect(registrar).not.toHaveBeenCalled();
  });

  it('el límite es configurable', async () => {
    const { svc, m } = conSesion({}, { SESION_INACTIVIDAD_MIN: 60 });
    await svc.rotar(token, '1.1.1.1');
    expect(m.query.mock.calls[0][1]).toEqual([ID, 3600]);
  });

  it('rotación válida NO toca ultimo_uso (solo refresh_hash e ip)', async () => {
    const { svc, m } = conSesion({});
    const r = await svc.rotar(token, '1.1.1.1');
    expect(r.sesionId).toBe(ID);
    const update = String(m.query.mock.calls[1][0]);
    expect(update).toContain('SET refresh_hash');
    expect(update).not.toContain('ultimo_uso');
  });

  it('hash distinto: revoca por REUSO', async () => {
    const { svc, m } = conSesion({ hash: sha('otro') });
    await expect(svc.rotar(token, '1.1.1.1')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(m.query.mock.calls[1][1]).toEqual([ID, 'REUSO']);
  });
});

describe('validateEnv SESION_INACTIVIDAD_MIN', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://x',
    JWT_SECRET: 'a'.repeat(32),
    CORS_ORIGIN: 'http://localhost:5173',
  };
  it('es opcional (el servicio usa 30 por defecto)', () =>
    expect(() => validateEnv(base)).not.toThrow());
  it('acepta 5, 30 y 720', () => {
    for (const v of ['5', '30', '720'])
      expect(() => validateEnv({ ...base, SESION_INACTIVIDAD_MIN: v })).not.toThrow();
  });
  it('rechaza fuera de rango o no entero', () => {
    for (const v of ['4', '721', '0', '-1', 'abc', '1.5'])
      expect(() => validateEnv({ ...base, SESION_INACTIVIDAD_MIN: v })).toThrow(
        /SESION_INACTIVIDAD_MIN/,
      );
  });
});
