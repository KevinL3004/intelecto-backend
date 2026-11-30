import { Module } from '@nestjs/common';
import { BecasController } from './becas.controller';

@Module({ controllers: [BecasController] })
export class BecasModule {}
