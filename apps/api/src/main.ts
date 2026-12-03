// The api command: REST commands and queries, and the Socket.IO gateway for live updates.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, configureApp } from './app.module.ts';
import { loadConfig } from './config.ts';
import { createLogger } from './logging.ts';

// The configuration first: a refused one (prod in demo mode) stops the api before it serves anything.
const config = loadConfig();
const app = await NestFactory.create(AppModule, { logger: createLogger('api') });
configureApp(app);
await app.listen(config.PORT);
