import { describe, expect, it } from 'vitest';
import { parseRoutineDefinition, planRoutineImport, resolveTarget, type RoutineDefinition } from './routine-definition.core';
import { agentIdOf, conversationIdOf, orgIdOf, personIdOf, routineIdOf } from '../shared/ids';

const file = `---
slug: bom-dia
agent: ferro
schedule: FREQ=DAILY;BYHOUR=8;BYMINUTE=0;BYSECOND=0
timezone: America/Sao_Paulo
reply_to: discord:chan-1
budget_usd: 0.1
memory:
  person: read_only
required_files:
  - person:profile.md
allowed_tools: [send]
allowed_destinations: [discord:chan-1]
---

Diga bom dia e lembre dos compromissos de hoje.
`;

const parsed = (): RoutineDefinition => {
  const result = parseRoutineDefinition(file);
  if (!result.ok) {
    throw new Error('fixture should parse');
  }
  return result.value;
};

const context = {
  routineId: routineIdOf('r1'),
  orgId: orgIdOf('o1'),
  agentId: agentIdOf('a1'),
  conversationId: conversationIdOf('home'),
  ownerPersonId: personIdOf('p1'),
  agentToolNames: ['send', 'memory_write'],
  defaultTarget: { channel: 'discord', address: 'owner-dm' },
  timezone: 'UTC',
  now: new Date('2026-11-21T12:00:00Z'),
};

describe('parseRoutineDefinition', () => {
  it('reads the frontmatter, applies defaults and keeps the body as the initial message', () => {
    expect(parsed()).toMatchObject({
      slug: 'bom-dia',
      agentSlug: 'ferro',
      timezone: 'America/Sao_Paulo',
      budgetUsd: 0.1,
      memoryAccess: { org: 'read_only', agent: 'read_write', person: 'read_only' },
      requiredFiles: [{ scope: 'person', path: 'profile.md' }],
      status: 'active',
      initialMessage: 'Diga bom dia e lembre dos compromissos de hoje.',
    });
  });

  it('rejects an empty message and unknown fields values', () => {
    expect(parseRoutineDefinition('---\nslug: x\nagent: ferro\nschedule: FREQ=DAILY\n---\n')).toEqual({
      ok: false,
      error: { kind: 'emptyMessage' },
    });
    const invalid = parseRoutineDefinition('---\nslug: X Y\nagent: ferro\nschedule: a\n---\noi');
    expect(invalid.ok).toBe(false);
  });
});

describe('planRoutineImport', () => {
  it('builds the routine and its first occurrence in the routine timezone', () => {
    const planned = planRoutineImport(parsed(), context);
    expect(planned.ok && planned.value.firstDueAt?.toISOString()).toBe('2026-11-22T11:00:00.000Z');
    expect(planned.ok && planned.value.routine.replyTo).toEqual({ channel: 'discord', address: 'chan-1' });
  });

  it('refuses tools the agent does not have', () => {
    const planned = planRoutineImport({ ...parsed(), allowedTools: ['webhook_post'] }, context);
    expect(planned).toEqual({ ok: false, error: { kind: 'toolsNotInAgent', toolNames: ['webhook_post'] } });
  });

  it('refuses an invalid schedule', () => {
    const planned = planRoutineImport({ ...parsed(), rrule: 'FREQ=DAILY' }, context);
    expect(planned.ok).toBe(false);
  });

  it('needs DEFAULT_REPLY_TARGET to resolve the default target', () => {
    expect(resolveTarget('default', null)).toEqual({ ok: false, error: { kind: 'noDefaultTarget' } });
    expect(resolveTarget('default', context.defaultTarget)).toEqual({ ok: true, value: context.defaultTarget });
  });
});
