import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { BusinessError } from '../../common/errors';
import { estadoUsuarioCache } from '../../common/guards/estado-usuario';
import { BCRYPT_COSTO, mensajePassword, problemasPassword } from '../../common/utils/password';
import { filas } from '../../common/utils/filas';
import { BitacoraService } from '../bitacora/bitacora.service';
import { CorreoService } from '../correo/correo.service';
import { enlaceRestablecer } from '../correo/plantillas-cuenta';
import { SesionesService } from './sesiones.service';
import { hashToken, TokensPasswordService } from './tokens-password.service';

/** Máximo de tokens de recuperación por usuario en la última hora. */
const MAX_POR_HORA = 3;
/** Un token real mide 43 caracteres: más que esto no puede ser uno. */
const TOKEN_MAX = 100;

const tokenInvalido = () =>
  new BusinessError('TOKEN_INVALIDO', 'El enlace no es válido o ya venció', 400);

const esTokenInvalido = (e: BusinessError) =>
  (e.getResponse() as { error?: string }).error === 'TOKEN_INVALIDO';

interface Candidato {
  id: number;
  username: string;
  correo: string;
}

@Injectable()
export class RecuperacionService {
  private readonly log = new Logger('Recuperacion');

  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly tokens: TokensPasswordService,
    private readonly correo: CorreoService,
    private readonly sesiones: SesionesService,
    private readonly bitacora: BitacoraService,
  ) {}

  /**
   * Pide el enlace de recuperación. Responde de inmediato y sin importar si la cuenta existe: la
   * búsqueda, el token y el encolado corren en segundo plano, así que el cliente no puede medir
   * diferencias de tiempo. El correo solo se encola (lo envía el proceso de la bandeja).
   */
  async solicitar(identificador: string, ip: string): Promise<void> {
    if (!this.correo.habilitado) return;
    void this.procesarSolicitud(identificador, ip).catch((e) =>
      // Sin identificador ni correo: solo el tipo de error.
      this.log.error(`Falló la solicitud de recuperación: ${(e as Error).name}`),
    );
  }

  /** Trabajo de `solicitar` (público para poder probarlo; llamar solo desde `solicitar`). */
  async procesarSolicitud(identificador: string, ip: string): Promise<void> {
    const id = String(identificador ?? '')
      .trim()
      .toLowerCase();
    const cuentas = filas<Candidato>(
      await this.ds.query(
        `SELECT u.id, u.username, p.correo
           FROM usuario u
           JOIN persona p ON p.id = u.persona_id
          WHERE u.activo AND p.correo IS NOT NULL AND btrim(p.correo) <> ''
            AND (lower(u.username) = $1 OR lower(btrim(p.correo)) = $1)
          ORDER BY u.id LIMIT 10`,
        [id],
      ),
    );
    for (const c of cuentas) {
      try {
        await this.ds.transaction((m) => this.crearYEncolar(m, c, ip));
      } catch (e) {
        // Nunca se informa al cliente (no distinguir cuentas); queda en el log sin el correo.
        this.log.error(
          `No se pudo generar la recuperación del usuario ${c.id}: ${(e as Error).name}`,
        );
      }
    }
  }

  private async crearYEncolar(m: DataSource['manager'], c: Candidato, ip: string) {
    // Serializa solicitudes simultáneas del mismo usuario para respetar el límite.
    await m.query(`SELECT id FROM usuario WHERE id = $1 FOR UPDATE`, [c.id]);
    const [{ n }] = filas<{ n: number }>(
      await m.query(
        `SELECT count(*)::int AS n FROM token_password
          WHERE usuario_id = $1 AND proposito = 'RECUPERACION' AND creado_en > now() - interval '1 hour'`,
        [c.id],
      ),
    );
    if (n >= MAX_POR_HORA) return;
    const token = await this.tokens.generar(m, c.id, 'RECUPERACION');
    const base = String(this.config.get<string>('FRONTEND_URL') ?? '');
    await this.correo.encolarTransaccional(
      m,
      'RECUPERACION_PASSWORD',
      c.correo,
      {
        username: c.username,
        enlace: enlaceRestablecer(base, token, 'recuperacion'),
        vigenciaMin: this.tokens.vigenciaMin('RECUPERACION'),
      },
      null,
    );
    await this.bitacora.registrar(
      {
        usuarioId: c.id,
        accion: 'SOLICITAR_RECUPERACION',
        entidad: 'usuario',
        entidadId: c.id,
        ip,
      },
      m,
    );
  }

  /** Canjea el token (recuperación o bienvenida) y fija la nueva contraseña, todo en una transacción. */
  async restablecer(token: string, nueva: string, ip: string): Promise<void> {
    let usuarioId: number;
    try {
      usuarioId = await this.canjear(token, nueva, ip);
    } catch (e) {
      if (e instanceof BusinessError && esTokenInvalido(e)) await this.registrarFallido(ip);
      throw e;
    }
    // Tras el commit: si fallara la transacción no se cierran sesiones por nada.
    try {
      await this.sesiones.revocarTodas(usuarioId, 'RESET_PASSWORD');
    } catch (e) {
      this.log.error(
        `Contraseña restablecida pero no se pudieron revocar las sesiones del usuario ${usuarioId}: ${(e as Error).name}`,
      );
    }
    estadoUsuarioCache.invalidar(usuarioId);
  }

  /** Intento con token inválido: queda la IP en bitácora (nunca el token). */
  private async registrarFallido(ip: string) {
    try {
      await this.bitacora.registrar({
        usuarioId: null,
        accion: 'RESTABLECER_FALLIDO',
        entidad: 'usuario',
        ip,
      });
    } catch {
      this.log.warn('No se pudo registrar un intento fallido de restablecer');
    }
  }

  private async canjear(token: string, nueva: string, ip: string): Promise<number> {
    if (typeof token !== 'string' || !token || token.length > TOKEN_MAX) throw tokenInvalido();
    return this.ds.transaction(async (m) => {
      const [t] = filas<{ id: number; usuarioId: number; username: string; proposito: string }>(
        await m.query(
          `SELECT t.id, t.usuario_id AS "usuarioId", u.username, t.proposito
             FROM token_password t
             JOIN usuario u ON u.id = t.usuario_id
            WHERE t.token_hash = $1 AND t.usado_en IS NULL AND t.expira_en > now() AND u.activo
              FOR UPDATE OF t`,
          [hashToken(token)],
        ),
      );
      if (!t) throw tokenInvalido();

      const problemas = problemasPassword(nueva, t.username);
      if (problemas.length)
        throw new BusinessError('PASSWORD_DEBIL', mensajePassword(problemas), 400);

      await m.query(
        `UPDATE usuario
            SET password_hash = $1, debe_cambiar_password = false,
                intentos_fallidos = 0, bloqueado_hasta = NULL
          WHERE id = $2`,
        [await bcrypt.hash(nueva, BCRYPT_COSTO), t.usuarioId],
      );
      // Este token y cualquier otro del usuario quedan sin uso posible.
      await m.query(
        `UPDATE token_password SET usado_en = now() WHERE usuario_id = $1 AND usado_en IS NULL`,
        [t.usuarioId],
      );
      await this.bitacora.registrar(
        {
          usuarioId: t.usuarioId,
          accion: 'RESTABLECER_PASSWORD',
          entidad: 'usuario',
          entidadId: t.usuarioId,
          despues: { proposito: t.proposito },
          ip,
        },
        m,
      );
      return t.usuarioId;
    });
  }
}
