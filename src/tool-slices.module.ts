import { Module } from '@nestjs/common';
import { TimersModule } from './features/timers/timers.module';
import { WebhooksModule } from './features/webhooks/webhooks.module';

@Module({ imports: [TimersModule, WebhooksModule] })
export class ToolSlicesModule {}
