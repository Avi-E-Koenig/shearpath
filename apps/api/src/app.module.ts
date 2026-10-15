import { type INestApplication, Module } from '@nestjs/common';
import { DatabaseModule } from './database.ts';
import { HealthController } from './health.controller.ts';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
})
export class AppModule {}

/** What main.ts and the tests both apply, so the tests see the routes as served. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}
