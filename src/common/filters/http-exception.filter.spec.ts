/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/throttler', () => {
  const { common } = require('../../../test/unit/nest-mocks');
  class ThrottlerException extends common.HttpException {
    constructor() {
      super('ThrottlerException: Too Many Requests', 429);
    }
  }
  return { ThrottlerException };
});
import { ThrottlerException } from '@nestjs/throttler';
import { AllExceptionsFilter } from './http-exception.filter';

function ejecutar(e: unknown) {
  const json = jest.fn();
  const status = jest.fn((_c: number) => ({ json }));
  const res = { headersSent: false, status };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,
      getRequest: () => ({ url: '/api/v1/auth/recuperar' }),
    }),
  };
  new AllExceptionsFilter().catch(e, host as never);
  return { status: status.mock.calls[0][0], cuerpo: json.mock.calls[0][0] };
}

describe('AllExceptionsFilter', () => {
  it('O1: 429 de throttling responde en español, sin detalle técnico, y conserva status y error', () => {
    const { status, cuerpo } = ejecutar(new ThrottlerException());
    expect(status).toBe(429);
    expect(cuerpo.error).toBe('TOO_MANY_REQUESTS');
    expect(cuerpo.message).toBe('Demasiadas solicitudes, intente más tarde.');
    expect(JSON.stringify(cuerpo)).not.toContain('Throttler');
  });

  it('otros errores no cambian (BusinessError conserva su código y mensaje)', () => {
    const { common } = require('../../../test/unit/nest-mocks');
    const e = new common.HttpException(
      { error: 'TOKEN_INVALIDO', message: 'El enlace no es válido' },
      400,
    );
    const { status, cuerpo } = ejecutar(e);
    expect(status).toBe(400);
    expect(cuerpo.error).toBe('TOKEN_INVALIDO');
    expect(cuerpo.message).toBe('El enlace no es válido');
  });
});
