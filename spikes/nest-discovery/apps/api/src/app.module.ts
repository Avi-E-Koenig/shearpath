import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { DatabaseModule } from './database.module.ts';
import { InventoryModule } from './inventory/inventory.module.ts';
import { LiveModule } from './live/live.module.ts';
import { ProblemDetailsFilter } from './problem-details.filter.ts';
import { StartupCheckModule } from './startup-check.module.ts';

@Module({
  imports: [DatabaseModule.forRoot((config) => config.DATABASE_URL), StartupCheckModule, InventoryModule, LiveModule],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
