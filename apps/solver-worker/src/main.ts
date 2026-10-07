// The solver worker: a NestJS standalone application, no HTTP API (ADR 0010, ADR 0017).
import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.ts';

const app = await NestFactory.createApplicationContext(WorkerModule, {
  logger: new ConsoleLogger('shearpath-solver-worker', { json: true }),
});
app.enableShutdownHooks();
