// Writes the OpenAPI document that the typed client is generated from: `pnpm generate` at the root.
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import { openApiDocument } from '@spike/api-client/document';
import { AppModule } from '../src/app.module.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';

const app = await NestFactory.create(AppModule, { logger: false });
await writeFile(openApiDocument, `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
await app.close();
