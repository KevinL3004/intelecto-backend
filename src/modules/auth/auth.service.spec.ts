/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => ({
  ...require('../../../test/unit/nest-mocks').common,
  UnauthorizedException: class UnauthorizedException extends Error {},
}));
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
jest.mock('@nestjs/typeorm', () => require('../../../test/unit/nest-mocks').typeorm);
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
jest.mock('./sesiones.service', () => ({ SesionesService: class {} }));
jest.mock('./tokens-password.service', () => ({ TokensPasswordService: class {} }));
jest.mock('bcryptjs', () => {
  const real = jest.requireActual('bcryptjs');
  // Costo 4 solo en pruebas: con 12 cada hash tarda 1-2 s y, bajo carga, supera el timeout de 5 s.
  return { ...real, hash: jest.fn((p: string) => real.hash(p, 4)), compare: jest.fn(real.compare) };
});
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

describe('AuthService.cambiarPassword - M2', () => {
  it('invalida los tokens pendientes del usuario', async () => {
    const hash = await bcrypt.hash('Actual-Clave-1234x', 4);
    const qb = {
      addSelect: () => qb,
      where: () => qb,
      getOne: async () => ({ id: 8, username: 'ana', passwordHash: hash }),
    };
    const usuarios = { createQueryBuilder: () => qb, update: jest.fn() };
    const sesiones = { revocarTodas: jest.fn(async () => 1) };
    const tokens = { invalidarPendientes: jest.fn() };
    const manager = {};
    const svc = new AuthService(
      usuarios as never,
      {} as never,
      {} as never,
      { registrar: jest.fn() } as never,
      sesiones as never,
      tokens as never,
      { manager } as never,
    );
    await svc.cambiarPassword(8, 'sid', 'Actual-Clave-1234x', 'Nueva-Clave-7733x', 'ip');
    expect(tokens.invalidarPendientes).toHaveBeenCalledWith(manager, 8);
  });
});
