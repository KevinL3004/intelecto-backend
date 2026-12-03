/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock con factoría necesita require */
jest.mock('@nestjs/common', () => require('../../../test/unit/nest-mocks').common);
jest.mock('@nestjs/config', () => require('../../../test/unit/nest-mocks').config);
jest.mock('../bitacora/bitacora.service', () => ({ BitacoraService: class {} }));
import { createHash } from 'node:crypto';
import { falsoDs } from '../../../test/unit/nest-mocks';
import { hashToken, TokensPasswordService } from './tokens-password.service';

const registrar = jest.fn();
const crear = (env: Record<string, string> = {}) =>
  new TokensPasswordService({ get: (k: string) => env[k] } as never, { registrar } as never);

describe('TokensPasswordService', () => {
  it('hashToken es sha256 hex', () => {
    expect(hashToken('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });

  it('genera un token base64url de 32 bytes y guarda solo su hash', async () => {
    const { manager, query } = falsoDs();
    const token = await crear().generar(manager as never, 7, 'RECUPERACION');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const insert = query.mock.calls.find(([s]) => /INSERT INTO token_password/.test(s))!;
    expect(insert[1]).toContain(hashToken(token));
    expect(insert[1]).not.toContain(token);
    // El token en claro no viaja a la tabla.
    expect(JSON.stringify(query.mock.calls)).not.toContain(`"${token}"`);
    expect(insert[0]).not.toContain(token);
  });

  it('dos tokens nunca coinciden', async () => {
    const { manager } = falsoDs();
    const s = crear();
    expect(await s.generar(manager as never, 1, 'RECUPERACION')).not.toBe(
      await s.generar(manager as never, 1, 'RECUPERACION'),
    );
  });

  it('invalida los no usados del mismo usuario y propósito ANTES de insertar', async () => {
    const { manager, query } = falsoDs();
    await crear().generar(manager as never, 7, 'BIENVENIDA');
    const [inval, ins] = query.mock.calls;
    expect(inval[0]).toMatch(/UPDATE token_password SET usado_en = now\(\)/);
    expect(inval[0]).toMatch(/usado_en IS NULL/);
    expect(inval[1]).toEqual([7, 'BIENVENIDA']);
    expect(ins[0]).toMatch(/INSERT INTO token_password/);
  });

  it('vigencias por defecto: 30 min y 72 h', () => {
    const s = crear();
    expect(s.vigenciaMin('RECUPERACION')).toBe(30);
    expect(s.vigenciaMin('BIENVENIDA')).toBe(72 * 60);
  });

  it('vigencias configurables por env; valores inválidos vuelven al defecto', () => {
    expect(crear({ TOKEN_RECUPERACION_MIN: '10' }).vigenciaMin('RECUPERACION')).toBe(10);
    expect(crear({ TOKEN_BIENVENIDA_HORAS: '24' }).vigenciaMin('BIENVENIDA')).toBe(1440);
    expect(crear({ TOKEN_RECUPERACION_MIN: 'x' }).vigenciaMin('RECUPERACION')).toBe(30);
    expect(crear({ TOKEN_RECUPERACION_MIN: '-5' }).vigenciaMin('RECUPERACION')).toBe(30);
  });

  it('la vigencia viaja al INSERT en minutos', async () => {
    const { manager, query } = falsoDs();
    await crear().generar(manager as never, 1, 'RECUPERACION');
    expect(query.mock.calls[1][1]).toContain(30);
  });
});

describe('TokensPasswordService - invalidación y cambio de correo', () => {
  beforeEach(() => registrar.mockClear());

  it('invalidarPendientes marca como usados todos los tokens sin usar del usuario', async () => {
    const { manager, query } = falsoDs();
    await crear().invalidarPendientes(manager as never, 7);
    expect(query.mock.calls[0][0]).toMatch(
      /UPDATE token_password SET usado_en = now\(\)\s+WHERE usuario_id = \$1 AND usado_en IS NULL/,
    );
    expect(query.mock.calls[0][1]).toEqual([7]);
  });

  const conUsuarios = (ids: number[]) =>
    falsoDs((sql) => (/FROM usuario WHERE persona_id/.test(sql) ? ids.map((id) => ({ id })) : []));

  it('persona con usuario y actor no ADMIN: 403 CORREO_DE_USUARIO', async () => {
    const { manager } = conUsuarios([3]);
    for (const rol of ['CAJERO', 'CONTADOR']) {
      const e = (await crear()
        .validarCambioCorreo(manager as never, 10, rol as never)
        .catch((x) => x)) as { getStatus(): number; getResponse(): { error: string } };
      expect(e.getStatus()).toBe(403);
      expect(e.getResponse().error).toBe('CORREO_DE_USUARIO');
    }
  });

  it('persona con usuario y actor ADMIN: permite y devuelve los usuarios afectados', async () => {
    const { manager } = conUsuarios([3, 4]);
    expect(await crear().validarCambioCorreo(manager as never, 10, 'ADMIN' as never)).toEqual([
      3, 4,
    ]);
  });

  it('persona sin usuario: cualquier rol puede', async () => {
    const { manager } = conUsuarios([]);
    expect(await crear().validarCambioCorreo(manager as never, 10, 'CAJERO' as never)).toEqual([]);
  });

  it('alCambiarCorreo invalida los tokens de cada usuario y lo registra en bitácora', async () => {
    const { manager, query } = falsoDs();
    await crear().alCambiarCorreo(manager as never, [3, 4], 1, 'ip');
    const upd = query.mock.calls.filter(([s]) => /UPDATE token_password/.test(s));
    expect(upd.map((c) => c[1])).toEqual([[3], [4]]);
    expect(registrar).toHaveBeenCalledTimes(2);
    expect(registrar.mock.calls[0][0]).toMatchObject({
      usuarioId: 1,
      accion: 'CORREO_CAMBIADO',
      entidad: 'usuario',
      entidadId: 3,
    });
    expect(registrar.mock.calls[0][1]).toBe(manager);
  });
});
