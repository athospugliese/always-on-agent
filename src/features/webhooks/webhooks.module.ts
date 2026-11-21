import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { ChannelRegistry } from '../../core/registry/channel.registry';
import { ToolRegistry } from '../../core/registry/tool.registry';
import { parseWebhookConfig } from './webhooks.core';
import { WEBHOOKS_INSTRUCTIONS } from './webhooks.prompt';
import { WebhookSender } from './webhooks.sender';
import { buildWebhookPostTool, webhookDestination } from './webhooks.tools';

@Module({ providers: [WebhookSender] })
export class WebhooksModule implements OnModuleInit {
  private readonly logger = new Logger(WebhooksModule.name);

  constructor(
    private readonly tools: ToolRegistry,
    private readonly channels: ChannelRegistry,
    private readonly sender: WebhookSender,
  ) {}

  onModuleInit(): void {
    const config = parseWebhookConfig(process.env.DISCORD_WEBHOOKS);
    if (!config.ok) {
      throw new Error(`DISCORD_WEBHOOKS inválido na entrada ${config.error.entry}`);
    }
    this.sender.configure(config.value);
    this.channels.register(this.sender);
    const webhookPost = buildWebhookPostTool(this.sender.names());
    this.tools.register({
      name: 'webhooks',
      instructions: WEBHOOKS_INSTRUCTIONS,
      tools: [webhookPost],
      writeTools: [webhookPost.name],
      destinations: { [webhookPost.name]: webhookDestination },
    });
    this.logger.log(`webhooks configured: ${this.sender.names().join(', ') || 'none'}`);
  }
}
