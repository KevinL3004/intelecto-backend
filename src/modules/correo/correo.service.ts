import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { bool } from '../../config/env.validation';
import { consultarVenta, datosEmpresa } from '../ventas/consulta-venta';
import { plantillaComprobante } from './plantilla-comprobante';
import { plantillaCuenta, type TipoCorreoCuenta } from './plantillas-cuenta';
import { filas } from '../../common/utils/filas';
import {
  crearTransporte,
  enmascararCorreos,
  proveedorDe,
  type TransporteCorreo,
} from './transporte-correo';
import { vigenciaTokenMin } from '../../common/utils/vigencia-token';

export type TipoCorreo = 'COMPROBANTE' | 'ENTREGA_COMPLETA' | TipoCorreoCuenta;
interface Pendiente {
  id: number;
  ventaId: number | null;
  destinatario: string;
  intentos: number;
  tipo: TipoCorreo;
  /** Datos efímeros de correos de cuenta (enlace). NULL al terminar el envío. */
  datos: Record<string, unknown> | null;
}

/** Espera antes de cada reintento (minutos): 1, 5, 15, 60, 180. Al 6.º fallo queda FALLIDO. */
const ESPERAS_MIN = [1, 5, 15, 60, 180];
const MAX_INTENTOS = ESPERAS_MIN.length + 1;
const CADA_MS = 15_000;
const LOTE = 10;
/** Cada cuánto se limpian los tokens de contraseña viejos (ms). */
const LIMPIEZA_CADA_MS = 3_600_000;

/**
 * Correo saliente con bandeja (tabla correo_saliente): la venta solo encola en su misma
 * transacción y un proceso en segundo plano envía, con reintentos. Si el proveedor de correo
 * falla, la venta no se ve afectada. El contenido no se guarda: se arma al enviar.
 */
