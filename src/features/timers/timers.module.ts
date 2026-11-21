import { Module, type OnModuleInit } from '@nestjs/common';
import { EventRouter } from '../../core/registry/event.router';
import { ToolRegistry } from '../../core/registry/tool.registry';
import { TIMER_DUE } from '../../core/scheduler/scheduler.core';
import { describeTimerDue } from './timers.core';
import { TIMERS_INSTRUCTIONS } from './timers.prompt';
import { timerCancelTool, timerFollowupTool, timerListTool, timerScheduleTool } from './timers.tools';

@Module({})
export class TimersModule implements OnModuleInit {
  constructor(
    private readonly tools: ToolRegistry,
    private readonly router: EventRouter,
  ) {}

  onModuleInit(): void {
    this.tools.register({
      name: 'timers',
      instructions: TIMERS_INSTRUCTIONS,
      tools: [timerFollowupTool, timerScheduleTool, timerListTool, timerCancelTool],
      writeTools: [timerFollowupTool.name, timerScheduleTool.name, timerCancelTool.name],
    });
    this.router.register({ kind: TIMER_DUE, describe: describeTimerDue });
  }
}
