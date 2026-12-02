import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BitacoraService } from '../bitacora/bitacora.service';
import { sesionCache } from '../../common/guards/estado-usuario';
import { filas } from '../../common/utils/filas';

/** Inactividad por defecto (minutos) si SESION_INACTIVIDAD_MIN no está definida. */
const INACTIVIDAD_MIN_DEFECTO = 30;

/** Mínimo entre escrituras de `ultimo_uso` por sesión. */
const TOQUE_ULTIMO_USO_SEG = 60;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const iguales = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MotivoRevocacion =
  'LOGOUT' | 'REUSO' | 'CAMBIO_PASSWORD' | 'RESET_PASSWORD' | 'USUARIO_DESACTIVADO' | 'EXPIRADA';

/**
 * Sesiones con refresh token opaco y rotación (OWASP ASVS V3):
 * cada uso entrega uno nuevo; presentar uno ya rotado revoca la sesión (posible robo).
 */
@Injectable()
export class SesionesService {
  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly bitacora: BitacoraService,
  ) {}

  private vidaMaxMs() {
    const v = String(this.config.get('JWT_REFRESH_EXPIRES_IN', '7d'));
    const m = /^(\d+)([dh])$/.exec(v);
    if (!m) return 7 * 24 * 3600 * 1000;
    return Number(m[1]) * (m[2] === 'd' ? 24 : 1) * 3600 * 1000;
  }

  /**
   * Sin actividad por más de este tiempo (SESION_INACTIVIDAD_MIN), la sesión expira aunque
   * no haya llegado a su vida máxima. En segundos; el frontend lo usa para su propio aviso.
   */
  inactividadSeg() {
    const min = Number(this.config.get('SESION_INACTIVIDAD_MIN', INACTIVIDAD_MIN_DEFECTO));
    return (Number.isFinite(min) && min > 0 ? min : INACTIVIDAD_MIN_DEFECTO) * 60;
  }

  /** Crea la sesión y devuelve su id y el refresh token (solo esta vez se conoce en claro). */
  async crear(usuarioId: number, ip: string, userAgent: string) {
    const secreto = randomBytes(32).toString('base64url');
    const [s] = await this.ds.query(
      `INSERT INTO sesion (usuario_id, refresh_hash, ip, user_agent, expira_en)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' milliseconds')::interval) RETURNING id`,
      [
        usuarioId,
        sha256(secreto),
        ip || null,
        (userAgent || '').slice(0, 200) || null,
        this.vidaMaxMs(),
      ],
    );
    return { sesionId: s.id as string, refreshToken: `${s.id}.${secreto}` };
  }

  /**
   * Valida y rota el refresh token. Devuelve el usuario y el nuevo refresh token.
   * NO cuenta como actividad: no toca `ultimo_uso` (un refresh automático por 401 de una
   * petición de fondo no debe reiniciar la inactividad).
   * Si el token ya había sido rotado (reúso), revoca la sesión completa.
   */
  async rotar(refreshToken: string, ip: string) {
    const invalido = new UnauthorizedException('Sesión inválida o expirada');
    const [sesionId, secreto] = String(refreshToken).split('.');
    if (!sesionId || !secreto || !UUID.test(sesionId) || secreto.length > 100) throw invalido;

    // La transacción NO lanza errores para los casos de rechazo: si lo hiciera, el rollback
    // desharía la revocación. Devuelve un resultado y la revocación queda confirmada (commit).
    const r = await this.ds.transaction(async (m) => {
      const [s] = await m.query(
        `SELECT id, usuario_id AS "usuarioId", refresh_hash AS hash, revocada_en AS "revocadaEn",
                (expira_en < now()) AS vencida,
                (ultimo_uso < now() - make_interval(secs => $2::int)) AS inactiva
           FROM sesion WHERE id = $1 FOR UPDATE`,
        [sesionId, this.inactividadSeg()],
      );
      if (!s || s.revocadaEn) return { estado: 'INVALIDA' as const };
      // Vencida e inactiva se calculan con el reloj de la BD (no el de Node).
      if (s.vencida) {
        await this.revocarEn(m, s.id, 'EXPIRADA');
        return { estado: 'INVALIDA' as const };
      }
      if (s.inactiva) {
        await this.expirarPorInactividad(m, s.id, ip);
        return { estado: 'INVALIDA' as const };
      }
      if (!iguales(sha256(secreto), s.hash)) {
        // Un refresh ya usado volvió a aparecer: alguien más lo tiene. Se corta la sesión.
        await this.revocarEn(m, s.id, 'REUSO');
        await this.bitacora.registrar(
          {
            usuarioId: s.usuarioId,
            accion: 'SESION_REUSO_DETECTADO',
            entidad: 'sesion',
            entidadId: s.id,
            ip,
          },
          m,
        );
        return { estado: 'INVALIDA' as const };
      }
      const nuevo = randomBytes(32).toString('base64url');
      await m.query(`UPDATE sesion SET refresh_hash = $2, ip = $3 WHERE id = $1`, [
        s.id,
        sha256(nuevo),
        ip || null,
      ]);
      return {
        estado: 'OK' as const,
        usuarioId: s.usuarioId as number,
        sesionId: s.id as string,
        refreshToken: `${s.id}.${nuevo}`,
      };
    });
    if (r.estado !== 'OK') throw invalido;
    return r;
  }

  /**
   * ¿La sesión sigue vigente? (lo consulta el guard en cada petición, con caché corto).
   *
   * `ultimo_uso` es la última actividad REAL del usuario. Cuentan las peticiones normales
   * (`tocar: true`); NO cuentan las rutas de segundo plano (`@SinActividad`, `tocar: false`)
   * ni el refresh del token. Aun así, `tocar: false` valida la inactividad y revoca si toca.
   */
  async activa(
    sesionId: string,
    { tocar = true, ip }: { tocar?: boolean; ip?: string } = {},
  ): Promise<boolean> {
    if (!UUID.test(sesionId)) return false;
    const enCache = sesionCache.leer(sesionId);
    if (enCache !== undefined) return enCache;
    // Una sola lectura calcula todo en el reloj de la BD (sin desfases entre instancias).
    const [s] = await this.ds.query(
      `SELECT (revocada_en IS NULL AND expira_en > now()) AS vigente,
              (ultimo_uso < now() - make_interval(secs => $2::int)) AS inactiva,
              (ultimo_uso < now() - make_interval(secs => $3::int)) AS "tocar"
         FROM sesion WHERE id = $1`,
      [sesionId, this.inactividadSeg(), TOQUE_ULTIMO_USO_SEG],
    );
    const activa = !!s?.vigente && !s.inactiva;
    if (s?.vigente && s.inactiva) {
      // Inactividad: se revoca en BD para que el refresh tampoco la reviva.
      // UPDATE + bitácora atómicos: si falla la bitácora, el rollback deja la sesión sin revocar
      // y la siguiente petición reintenta (el evento de auditoría no se pierde).
      await this.ds.transaction((m) => this.expirarPorInactividad(m, sesionId, ip));
    } else if (activa && tocar && s.tocar) {
      // Escritura acotada: como mucho una por minuto y sesión (no una por petición).
      await this.ds.query(
        `UPDATE sesion SET ultimo_uso = now() WHERE id = $1 AND revocada_en IS NULL`,
        [sesionId],
      );
    }
    // Con la caché de 30 s, la inactividad se mide con un margen de error de ~1 min
    // (granularidad del toque) más hasta 30 s de caché: aceptable frente a 30 min. Una petición
    // @SinActividad que llena la caché puede retrasar hasta 30 s el toque de una petición real.
    // La caché se escribe después del commit de la transacción de arriba.
    sesionCache.guardar(sesionId, activa);
    return activa;
  }

  /**
   * Revoca por inactividad solo si sigue inactiva y sin revocar (condicional: si otra petición
   * la tocó o ya la revocó, no hace nada) y deja UN registro en bitácora.
   */
  private async expirarPorInactividad(m: EntityManager, sesionId: string, ip?: string) {
    const r = filas<{ usuarioId: number }>(
      await m.query(
        `UPDATE sesion SET revocada_en = now(), motivo_revocacion = 'EXPIRADA'
          WHERE id = $1 AND revocada_en IS NULL
            AND ultimo_uso < now() - make_interval(secs => $2::int)
        RETURNING usuario_id AS "usuarioId"`,
        [sesionId, this.inactividadSeg()],
      ),
    );
    sesionCache.invalidar(sesionId);
    if (!r.length) return;
    await this.bitacora.registrar(
      {
        usuarioId: r[0].usuarioId,
        accion: 'SESION_EXPIRADA_INACTIVIDAD',
        entidad: 'sesion',
        entidadId: sesionId,
        ip: ip || null,
      },
      m,
    );
  }

  revocar(sesionId: string, motivo: MotivoRevocacion) {
    return this.revocarEn(this.ds.manager, sesionId, motivo);
  }

  /** Revoca todas las sesiones del usuario (opcionalmente, menos la actual). */
  async revocarTodas(usuarioId: number, motivo: MotivoRevocacion, excepto?: string) {
    const ids = filas<{ id: string }>(
      await this.ds.query(
        `UPDATE sesion SET revocada_en = now(), motivo_revocacion = $2
        WHERE usuario_id = $1 AND revocada_en IS NULL AND ($3::uuid IS NULL OR id <> $3)
        RETURNING id`,
        [usuarioId, motivo, excepto ?? null],
      ),
    );
    ids.forEach((x) => sesionCache.invalidar(x.id));
    return ids.length;
  }

  private async revocarEn(
    m: { query: DataSource['query'] },
    sesionId: string,
    motivo: MotivoRevocacion,
  ) {
    await m.query(
      `UPDATE sesion SET revocada_en = now(), motivo_revocacion = $2 WHERE id = $1 AND revocada_en IS NULL`,
      [sesionId, motivo],
    );
    sesionCache.invalidar(sesionId);
  }
}
