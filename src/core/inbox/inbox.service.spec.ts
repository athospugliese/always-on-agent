import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AgentRepository } from '../agents/agent.repository';
import { scopeForAgent, type AgentIdentity } from '../agents/agents.core';
import { ApprovalRepository } from '../approval/approval.repository';
import { OrgRepository, type Person } from '../org/org.repository';
import { agentIdOf, approvalIdOf, conversationIdOf, orgIdOf, personIdOf } from '../shared/ids';
import { TriggerService } from '../trigger/trigger.service';
import { InboxRepository } from './inbox.repository';
import { InboxService } from './inbox.service';
import { MESSAGE_RECEIVED, type EventScope, type IncomingMessage, type NewEvent } from './inbox.types';

const orgId = orgIdOf('org-1');
const conversationId = conversationIdOf('conv-1');
const fallbackPersonId = personIdOf('derived-person');

const agent = (slug: string): AgentIdentity => ({
  id: agentIdOf(`id-${slug}`),
  orgId,
  slug,
  displayName: slug,
  avatarUrl: null,
  homeConversationId: conversationIdOf(`home-${slug}`),
  status: 'active',
});

const ferro = agent('ferro');
const arquivista = agent('arquivista');

const linked: Person = { id: personIdOf('linked-person'), orgId, displayName: 'Dono' };

const incoming = (text: string): IncomingMessage => ({
  provider: 'discord',
  externalAuthorId: 'author-1',
  fallbackPersonId,
  text,
  defaultAgentSlug: 'ferro',
  toEvent: (target, personId) => ({
    scope: scopeForAgent(target, conversationId, personId),
    source: 'discord',
    sourceId: 'm1',
    kind: MESSAGE_RECEIVED,
    schemaVersion: 2,
    payload: { text },
  }),
});

type World = Readonly<{
  hasOrg: boolean;
  agents: ReadonlyArray<AgentIdentity>;
  person: Person | null;
  approvalScope: EventScope | null;
  inserts: boolean;
}>;

const seeded: World = { hasOrg: true, agents: [ferro, arquivista], person: linked, approvalScope: null, inserts: true };

const build = async (world: World) => {
  const inserted: NewEvent[] = [];
  const triggers: string[] = [];
  const identityLookups: string[] = [];
  const moduleRef = await Test.createTestingModule({
    providers: [
      InboxService,
      {
        provide: InboxRepository,
        useValue: {
          insert: (event: NewEvent): Promise<boolean> => {
            inserted.push(event);
            return Promise.resolve(world.inserts);
          },
        },
      },
      {
        provide: TriggerService,
        useValue: {
          triggerRun: (): Promise<void> => {
            triggers.push('run');
            return Promise.resolve();
          },
          triggerControl: (): Promise<void> => {
            triggers.push('control');
            return Promise.resolve();
          },
        },
      },
      {
        provide: OrgRepository,
        useValue: {
          defaultOrg: () => Promise.resolve(world.hasOrg ? { id: orgId, name: 'Org' } : null),
          personByIdentity: (_orgId: string, provider: string, externalId: string) => {
            identityLookups.push(`${provider}:${externalId}`);
            return Promise.resolve(world.person);
          },
        },
      },
      { provide: AgentRepository, useValue: { listActive: () => Promise.resolve(world.agents) } },
      { provide: ApprovalRepository, useValue: { scopeOf: () => Promise.resolve(world.approvalScope) } },
    ],
  }).compile();
  moduleRef.useLogger(false);
  return { service: moduleRef.get(InboxService), inserted, triggers, identityLookups };
};

describe('InboxService.ingestMessage', () => {
  it('routes to the default agent and uses the linked person', async () => {
    const { service, inserted, triggers, identityLookups } = await build(seeded);
    expect(await service.ingestMessage(incoming('bom dia'))).toEqual({
      kind: 'enqueued',
      agent: ferro,
      reason: 'channelDefault',
      personLinked: true,
    });
    expect(inserted.map((event) => event.scope)).toEqual([scopeForAgent(ferro, conversationId, linked.id)]);
    expect(identityLookups).toEqual(['discord:author-1']);
    expect(triggers).toEqual(['control']);
  });

  it('routes to the agent named in the text', async () => {
    const { service, inserted } = await build(seeded);
    expect(await service.ingestMessage(incoming('arquivista, anota isso'))).toMatchObject({
      kind: 'enqueued',
      agent: arquivista,
      reason: 'mentioned',
    });
    expect(inserted[0]?.scope.agentId).toBe(arquivista.id);
  });

  it('falls back to the person the source derived when the identity is not linked', async () => {
    const { service, inserted } = await build({ ...seeded, person: null });
    expect(await service.ingestMessage(incoming('bom dia'))).toMatchObject({ kind: 'enqueued', personLinked: false });
    expect(inserted[0]?.scope.personId).toBe(fallbackPersonId);
  });

  it('reports a duplicate without triggering anything', async () => {
    const { service, triggers } = await build({ ...seeded, inserts: false });
    expect(await service.ingestMessage(incoming('bom dia'))).toMatchObject({ kind: 'duplicate', agent: ferro });
    expect(triggers).toEqual([]);
  });

  it('stops before looking up the person when no agent takes the message', async () => {
    const { service, inserted, identityLookups } = await build({ ...seeded, agents: [arquivista] });
    expect(await service.ingestMessage(incoming('bom dia'))).toEqual({ kind: 'noAgent' });
    expect(identityLookups).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it('stops when no org is seeded', async () => {
    const { service, inserted } = await build({ ...seeded, hasOrg: false });
    expect(await service.ingestMessage(incoming('bom dia'))).toEqual({ kind: 'noOrg' });
    expect(inserted).toEqual([]);
  });
});

describe('InboxService.recordApprovalDecision', () => {
  const approvalScope = scopeForAgent(ferro, conversationId, linked.id);
  const decision = {
    approvalId: approvalIdOf('ap-1'),
    toEvent: (scope: EventScope): NewEvent => ({
      scope,
      source: 'discord',
      sourceId: 'interaction:i1',
      kind: 'approval.decided',
      schemaVersion: 2,
      payload: { approvalId: 'ap-1', verdict: 'approved' },
    }),
  };

  it('records the decision on the scope of the approval and triggers the run', async () => {
    const { service, inserted, triggers } = await build({ ...seeded, approvalScope });
    expect(await service.recordApprovalDecision(decision)).toEqual({ kind: 'recorded' });
    expect(inserted.map((event) => event.scope)).toEqual([approvalScope]);
    expect(triggers).toEqual(['run']);
  });

  it('reports a repeated click as a duplicate', async () => {
    const { service } = await build({ ...seeded, approvalScope, inserts: false });
    expect(await service.recordApprovalDecision(decision)).toEqual({ kind: 'duplicate' });
  });

  it('refuses a decision for an approval that does not exist', async () => {
    const { service, inserted } = await build(seeded);
    expect(await service.recordApprovalDecision(decision)).toEqual({ kind: 'unknownApproval' });
    expect(inserted).toEqual([]);
  });
});
