import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { Problem } from './http/dtos.ts';
import { SESSION_COOKIE } from './http/workspace.ts';

/** The OpenAPI document, generated from the controllers and their zod DTOs (ADR 0012). */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Shearpath API')
    .setVersion('1')
    .addCookieAuth(SESSION_COOKIE, { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE }, SESSION_COOKIE)
    .build();
  return cleanupOpenApiDoc(SwaggerModule.createDocument(app, config, { extraModels: [Problem] }));
}
