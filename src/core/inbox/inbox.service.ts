import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AgentRepository } from '../agents/agent.repository';
import { routeToAgent } from '../agents/agents.core';
import { ApprovalRepository } from '../approval/approval.repository';
import { OrgRepository } from '../org/org.repository';
import { TriggerService } from '../trigger/trigger.service';
import { needsControlClassification } from '../control/control.core';
import { eventOfIncoming, inboxKeyOf, runPriorityOf } from './inbox.core';
import { InboxRepository } from './inbox.repository';
import type {
  DecisionOutcome,
  EnqueueOutcome,
  IncomingDecision,
  IncomingMessage,
  IngestOutcome,
  NewEvent,
} from './inbox.types';
import { eventIdOf } from '../shared/ids';

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly repository: InboxRepository,
    private readonly trigger: TriggerService,
    private readonly orgs: OrgRepository,
    private readonly agents: AgentRepository,
    private readonly approvals: ApprovalRepository,
  ) {}

  async ingestMessage(message: IncomingMessage): Promise<IngestOutcome> {
    const org = await this.orgs.defaultOrg();
    if (org === null) {
      return { kind: 'noOrg' };
    }
    const decision = routeToAgent(message.text, await this.agents.listActive(org.id), message.defaultAgentSlug);
    if (decision.kind === 'ignore') {
      return { kind: 'noAgent' };
    }
    const person = await this.orgs.personByIdentity(org.id, message.provider, message.externalAuthorId);
    const outcome = await this.enqueue(eventOfIncoming(message, decision.agent, person?.id ?? null));
    return { kind: outcome, agent: decision.agent, reason: decision.reason, personLinked: person !== null };
  }

  async recordApprovalDecision(decision: IncomingDecision): Promise<DecisionOutcome> {
    const scope = await this.approvals.scopeOf(decision.approvalId);
    if (scope === null) {
      return { kind: 'unknownApproval' };
    }
    const outcome = await this.enqueue(decision.toEvent(scope));
    return { kind: outcome === 'enqueued' ? 'recorded' : 'duplicate' };
  }

  async enqueue(event: NewEvent): Promise<EnqueueOutcome> {
    const id = eventIdOf(randomUUID());
    const inserted = await this.repository.insert(event, id);
    const key = inboxKeyOf(event.scope);
    if (!inserted) {
      this.logger.log(`event duplicate agent=${key.agentId} source=${event.source} sourceId=${event.sourceId}`);
      return 'duplicate';
    }
    this.logger.log(
      `event enqueued agent=${key.agentId} conversation=${key.conversationId} source=${event.source} kind=${event.kind}`,
    );
    if (needsControlClassification(event)) {
      await this.trigger.triggerControl(id);
    } else {
      await this.trigger.triggerRun(key, runPriorityOf(event));
    }
    return 'enqueued';
  }
}
