import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { BusinessError } from '../../common/errors';
import { Rol } from '../../common/roles';
import { filas } from '../../common/utils/filas';
import { vigenciaTokenMin, type PropositoToken } from '../../common/utils/vigencia-token';
import { BitacoraService } from '../bitacora/bitacora.service';

export type { PropositoToken };

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Tokens de un solo uso para fijar la contraseña. Solo se guarda el sha256: el token en claro
 * existe únicamente en el correo (y en `correo_saliente.datos` hasta que se envía).
 */
@Injectable()
export class TokensPasswordService {
  constructor(
    private readonly config: ConfigService,
    private readonly bitacora: BitacoraService,
  ) {}

  /** Vigencia en minutos: RECUPERACION 30 min, BIENVENIDA 72 h (configurables por env). */
  vigenciaMin(p: PropositoToken): number {
    return vigenciaTokenMin((k) => this.config.get(k), p);
  }

  /** Deja sin uso posible todos los tokens pendientes del usuario (reset, cambio de contraseña, desactivación). */
  async invalidarPendientes(m: Pick<EntityManager, 'query'>, usuarioId: number) {
    await m.query(
      `UPDATE token_password SET usado_en = now()
        WHERE usuario_id = $1 AND usado_en IS NULL`,
      [usuarioId],
    );
  }

  /**
   * Llamar ANTES de escribir `persona.correo`. Quien controla el correo de un usuario controla su
   * recuperación de contraseña: si la persona tiene usuario, solo un ADMIN puede cambiarlo.
   * Devuelve los usuarios vinculados (para `alCambiarCorreo`).
   */
  async validarCambioCorreo(m: Pick<EntityManager, 'query'>, personaId: number, rol: Rol) {
    const ids = filas<{ id: number }>(
      await m.query(`SELECT id FROM usuario WHERE persona_id = $1`, [personaId]),
    ).map((r) => Number(r.id));
    if (ids.length && rol !== Rol.ADMIN)
      throw new BusinessError(
        'CORREO_DE_USUARIO',
        'Este correo pertenece a un usuario del sistema: solo un administrador puede cambiarlo',
        403,
      );
    return ids;
  }

  /** Llamar DESPUÉS de cambiar `persona.correo`: invalida los tokens de sus usuarios y lo deja en bitácora. */
  async alCambiarCorreo(
    m: EntityManager,
    usuarios: number[],
    actorId: number,
    ip: string,
    personaId?: number,
  ) {
    for (const id of usuarios) {
      await this.invalidarPendientes(m, id);
      await this.bitacora.registrar(
        {
          usuarioId: actorId,
          accion: 'CORREO_CAMBIADO',
          entidad: 'usuario',
          entidadId: id,
          despues: { personaId, tokensInvalidados: true },
          ip,
        },
        m,
      );
    }
  }

  /** Crea un token e invalida los anteriores sin usar del mismo usuario y propósito. Devuelve el token en claro. */
  async generar(m: Pick<EntityManager, 'query'>, usuarioId: number, p: PropositoToken) {
    const token = randomBytes(32).toString('base64url');
    await m.query(
      `UPDATE token_password SET usado_en = now()
        WHERE usuario_id = $1 AND proposito = $2 AND usado_en IS NULL`,
      [usuarioId, p],
    );
    await m.query(
      `INSERT INTO token_password (usuario_id, proposito, token_hash, expira_en)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))`,
      [usuarioId, p, hashToken(token), this.vigenciaMin(p)],
    );
    return token;
  }
}
