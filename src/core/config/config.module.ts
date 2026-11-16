import { Global, Module } from '@nestjs/common';
import { parseConfig, type AppConfig } from './config.core';

export const APP_CONFIG = Symbol('APP_CONFIG');

const loadConfig = (): AppConfig => {
  const result = parseConfig(process.env);
  if (!result.ok) {
    throw new Error(`Invalid environment: ${result.error.issues.join('; ')}`);
  }
  return result.value;
};

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: loadConfig }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
