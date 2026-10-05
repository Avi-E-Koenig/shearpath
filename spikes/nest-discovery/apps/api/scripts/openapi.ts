// Writes the OpenAPI document that the typed client is generated from: `pnpm generate` at the root.
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';

const app = await NestFactory.create(AppModule, { logger: false });
const out = new URL('../../../packages/api-client/openapi.json', import.meta.url);
await writeFile(out, `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
await app.close();
