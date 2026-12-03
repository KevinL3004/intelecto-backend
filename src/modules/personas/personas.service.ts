import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { Persona } from '../../database/entities';
import { coincide, patron } from '../../common/utils/busqueda';
import { paginate, PaginationDto } from '../../common/dto/pagination.dto';
import { eliminarODesactivar } from '../../common/utils/soft-delete';
import { BitacoraService } from '../bitacora/bitacora.service';
import { BusinessError } from '../../common/errors';
import { Rol } from '../../common/roles';
import { TokensPasswordService } from '../auth/tokens-password.service';
import { ContactoPersonaDto, CrearPersonaDto, EditarPersonaDto } from './dto/persona.dto';

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

@Injectable()
export class PersonasService {
  constructor(
    @InjectRepository(Persona) private readonly repo: Repository<Persona>,
    private readonly bitacora: BitacoraService,
    private readonly ds: DataSource,
    private readonly tokens: TokensPasswordService,
  ) {}

  async listar(f: PaginationDto) {
    const qb = this.repo.createQueryBuilder('p').orderBy('p.nombres').addOrderBy('p.apellidos');
    if (f.activo) qb.andWhere('p.activo = :a', { a: f.activo === 'true' });
    if (f.q) {
      const q = patron(f.q);
      qb.andWhere(
        new Brackets((w) =>
          w
            .where(coincide("p.nombres || ' ' || p.apellidos"), { q })
            .orWhere(coincide('p.nit'), { q })
            .orWhere(coincide('p.dpi'), { q }),
        ),
      );
    }
    const [data, total] = await qb
      .skip((f.page - 1) * f.limit)
      .take(f.limit)
      .getManyAndCount();
    return paginate(data, total, f);
  }

  async obtener(id: number) {
    const p = await this.repo.findOneBy({ id });
    if (!p) throw new NotFoundException('Persona no encontrada');
    return p;
  }

  async crear(dto: CrearPersonaDto, usuarioId: number, ip: string) {
    const p = await this.repo.save(
      this.repo.create({
        ...dto,
        apellidos: dto.apellidos ?? '',
        nit: dto.nit || 'CF',
        creadoPor: usuarioId,
      }),
    );
    await this.bitacora.registrar({
      usuarioId,
      accion: 'CREAR',
      entidad: 'persona',
      entidadId: p.id,
      despues: p,
      ip,
    });
    return p;
  }

  async editar(id: number, dto: EditarPersonaDto, usuarioId: number, ip: string) {
    const antes = await this.obtener(id);
    const cambiaCorreo = dto.correo !== undefined && dto.correo !== antes.correo;
    const despues = await this.ds.transaction(async (m) => {
      // Editar es solo de Admin; igual se invalidan los tokens si cambia el correo de un usuario.
      const usuarios = cambiaCorreo ? await this.tokens.validarCambioCorreo(m, id, Rol.ADMIN) : [];
      const guardada = await m.getRepository(Persona).save({ ...antes, ...dto });
      await this.bitacora.registrar(
        {
          usuarioId,
          accion: 'EDITAR',
          entidad: 'persona',
          entidadId: id,
          antes,
          despues: guardada,
          ip,
        },
        m,
      );
      await this.tokens.alCambiarCorreo(m, usuarios, usuarioId, ip, id);
      return guardada;
    });
    return despues;
  }

  /**
   * Datos de contacto (cualquier rol). El cliente genérico Consumidor Final no se modifica.
   * El correo de una persona con usuario solo lo cambia un Admin: de él depende la recuperación
   * de contraseña de esa cuenta.
   */
  async contacto(id: number, dto: ContactoPersonaDto, actor: { id: number; rol: Rol }, ip: string) {
    const antes = await this.obtener(id);
    if (antes.nit === 'CF' && norm(`${antes.nombres} ${antes.apellidos}`) === 'consumidor final')
      throw new BusinessError(
        'CLIENTE_GENERICO',
        'Consumidor Final es genérico: registre al cliente con sus datos',
        422,
      );
    const cambios: Partial<Persona> = {};
    if (dto.telefono !== undefined) cambios.telefono = dto.telefono;
    if (dto.correo !== undefined) cambios.correo = dto.correo;
    if (dto.direccion !== undefined) cambios.direccion = dto.direccion;
    const cambiaCorreo = dto.correo !== undefined && dto.correo !== antes.correo;
    return this.ds.transaction(async (m) => {
      const usuarios = cambiaCorreo ? await this.tokens.validarCambioCorreo(m, id, actor.rol) : [];
      const despues = await m.getRepository(Persona).save({ ...antes, ...cambios });
      await this.bitacora.registrar(
        {
          usuarioId: actor.id,
          accion: 'EDITAR_CONTACTO',
          entidad: 'persona',
          entidadId: id,
          antes: { telefono: antes.telefono, correo: antes.correo, direccion: antes.direccion },
          despues: cambios,
          ip,
        },
        m,
      );
      await this.tokens.alCambiarCorreo(m, usuarios, actor.id, ip, id);
      return despues;
    });
  }

  async eliminar(id: number, usuarioId: number, ip: string) {
    const antes = await this.obtener(id);
    const resultado = await eliminarODesactivar(this.repo, id);
    await this.bitacora.registrar({
      usuarioId,
      accion: resultado,
      entidad: 'persona',
      entidadId: id,
      antes,
      ip,
    });
    return { resultado };
  }
}
