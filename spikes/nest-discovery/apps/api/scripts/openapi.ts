// Writes the OpenAPI document that the typed client is generated from: `pnpm generate` at the root.
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import { openApiDocument } from '@spike/api-client/document';
import { AppModule } from '../src/app.module.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';

// The document needs no database: postgres.js connects on first query, and the generator runs
// none. So a credential-free placeholder satisfies the config, which has no defaults (ADR 0021).
process.env.DATABASE_URL ??= 'postgres://generator@localhost/unused';

const app = await NestFactory.create(AppModule, { logger: ['error'] });
await writeFile(openApiDocument, `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
await app.close();
