/**
 * Dobles mínimos para las pruebas unitarias: Jest (CJS) no carga los paquetes ESM de Nest.
 * Uso: jest.mock('@nestjs/common', () => require('<ruta>/test/unit/nest-mocks').common);
 */
class HttpException extends Error {
  constructor(
    private readonly body: unknown,
    private readonly status: number,
  ) {
    super(typeof body === 'string' ? body : 'http');
  }
  getStatus() {
    return this.status;
  }
  getResponse() {
    return this.body;
  }
}

export const common = {
  Injectable: () => () => undefined,
  createParamDecorator: () => () => () => undefined,
  SetMetadata: () => () => undefined,
  HttpException,
  Catch: () => () => undefined,
  HttpStatus: {
    BAD_REQUEST: 400,
    400: 'BAD_REQUEST',
    CONFLICT: 409,
    409: 'CONFLICT',
    UNPROCESSABLE_ENTITY: 422,
    422: 'UNPROCESSABLE_ENTITY',
    TOO_MANY_REQUESTS: 429,
    429: 'TOO_MANY_REQUESTS',
    INTERNAL_SERVER_ERROR: 500,
    500: 'INTERNAL_SERVER_ERROR',
  },
  BadRequestException: class extends HttpException {
    constructor(m?: string) {
      super({ message: m }, 400);
    }
  },
  NotFoundException: class extends HttpException {
    constructor(m?: string) {
      super({ message: m }, 404);
    }
  },
  Logger: class {
    log() {}
    warn() {}
    error() {}
  },
};

export const typeorm = { InjectRepository: () => () => undefined };
export const config = { ConfigService: class {} };

/** DataSource falso: query y transaction comparten un único `query` jest.fn. */
export function falsoDs(responder: (sql: string, params?: unknown[]) => unknown = () => []) {
  const query = jest.fn(async (sql: string, params?: unknown[]) => responder(sql, params));
  const manager = { query };
  const ds = {
    query,
    manager,
    transaction: jest.fn(async (fn: (m: unknown) => unknown) => fn(manager)),
  };
  return { ds, query, manager };
}
