// The events command: a NestJS standalone application, no HTTP API (ADR 0017).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createLogger } from '../logging.ts';
import { EventsModule } from './events.module.ts';

const app = await NestFactory.createApplicationContext(EventsModule, { logger: createLogger('events') });
app.enableShutdownHooks();
