import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentDirectory } from '../agents/agent.directory';
import { agentBehind } from '../agents/agents.errors';
import { DB, type Database, type Transaction } from '../db/db.module';
import { assertNever } from '../shared/assert-never';
import { inboxKeyOf, RUN_PRIORITY } from '../inbox/inbox.core';
import { InboxRepository } from '../inbox/inbox.repository';
import type { InboxEvent } from '../inbox/inbox.types';
import { OutboxRepository } from '../outbox/outbox.repository';
import { SessionRepository } from '../session/session.repository';
import { TriggerService } from '../trigger/trigger.service';
import { CONTROL_CLASSIFIER, type ControlClassifier } from './control-classifier';
import { classifyByRules, CONTROL_SOURCE, decideControl, messageTextOf, type ControlIntent } from './control.core';
import { ControlRepository } from './control.repository';
import { controlNotice, planControl, replyTargetOfMessage, type ControlEffect } from './controls.core';
import { StopRequestRepository } from './stop-request.repository';
import { eventIdOf, runIdOf, type AgentId, type EventId } from '../shared/ids';

@Injectable()
export class ControlService {
  private readonly logger = new Logger(ControlService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CONTROL_CLASSIFIER) private readonly classifier: ControlClassifier,
    private readonly inbox: InboxRepository,
    private readonly agents: AgentDirectory,
    private readonly controls: ControlRepository,
    private readonly stops: StopRequestRepository,
    private readonly outbox: OutboxRepository,
    private readonly trigger: TriggerService,
    private readonly sessions: SessionRepository,
  ) {}

  async classify(eventId: EventId): Promise<void> {
    const event = await this.inbox.findUnclassified(eventId);
    if (event === null) {
      return;
    }
    const roster = await this.agents.listActive(event.scope.orgId);
    const names = roster.map((agent) => ({ slug: agent.slug, displayName: agent.displayName }));
    const text = messageTextOf(event);
    const byRules = classifyByRules(text, names);
    const byModel = byRules === null ? await this.classifier.classify(text, names) : null;
    const decision = decideControl(byRules, byModel);
    const effect = planControl(decision, event.scope.agentId, (slug) => roster.find((agent) => agent.slug === slug)?.id ?? null);
    await this.apply(event, decision.intent, effect);
  }

  private async apply(event: InboxEvent, intent: ControlIntent, effect: ControlEffect): Promise<void> {
    if (effect.kind === 'run') {
      if (await this.inbox.classify(this.db, event.id, effect.intent, false)) {
        await this.trigger.triggerRun(inboxKeyOf(event.scope), RUN_PRIORITY.person);
        if (effect.intent === 'continue') {
          await this.releaseHome(event);
        }
      }
      return;
    }
    const resumed = await this.db.transaction(async (tx) => {
      if (!(await this.inbox.classify(tx, event.id, intent, true))) {
        return false;
      }
      const changed = await this.applyEffect(tx, event, effect);
      const agentName = await this.agentName(effect.kind === 'agent' ? effect.agentId : event.scope.agentId);
      const notice = controlNotice(effect, changed, agentName);
      const target = replyTargetOfMessage(event);
      if (notice !== null && target !== null) {
        await this.outbox.insertDrafts(
          tx,
          event.scope,
          runIdOf(randomUUID()),
          [{ channel: target.channel, kind: 'message', body: { address: target.address, text: notice } }],
          { name: agentName, avatarUrl: null },
          false,
          false,
        );
      }
      this.logger.log(`control ${intent} applied agent=${event.scope.agentId} changed=${String(changed)}`);
      return changed && effect.kind !== 'stop' && !this.pauses(effect);
    });
    await this.trigger.triggerDispatch();
    if (resumed) {
      for (const key of await this.inbox.keysWithPendingOlderThan(new Date())) {
        await this.trigger.triggerRun(key, RUN_PRIORITY.recovery);
      }
    }
  }

  private async releaseHome(event: InboxEvent): Promise<void> {
    const agent = agentBehind(await this.agents.resolve(event.scope.agentId));
    if (agent === null) {
      return;
    }
    const home = agent.identity.homeConversationId;
    if (home === event.scope.conversationId || !(await this.sessions.isPaused(event.scope.agentId, home))) {
      return;
    }
    const released = await this.inbox.insertClassified(
      this.db,
      {
        scope: { ...event.scope, conversationId: home },
        source: CONTROL_SOURCE,
        sourceId: `continue:${event.id}`,
        kind: event.kind,
        schemaVersion: event.schemaVersion,
        payload: event.payload,
      },
      eventIdOf(randomUUID()),
      'continue',
    );
    if (released) {
      this.logger.log(`control continue released the home conversation agent=${event.scope.agentId}`);
      await this.trigger.triggerRun({ agentId: event.scope.agentId, conversationId: home }, RUN_PRIORITY.person);
    }
  }

  private pauses(effect: ControlEffect): boolean {
    return (effect.kind === 'org' || effect.kind === 'agent') && effect.flag === 'paused' && effect.value;
  }

  private async applyEffect(tx: Transaction, event: InboxEvent, effect: ControlEffect): Promise<boolean> {
    switch (effect.kind) {
      case 'stop': {
        const conversationId = effect.anyConversation ? null : event.scope.conversationId;
        const running = await this.inbox.isRunning(effect.agentId, conversationId);
        await this.stops.insert(
          tx,
          randomUUID(),
          { orgId: event.scope.orgId, conversationId, agentId: effect.agentId, eventId: event.id },
          !running,
        );
        return running;
      }
      case 'org':
        return this.controls.setOrgFlag(tx, event.scope.orgId, effect.flag, effect.value, event.scope.personId);
      case 'agent':
        return this.controls.setAgentFlag(tx, effect.agentId, effect.flag, effect.value);
      case 'unknownAgent':
      case 'run':
        return false;
      default:
        return assertNever(effect);
    }
  }

  private async agentName(agentId: AgentId): Promise<string> {
    const agent = agentBehind(await this.agents.resolve(agentId));
    return agent === null ? 'o agente' : agent.identity.displayName;
  }
}
