// Jest (CJS) no carga los paquetes ESM de Nest: se sustituyen por dobles mínimos.
jest.mock('@nestjs/common', () => ({
  Injectable: () => () => undefined,
  SetMetadata: () => () => undefined,
  createParamDecorator: () => () => undefined,
  UnauthorizedException: class UnauthorizedException extends Error {},
}));
jest.mock('@nestjs/core', () => ({ Reflector: class {} }));
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('../../modules/auth/sesiones.service', () => ({ SesionesService: class {} }));
jest.mock('../../modules/auth/auth.service', () => ({
  JWT_OPCIONES: { algorithm: 'HS256', issuer: 'i', audience: 'a' },
}));
import { JwtAuthGuard } from './jwt-auth.guard';
import { SIN_ACTIVIDAD } from '../decorators';

function guard(sinActividad: boolean) {
  const activa = jest.fn().mockResolvedValue(true);
  const reflector = {
    getAllAndOverride: (clave: string) => (clave === SIN_ACTIVIDAD ? sinActividad : false),
  };
  const jwt = {
    verifyAsync: jest
      .fn()
      .mockResolvedValue({ sub: '5', sid: 'sid', username: 'u', type: 'access' }),
  };
  const config = { getOrThrow: () => 's' };
  const ds = {
    query: jest.fn().mockResolvedValue([{ activo: true, rol: 'ADMIN', colegioId: null }]),
  };
  const g = new JwtAuthGuard(
    reflector as never,
    jwt as never,
    config as never,
    ds as never,
    { activa } as never,
  );
  const req = { headers: { authorization: 'Bearer t' }, ip: '9.9.9.9' };
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => req }),
  };
  return { g, ctx, activa };
}

describe('JwtAuthGuard y @SinActividad', () => {
  it('ruta normal: activa(sid, {tocar:true})', async () => {
    const { g, ctx, activa } = guard(false);
    await g.canActivate(ctx as never);
    expect(activa).toHaveBeenCalledWith('sid', { tocar: true, ip: '9.9.9.9' });
  });
  it('ruta @SinActividad: activa(sid, {tocar:false})', async () => {
    const { g, ctx, activa } = guard(true);
    await g.canActivate(ctx as never);
    expect(activa).toHaveBeenCalledWith('sid', { tocar: false, ip: '9.9.9.9' });
  });
});
