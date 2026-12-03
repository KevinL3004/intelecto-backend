/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('@nestjs/typeorm', () => require('../../../test/unit/nest-mocks').typeorm);
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
import { falsoDs } from '../../../test/unit/nest-mocks';
import { TokensPasswordService } from '../auth/tokens-password.service';
import { PersonasService } from './personas.service';

const PERSONA = {
  id: 10,
  nombres: 'Rosa',
  apellidos: 'Gil',
  nit: '123',
  telefono: null,
  correo: 'rosa@x.com',
  direccion: null,
};
const CAJERO = { id: 2, rol: 'CAJERO' } as never;
const ADMIN = { id: 1, rol: 'ADMIN' } as never;

function montar(usuarios: number[]) {
  const { ds, query, manager } = falsoDs((sql) =>
    /FROM usuario WHERE persona_id/.test(sql) ? usuarios.map((id) => ({ id })) : [],
  );
  const save = jest.fn(async (x: object) => x);
  (manager as Record<string, unknown>).getRepository = () => ({ save });
  const repo = { findOneBy: async () => PERSONA };
  const bitacora = { registrar: jest.fn() };
  const tokens = new TokensPasswordService({ get: () => undefined } as never, bitacora as never);
  const svc = new PersonasService(repo as never, bitacora as never, ds as never, tokens);
  const invalidados = () =>
    query.mock.calls.filter(([s]) => /UPDATE token_password/.test(String(s))).map((c) => c[1]);
  return { svc, save, bitacora, invalidados };
}

describe('PersonasService.contacto - H1 (toma de cuenta)', () => {
  it('un cajero NO puede cambiar el correo de una persona con usuario (403)', async () => {
    const t = montar([5]);
    const e = (await t.svc
      .contacto(10, { correo: 'atacante@x.com' }, CAJERO, 'ip')
      .catch((x) => x)) as {
      getStatus(): number;
      getResponse(): { error: string };
    };
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse().error).toBe('CORREO_DE_USUARIO');
    expect(t.save).not.toHaveBeenCalled();
    expect(t.invalidados()).toEqual([]);
  });

  it('un admin cambia el correo: se guarda, se invalidan los tokens y queda en bitácora', async () => {
    const t = montar([5]);
    await t.svc.contacto(10, { correo: 'nuevo@x.com' }, ADMIN, 'ip');
    expect(t.save).toHaveBeenCalledTimes(1);
    expect(t.invalidados()).toEqual([[5]]);
    const acciones = t.bitacora.registrar.mock.calls.map((c) => c[0].accion);
    expect(acciones).toEqual(expect.arrayContaining(['EDITAR_CONTACTO', 'CORREO_CAMBIADO']));
  });

  it('un cajero cambia el correo de un cliente sin usuario: permitido, sin invalidar nada', async () => {
    const t = montar([]);
    await t.svc.contacto(10, { correo: 'nuevo@x.com' }, CAJERO, 'ip');
    expect(t.save).toHaveBeenCalledTimes(1);
    expect(t.invalidados()).toEqual([]);
  });

  it('un cajero sí puede cambiar celular y dirección de una persona con usuario', async () => {
    const t = montar([5]);
    await t.svc.contacto(10, { telefono: '55551234', direccion: 'Zona 1' }, CAJERO, 'ip');
    expect(t.save).toHaveBeenCalledTimes(1);
    expect(t.invalidados()).toEqual([]);
  });

  it('reenviar el mismo correo no cuenta como cambio', async () => {
    const t = montar([5]);
    await t.svc.contacto(10, { correo: 'rosa@x.com' }, CAJERO, 'ip');
    expect(t.save).toHaveBeenCalledTimes(1);
    expect(t.invalidados()).toEqual([]);
  });
});

describe('PersonasService.editar - cambio de correo', () => {
  it('invalida los tokens del usuario cuando cambia el correo', async () => {
    const t = montar([5]);
    await t.svc.editar(10, { correo: 'otro@x.com' }, 1, 'ip');
    expect(t.invalidados()).toEqual([[5]]);
  });
  it('no invalida si el correo no cambia', async () => {
    const t = montar([5]);
    await t.svc.editar(10, { nombres: 'Rosa M' }, 1, 'ip');
    expect(t.invalidados()).toEqual([]);
  });
});
