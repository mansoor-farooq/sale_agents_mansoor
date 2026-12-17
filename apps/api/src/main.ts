import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { corsOriginDelegate } from './common/cors';
import { JsonLogger, resolveLogLevels, wantsJsonLogs } from './common/logging/json-logger';
import { requestLoggingMiddleware } from './common/logging/request-logging.middleware';

async function bootstrap() {
  const app = await NestFactory.create(
    AppModule,
    wantsJsonLogs() ? { logger: new JsonLogger(resolveLogLevels()) } : {},
  );

  app.setGlobalPrefix('api');
  app.use(requestLoggingMiddleware);
  app.use(cookieParser());
  app.use((_req: Request, res: Response, next: NextFunction) => {
    // API responses contain tenant/session scoped data and must not be replayed
    // by the browser, a service worker, or an intermediate proxy.
    res.setHeader('Cache-Control', 'no-store, max-age=0, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: corsOriginDelegate,
    credentials: true,
  });

  const port = Number(process.env.API_PORT || process.env.PORT) || 5001;
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
