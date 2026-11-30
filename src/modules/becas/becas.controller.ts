import { ParamId, Opcional } from '../../common/validation/entrada';
import { Body, Controller, Get, NotFoundException, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { ClientIp, CurrentUser, Roles, UsuarioActual } from '../../common/decorators';
import { Rol } from '../../common/roles';
import { BitacoraService } from '../bitacora/bitacora.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** 0.01 a 100, hasta 2 decimales (p. ej. "50", "25.5"). */
const PORCENTAJE = /^(?!0+(\.0+)?$)(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;

class CrearBecaDto {
  @ApiProperty({ example: 'Beca 50 %' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @MaxLength(60)
  nombre: string;

  @ApiProperty({ example: '50', description: 'Porcentaje de descuento (0.01 a 100)' })
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @Matches(PORCENTAJE, { message: 'Porcentaje inválido (de 0.01 a 100, máximo 2 decimales)' })
  porcentaje: string;
}

class EditarBecaDto {
  @ApiPropertyOptional()
  @Opcional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  nombre?: string;

  @ApiPropertyOptional()
  @Opcional()
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @Matches(PORCENTAJE, { message: 'Porcentaje inválido (de 0.01 a 100, máximo 2 decimales)' })
  porcentaje?: string;

  @ApiPropertyOptional() @Opcional() @IsBoolean() activo?: boolean;
}

class FiltroBecasDto {
  @IsOptional() @IsIn(['true', 'false']) todas?: 'true' | 'false';
}

const CAMPOS = `id, nombre, porcentaje::text AS porcentaje, activo`;

/**
 * Catálogo de becas: el Administrador define nombre y porcentaje; quien vende solo elige
 * una de las activas al cobrar (no puede escribir otro porcentaje).
 */
@ApiTags('becas')
@ApiBearerAuth()
@Controller('becas')
export class BecasController {
  constructor(
    private readonly ds: DataSource,
    private readonly bitacora: BitacoraService,
  ) {}

  /** Activas, para el POS. `?todas=true` (solo Admin) incluye las desactivadas. */
  @Get()
  listar(@Query() f: FiltroBecasDto, @CurrentUser() u: UsuarioActual) {
    const todas = f.todas === 'true' && u.rol === Rol.ADMIN;
    return this.ds.query(
      `SELECT ${CAMPOS} FROM beca ${todas ? '' : 'WHERE activo'} ORDER BY porcentaje, nombre`,
    );
  }

  @Roles(Rol.ADMIN)
  @Post()
  async crear(@Body() dto: CrearBecaDto, @CurrentUser() u: UsuarioActual, @ClientIp() ip: string) {
    const [b] = await this.ds.query(
      `INSERT INTO beca (nombre, porcentaje, creado_por) VALUES ($1, $2, $3) RETURNING ${CAMPOS}`,
      [dto.nombre, dto.porcentaje, u.id],
    );
    await this.bitacora.registrar({
      usuarioId: u.id,
      accion: 'CREAR',
      entidad: 'beca',
      entidadId: b.id,
      despues: b,
      ip,
    });
    return b;
  }

  @Roles(Rol.ADMIN)
  @Patch(':id')
  async editar(
    @ParamId('id') id: number,
    @Body() dto: EditarBecaDto,
    @CurrentUser() u: UsuarioActual,
    @ClientIp() ip: string,
  ) {
    return this.ds.transaction(async (m) => {
      const [antes] = await m.query(`SELECT ${CAMPOS} FROM beca WHERE id = $1 FOR UPDATE`, [id]);
      if (!antes) throw new NotFoundException('Beca no encontrada');
      const [despues] = await m.query(
        `UPDATE beca SET nombre = coalesce($2, nombre), porcentaje = coalesce($3::numeric, porcentaje),
                         activo = coalesce($4, activo)
          WHERE id = $1 RETURNING ${CAMPOS}`,
        [id, dto.nombre ?? null, dto.porcentaje ?? null, dto.activo ?? null],
      );
      await this.bitacora.registrar(
        { usuarioId: u.id, accion: 'EDITAR', entidad: 'beca', entidadId: id, antes, despues, ip },
        m,
      );
      return despues;
    });
  }
}
