// The api command: REST (and, from #52, the Socket.IO gateway).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { loadConfig } from './config.ts';
import { createLogger } from './logging.ts';

const app = await NestFactory.create(AppModule, { logger: createLogger('api') });
app.enableShutdownHooks();
await app.listen(loadConfig().PORT);
