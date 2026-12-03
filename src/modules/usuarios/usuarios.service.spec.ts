/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('@nestjs/typeorm', () => require('../../../test/unit/nest-mocks').typeorm);
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
jest.mock('../auth/sesiones.service', () => ({ SesionesService: class {} }));
jest.mock('../auth/tokens-password.service', () => ({ TokensPasswordService: class {} }));
jest.mock('../correo/correo.service', () => ({ CorreoService: class {} }));
jest.mock('bcryptjs', () => {
  const real = jest.requireActual('bcryptjs');
  // Costo 4 solo en pruebas: con 12 cada hash tarda 1-2 s y, bajo carga, supera el timeout de 5 s.
  return { ...real, hash: jest.fn((p: string) => real.hash(p, 4)), compare: jest.fn(real.compare) };
});
import { UsuariosService } from './usuarios.service';
import { falsoDs } from '../../../test/unit/nest-mocks';

const PERSONA = { nombres: 'Ana', apellidos: 'Pérez', correo: 'Ana@Correo.com' };

function montar(opts: { habilitado?: boolean; persona?: unknown; usuario?: unknown } = {}) {
  const persona = 'persona' in opts ? opts.persona : PERSONA;
  const { ds, query, manager } = falsoDs((sql) =>
    /FROM persona/.test(sql) ? (persona ? [persona] : []) : [],
  );
  const save = jest.fn(async (x: object) => ({ id: 11, ...x }));
  (manager as Record<string, unknown>).getRepository = () => ({
    exists: async () => false,
    create: (x: object) => x,
    save,
  });
  const repo = {
    findOne: async () =>
      opts.usuario ?? { id: 11, username: 'ana', activo: true, persona: PERSONA },
    update: jest.fn(),
  };
  const sesiones = { revocarTodas: jest.fn() };
  const tokens = {
    generar: jest.fn(async () => 'TOK'),
    vigenciaMin: jest.fn(() => 4320),
    invalidarPendientes: jest.fn(async (..._a: unknown[]) => undefined),
  };
  const correo = {
    habilitado: opts.habilitado ?? true,
    encolarTransaccional: jest.fn(async (..._a: unknown[]) => true),
  };
  const bitacora = { registrar: jest.fn() };
  const config = { get: (k: string) => (k === 'FRONTEND_URL' ? 'https://app.x.com' : undefined) };
  const svc = new UsuariosService(
    repo as never,
    ds as never,
    bitacora as never,
    sesiones as never,
    correo as never,
    tokens as never,
    config as never,
  );
  return { svc, query, manager, tokens, correo, repo, ds };
}

const dto = {
  personaId: 3,
  username: 'ana',
  password: 'Zorro-Veloz-4821',
  rol: 'CAJERO',
  colegioId: 1,
} as never;

describe('UsuariosService.crear - bienvenida', () => {
  it('con correo: crea token BIENVENIDA y encola el correo en la misma transacción', async () => {
    const t = montar();
    await t.svc.crear(dto, 1, 'ip');
    expect(t.tokens.generar).toHaveBeenCalledWith(t.manager, 11, 'BIENVENIDA');
    const [m, tipo, dest, datos, actor] = t.correo.encolarTransaccional.mock.calls[0] as unknown[];
    expect(m).toBe(t.manager);
    expect(tipo).toBe('BIENVENIDA');
    expect(dest).toBe('Ana@Correo.com'); // la cola lo normaliza a minúsculas
    expect(actor).toBe(1);
    expect(datos).toEqual({
      username: 'ana',
      nombre: 'Ana Pérez',
      enlace: 'https://app.x.com/restablecer-password#token=TOK&tipo=bienvenida',
      vigenciaHoras: 72,
    });
  });

  it('sin correo: crea el usuario sin token ni correo', async () => {
    const t = montar({ persona: { ...PERSONA, correo: null } });
    const r = await t.svc.crear(dto, 1, 'ip');
    expect(r.username).toBe('ana');
    expect(t.tokens.generar).not.toHaveBeenCalled();
    expect(t.correo.encolarTransaccional).not.toHaveBeenCalled();
  });

  it('correo deshabilitado: la creación funciona igual, sin token', async () => {
    const t = montar({ habilitado: false });
    const r = await t.svc.crear(dto, 1, 'ip');
    expect(r.id).toBe(11);
    expect(t.tokens.generar).not.toHaveBeenCalled();
    expect(t.correo.encolarTransaccional).not.toHaveBeenCalled();
  });
});

describe('UsuariosService.resetPassword - aviso', () => {
  it('encola AVISO_RESET_PASSWORD sin contraseña ni enlace', async () => {
    const t = montar();
    await t.svc.resetPassword(11, 'Zorro-Veloz-4821', 1, 'ip');
    const [, tipo, dest, datos] = t.correo.encolarTransaccional.mock.calls[0] as [
      unknown,
      string,
      string,
      Record<string, string>,
    ];
    expect(tipo).toBe('AVISO_RESET_PASSWORD');
    expect(dest).toBe('Ana@Correo.com'); // la cola lo normaliza a minúsculas
    expect(Object.keys(datos).sort()).toEqual(['fechaIso', 'username']);
    expect(JSON.stringify(datos)).not.toContain('Zorro');
  });

  it('usuario inactivo o sin correo: no encola', async () => {
    for (const usuario of [
      { id: 11, username: 'ana', activo: false, persona: PERSONA },
      { id: 11, username: 'ana', activo: true, persona: { ...PERSONA, correo: null } },
    ]) {
      const t = montar({ usuario });
      await t.svc.resetPassword(11, 'Zorro-Veloz-4821', 1, 'ip');
      expect(t.correo.encolarTransaccional).not.toHaveBeenCalled();
    }
  });

  it('si falla el encolado, el reset (ya hecho) no falla', async () => {
    const t = montar();
    t.correo.encolarTransaccional.mockRejectedValue(new Error('bd'));
    await expect(t.svc.resetPassword(11, 'Zorro-Veloz-4821', 1, 'ip')).resolves.toEqual({
      ok: true,
    });
  });
});

describe('UsuariosService - M2: invalidar tokens pendientes', () => {
  it('el reset del admin invalida los tokens del usuario', async () => {
    const t = montar();
    await t.svc.resetPassword(11, 'Zorro-Veloz-4821', 1, 'ip');
    expect(t.tokens.invalidarPendientes).toHaveBeenCalledWith(t.ds.manager, 11);
  });

  it('desactivar el usuario invalida sus tokens', async () => {
    const t = montar();
    await t.svc.editar(11, { activo: false }, 1, 'ip');
    expect(t.tokens.invalidarPendientes).toHaveBeenCalledWith(t.ds.manager, 11);
  });

  it('editar sin desactivar no los toca', async () => {
    const t = montar();
    await t.svc.editar(11, { colegioId: 2 }, 1, 'ip');
    expect(t.tokens.invalidarPendientes).not.toHaveBeenCalled();
  });
});
