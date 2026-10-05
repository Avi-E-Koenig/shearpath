import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { DatabaseModule } from './database.module.ts';
import { DomainErrorsFilter } from './domain-errors.filter.ts';
import { InventoryModule } from './inventory/inventory.module.ts';

@Module({
  imports: [DatabaseModule, InventoryModule],
  providers: [{ provide: APP_FILTER, useClass: DomainErrorsFilter }],
})
export class AppModule {}
