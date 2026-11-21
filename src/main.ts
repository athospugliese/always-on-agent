import './core/agent/tracing-bootstrap';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';

const bootstrap = async (): Promise<void> => {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { rawBody: true });
  app.enableShutdownHooks();
  await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
};

void bootstrap();
