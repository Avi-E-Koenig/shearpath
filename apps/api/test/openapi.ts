import { Test } from '@nestjs/testing';
import { fileURLToPath } from 'node:url';
import { AppModule, configureApp } from '../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../src/database.ts';
import { buildOpenApiDocument } from '../src/openapi.ts';

export const openApiFile = fileURLToPath(new URL('../openapi.json', import.meta.url));

/** The document as the running api would build it; no database is needed to describe the routes. */
export async function generateOpenApi(): Promise<string> {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue({ end: () => Promise.resolve() })
    .overrideProvider(AUTH_DATABASE)
    .useValue({ end: () => Promise.resolve() })
    .compile();
  const app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  try {
    return `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`;
  } finally {
    await app.close();
  }
}
