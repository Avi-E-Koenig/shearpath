import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { Problem } from './dtos.ts';

/** The OpenAPI document, generated from the controllers and their zod DTOs (ADR 0012). */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('Shearpath spike API').setVersion('1').build();
  return cleanupOpenApiDoc(SwaggerModule.createDocument(app, config, { extraModels: [Problem] }));
}
