import { type INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { AdminController } from './admin/admin.controller.ts';
import { CoordinationController } from './coordination/coordination.controller.ts';
import { loadConfig } from './config.ts';
import { AuthDatabaseModule, DatabaseModule } from './database.ts';
import { HealthController } from './health.controller.ts';
import { SameOriginGuard } from './http/origin.ts';
import { ProblemDetailsFilter } from './http/problem-details.filter.ts';
import { InventoryController } from './inventory/inventory.controller.ts';
import { LedgerController } from './ledger/ledger.controller.ts';
import { LiveModule, useLiveAdapter } from './live/live.module.ts';
import { OrderingController } from './ordering/ordering.controller.ts';
import { PlanningController } from './planning/planning.controller.ts';
import { ProductionController } from './production/production.controller.ts';
import { SessionController } from './session/session.controller.ts';

/**
 * The api command: one thin controller per context over its package (ADR 0017). Requests are
 * parsed and responses serialized by their zod schemas (ADR 0012), and every error leaves as
 * problem details.
 */
@Module({
  imports: [DatabaseModule, AuthDatabaseModule, LiveModule],
  controllers: [
    AdminController,
    HealthController,
    SessionController,
    InventoryController,
    LedgerController,
    OrderingController,
    PlanningController,
    ProductionController,
    CoordinationController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: SameOriginGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}

/** What main.ts and the tests both apply, so the tests see the routes as served. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  // The client's address, for sign-in throttling (#181): the one the trusted proxies saw.
  (app.getHttpAdapter().getInstance() as { set(name: string, value: unknown): void }).set('trust proxy', loadConfig().TRUST_PROXY_HOPS);
  app.use(cookieParser());
  useLiveAdapter(app);
  app.enableShutdownHooks();
}
