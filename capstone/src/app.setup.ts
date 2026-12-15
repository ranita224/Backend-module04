import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware.js';
import { parseOrigins } from './config/env.js';

/** Everything that is configured on the HTTP app (shared by main.ts and the e2e tests). */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);

  // Middleware runs FIRST: request id + access log. Registered here (before body parsing) so that
  // even requests with a broken body get an id and a log line.
  const requestLogger = new RequestLoggerMiddleware();
  app.use((req: Request, res: Response, next: NextFunction) =>
    requestLogger.use(req, res, next),
  );

  app.use(helmet()); // secure headers: nosniff, frameguard, HSTS, CSP, no x-powered-by...
  app.enableCors({
    origin: parseOrigins(config.get<string>('CORS_ORIGINS')), // allow-list; empty list = no cross-origin access
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();

  if (config.get<boolean>('SWAGGER_ENABLED')) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Campus Events Hub API')
        .setDescription(
          'NestJS capstone: auth, RBAC, RSVP with capacity, poster upload, live seats, AI descriptions',
        )
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, document);
  }
}
