import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Usuario } from '../../database/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SesionesService } from './sesiones.service';
import { RecuperacionService } from './recuperacion.service';
import { TokensPasswordService } from './tokens-password.service';
import { CorreoModule } from '../correo/correo.module';

@Module({
  imports: [TypeOrmModule.forFeature([Usuario]), CorreoModule],
  controllers: [AuthController],
  providers: [AuthService, SesionesService, RecuperacionService, TokensPasswordService],
  exports: [SesionesService, TokensPasswordService],
})
export class AuthModule {}
