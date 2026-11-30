// The api command: REST commands and queries, and the Socket.IO gateway for live updates.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, configureApp } from './app.module.ts';
import { loadConfig } from './config.ts';
import { createLogger } from './logging.ts';

const app = await NestFactory.create(AppModule, { logger: createLogger('api') });
configureApp(app);
await app.listen(loadConfig().PORT);
