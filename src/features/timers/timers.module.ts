import { Module, type OnModuleInit } from '@nestjs/common';
import { EventRouter } from '../../core/inbox/event.router';
import { ToolRegistry } from '../../core/tools/tool.registry';
import { TIMER_DUE } from '../../core/scheduler/scheduler.core';
import { describeTimerDue } from './timers.core';
import { TIMER_TOOLS } from './timers.tools';

@Module({})
export class TimersModule implements OnModuleInit {
  constructor(
    private readonly tools: ToolRegistry,
    private readonly router: EventRouter,
  ) {}

  onModuleInit(): void {
    this.tools.register(...TIMER_TOOLS);
    this.router.register({ kind: TIMER_DUE, describe: describeTimerDue });
  }
}
