import { BullModule } from '@nestjs/bullmq';
import { OpenAIProvider } from '@openai/agents';
import { Global, Inject, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { AGENT_MODEL, AgentService, type AgentModelResolver } from './agent/agent.service';
import { modelNameFor } from './agents/agents.core';
import { RunUsageRepository } from './usage/run-usage.repository';
import { describeDeliveryFailure, OUTBOX_FAILED } from './outbox/delivery-failure.core';
import { describeCompaction, SESSION_COMPACT } from './session/compaction.core';
import { describeExtraction, MEMORY_EXTRACT } from './memory/extraction.core';
import { describeDream, MEMORY_DREAM } from './memory/dream.core';
import { CONTROL_CLASSIFIER, ModelControlClassifier, type ControlClassifier } from './control/control-classifier';
import { ControlProcessor } from './control/control.processor';
import { ControlRepository } from './control/control.repository';
import { ControlService } from './control/control.service';
import { StopRequestRepository } from './control/stop-request.repository';
import { HeartbeatService } from './routines/heartbeat.service';
import { RoutineImportService } from './routines/routine-import.service';
import { RoutineRepository } from './routines/routine.repository';
import { PersonTimezoneService } from './memory/person-timezone.service';
import { PendingWritesRepository } from './memory/pending-writes.repository';
import { OrgRepository } from './org/org.repository';
import { APP_CONFIG, ConfigModule } from './config/config.module';
import type { AppConfig } from './config/config.core';
import { DbModule } from './db/db.module';
import { InboxRepository } from './inbox/inbox.repository';
import { ApprovalRepository } from './approval/approval.repository';
import { InboxService } from './inbox/inbox.service';
import { MemoryRepository } from './memory/memory.repository';
import { DispatcherProcessor } from './outbox/dispatcher.processor';
import { DispatcherService } from './outbox/dispatcher.service';
import { OutboxRepository } from './outbox/outbox.repository';
import { EventRouter } from './inbox/event.router';
import { AgentsAuditModule } from './agents/agents-audit.module';
import { AgentsModule } from './agents/agents.module';
import { RegistriesModule } from './registries.module';
import { SessionRepository } from './session/session.repository';
import { SchedulerProcessor } from './scheduler/scheduler.processor';
import { SchedulerService } from './scheduler/scheduler.service';
import { TimerRepository } from './scheduler/timer.repository';
import { CONTROL_QUEUE, OUTBOX_QUEUE, RUNS_QUEUE, TIMERS_QUEUE, TriggerService } from './trigger/trigger.service';
import { RunProcessor } from './worker/run.processor';
import { RunService } from './worker/run.service';
import { SweepService } from './worker/sweep.service';
import { RunLockService } from './worker/run-lock.service';

const DISPATCH_INTERVAL_MS = 2_000;

@Global()
@Module({
  imports: [
    ConfigModule,
    DbModule,
    RegistriesModule,
    AgentsModule,
    AgentsAuditModule,
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        prefix: config.queuePrefix,
        connection: { url: config.redisUrl, maxRetriesPerRequest: null },
      }),
    }),
    BullModule.registerQueue({ name: RUNS_QUEUE }, { name: OUTBOX_QUEUE }, { name: TIMERS_QUEUE }, { name: CONTROL_QUEUE }),
  ],
  providers: [
    {
      provide: AGENT_MODEL,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): AgentModelResolver => {
        const provider = new OpenAIProvider();
        return (alias) => provider.getModel(modelNameFor(alias, config));
      },
    },
    {
      provide: CONTROL_CLASSIFIER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): ControlClassifier => {
        const provider = new OpenAIProvider();
        return new ModelControlClassifier(() => provider.getModel(modelNameFor('fast', config)));
      },
    },
    ControlService,
    ControlProcessor,
    ControlRepository,
    StopRequestRepository,
    AgentService,
    OrgRepository,
    InboxRepository,
    InboxService,
    TriggerService,
    SessionRepository,
    OutboxRepository,
    MemoryRepository,
    ApprovalRepository,
    RunUsageRepository,
    RoutineRepository,
    RoutineImportService,
    HeartbeatService,
    PendingWritesRepository,
    PersonTimezoneService,
    TimerRepository,
    SchedulerService,
    SchedulerProcessor,
    DispatcherService,
    DispatcherProcessor,
    RunLockService,
    RunService,
    SweepService,
    RunProcessor,
  ],
  exports: [
    InboxService,
    RegistriesModule,
    AgentsModule,
    RoutineRepository,
    PersonTimezoneService,
  ],
})
export class CoreModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly trigger: TriggerService,
    private readonly sweeper: SweepService,
    private readonly router: EventRouter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.router.register({ kind: OUTBOX_FAILED, describe: describeDeliveryFailure });
    this.router.register({ kind: SESSION_COMPACT, describe: describeCompaction });
    this.router.register({ kind: MEMORY_EXTRACT, describe: describeExtraction });
    this.router.register({ kind: MEMORY_DREAM, describe: describeDream });
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.trigger.scheduleSweeps(this.config.sweepIntervalMs, DISPATCH_INTERVAL_MS);
    await this.sweeper.sweep(new Date());
  }
}
