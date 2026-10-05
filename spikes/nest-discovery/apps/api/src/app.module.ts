import { Module } from '@nestjs/common';
import { DatabaseModule } from './database.module.ts';
import { InventoryModule } from './inventory/inventory.module.ts';

@Module({ imports: [DatabaseModule, InventoryModule] })
export class AppModule {}