@Injectable()
export class CorreoService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Correo');
  private transporte: TransporteCorreo | null = null;
  private timer?: NodeJS.Timeout;
  private timerMantenimiento?: NodeJS.Timeout;
  private ocupado = false;
  private ultimaLimpieza = 0;

  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
  ) {}

  get habilitado() {
    return bool(this.config.get<string>('CORREO_HABILITADO'));
  }

  onModuleInit() {
    // El mantenimiento (vencer enlaces, limpiar tokens) no depende del transporte: corre también
    // con el correo deshabilitado, para que no queden enlaces ni datos viejos en la bandeja.
    void this.mantener();
    this.timerMantenimiento = setInterval(() => void this.mantener(), CADA_MS);
    this.timerMantenimiento.unref();
    if (!this.habilitado) {
      this.log.log('Envío de correos deshabilitado (CORREO_HABILITADO=false)');
      return;
    }
    this.transporte = crearTransporte((k) => this.config.get<string>(k));
    this.timer = setInterval(() => void this.procesar(), CADA_MS);
    this.timer.unref();
    this.log.log(
      `Envío de correos habilitado (proveedor: ${proveedorDe(this.config.get<string>('CORREO_PROVEEDOR'))})`,
    );
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearInterval(this.timerMantenimiento);
    this.transporte?.cerrar?.();
  }

  /** Encola el comprobante dentro de la transacción de quien llama. No hace nada si está deshabilitado. */
  async encolarComprobante(
    m: EntityManager,
    ventaId: number,
    destinatario: string,
    usuarioId: number | null,
    tipo: TipoCorreo = 'COMPROBANTE',
  ) {
    if (!this.habilitado) return false;
    await m.query(
      `INSERT INTO correo_saliente (venta_id, tipo, destinatario, creado_por)
       VALUES ($1, $4, $2, $3)`,
      [ventaId, destinatario.trim().toLowerCase(), usuarioId, tipo],
    );
    // Intenta enviar pronto, sin esperar al siguiente ciclo.
    setTimeout(() => void this.procesar(), 500).unref();
    return true;
  }

  /**
   * Encola un correo de cuenta (bienvenida, recuperación, aviso) sin venta. `datos` guarda lo
   * efímero que la plantilla necesita (p. ej. el enlace) y se borra al terminar el envío.
   */
  async encolarTransaccional(
    m: Pick<EntityManager, 'query'>,
    tipo: TipoCorreoCuenta,
    destinatario: string,
    datos: Record<string, unknown>,
    usuarioId: number | null,
  ) {
    if (!this.habilitado) return false;
    await m.query(
      `INSERT INTO correo_saliente (tipo, destinatario, datos, creado_por)
       VALUES ($1, $2, $3::jsonb, $4)`,
      [tipo, destinatario.trim().toLowerCase(), JSON.stringify(datos), usuarioId],
    );
    setTimeout(() => void this.procesar(), 500).unref();
    return true;
  }

  /** Toma un lote de correos pendientes y los envía. Seguro con varias instancias (SKIP LOCKED). */
  async procesar() {
    if (!this.transporte || this.ocupado) return;
    this.ocupado = true;
    try {
      // "Reserva" el lote: si el proceso muere a mitad, se reintentan tras 10 min.
      const lote = filas<Pendiente>(
        await this.ds.query(
          `UPDATE correo_saliente SET intentos = intentos + 1, proximo_intento = now() + interval '10 minutes'
            WHERE id IN (SELECT id FROM correo_saliente
                          WHERE estado = 'PENDIENTE' AND proximo_intento <= now()
                          ORDER BY id LIMIT ${LOTE} FOR UPDATE SKIP LOCKED)
            RETURNING id, venta_id AS "ventaId", destinatario, intentos, tipo, datos`,
        ),
      );
      for (const c of lote) await this.enviarUno(c);
    } catch (e) {
      this.log.error(`Error procesando la bandeja de correo: ${(e as Error).message}`);
    } finally {
      this.ocupado = false;
    }
  }

  /** Tareas de la bandeja que no necesitan transporte. Cada una atrapa sus propios errores. */
  async mantener() {
    await this.limpiarTokens();
    await this.vencerEnlaces();
  }

  /** Borra tokens de contraseña vencidos o usados hace más de 7 días (como mucho una vez por hora). */
  private async limpiarTokens() {
    if (Date.now() - this.ultimaLimpieza < LIMPIEZA_CADA_MS) return;
    this.ultimaLimpieza = Date.now();
    try {
      await this.ds.query(
        `DELETE FROM token_password
          WHERE expira_en < now() - interval '7 days' OR usado_en < now() - interval '7 days'`,
      );
    } catch (e) {
      // La limpieza nunca debe detener el envío de correos.
      this.log.warn(`No se pudo limpiar tokens viejos: ${(e as Error).message}`);
    }
  }

  /**
   * Los correos de cuenta pendientes más viejos que la vigencia de su token ya no sirven (el
   * enlace vencería de todos modos): pasan a FALLIDO y se borra el enlace guardado.
   */
  private async vencerEnlaces() {
    try {
      const get = (k: string) => this.config.get(k);
      await this.ds.query(
        `UPDATE correo_saliente
            SET estado = 'FALLIDO', datos = NULL, ultimo_error = 'enlace vencido'
          WHERE estado = 'PENDIENTE'
            AND ((tipo = 'RECUPERACION_PASSWORD' AND creado_en < now() - make_interval(mins => $1::int))
              OR (tipo = 'BIENVENIDA' AND creado_en < now() - make_interval(mins => $2::int)))`,
        [vigenciaTokenMin(get, 'RECUPERACION'), vigenciaTokenMin(get, 'BIENVENIDA')],
      );
    } catch (e) {
      this.log.warn(`No se pudo vencer enlaces de correo: ${(e as Error).message}`);
    }
  }

  /** Arma asunto y contenido según el tipo. Los correos de cuenta salen de `datos`. */
  private async armar(c: Pendiente) {
    const empresa = await datosEmpresa(this.ds);
    if (c.tipo === 'COMPROBANTE' || c.tipo === 'ENTREGA_COMPLETA') {
      const venta = c.ventaId ? await consultarVenta(this.ds, c.ventaId) : null;
      if (!venta) throw Object.assign(new Error('La venta ya no existe'), { permanente: true });
      return plantillaComprobante(venta, empresa, c.tipo);
    }
    if (!c.datos)
      throw Object.assign(new Error('El correo ya no tiene sus datos'), { permanente: true });
    return plantillaCuenta(c.tipo, c.datos, empresa.nombre);
  }

  private async enviarUno(c: Pendiente) {
    try {
      const { asunto, html, texto } = await this.armar(c);
      const responder = this.config.get<string>('CORREO_RESPONDER_A');
      await this.transporte!.enviar({
        from: this.config.get<string>('CORREO_REMITENTE') ?? '',
        ...(responder ? { replyTo: responder } : {}),
        to: c.destinatario,
        subject: asunto,
        text: texto,
        html,
      });
    } catch (e) {
      await this.registrarFallo(c, e as Error & { permanente?: boolean; status?: number });
      return;
    }
    // Ya salió: si falla este UPDATE NO se trata como fallo de envío (se reenviaría el correo).
    try {
      await this.ds.query(
        `UPDATE correo_saliente SET estado = 'ENVIADO', enviado_en = now(), ultimo_error = NULL, datos = NULL WHERE id = $1`,
        [c.id],
      );
    } catch (e) {
      this.log.error(
        `Correo ${c.id} enviado pero no se pudo marcar como ENVIADO: ${limpiar((e as Error).message)}`,
      );
    }
  }

  private async registrarFallo(
    c: Pendiente,
    err: Error & { permanente?: boolean; status?: number },
  ) {
    // Rechazo definitivo (p. ej. buzón inexistente, 4xx de la API): no tiene sentido reintentar.
    const definitivo = err.permanente === true;
    const agotado = c.intentos >= MAX_INTENTOS;
    const espera = ESPERAS_MIN[Math.min(c.intentos - 1, ESPERAS_MIN.length - 1)];
    const terminal = definitivo || agotado;
    const mensaje = limpiar(err.message);
    if (err.status === 401 || err.status === 403)
      this.log.error(
        `El proveedor de correo rechazó las credenciales (HTTP ${err.status}): revise BREVO_API_KEY, la allowlist de IP o el remitente verificado`,
      );
    try {
      await this.ds.query(
        `UPDATE correo_saliente
            SET estado = $2, ultimo_error = $3,
                proximo_intento = now() + ($4 || ' minutes')::interval${terminal ? ', datos = NULL' : ''}
          WHERE id = $1`,
        [c.id, terminal ? 'FALLIDO' : 'PENDIENTE', mensaje, espera],
      );
    } catch (e) {
      // Un fallo de BD aquí no debe tumbar el resto del lote: la reserva vuelve a intentarlo a los 10 min.
      this.log.error(
        `Correo ${c.id}: no se pudo registrar el fallo: ${limpiar((e as Error).message)}`,
      );
    }
    // En el log no va el destinatario (dato personal), solo el id.
    this.log.warn(`Correo ${c.id} no enviado (intento ${c.intentos}): ${mensaje}`);
  }
}

/** Mensaje de error sin saltos de línea, sin direcciones de correo y acotado. */
const limpiar = (s: string) =>
  enmascararCorreos(String(s ?? 'Error'))
    .replace(/\s+/g, ' ')
    .slice(0, 250);
