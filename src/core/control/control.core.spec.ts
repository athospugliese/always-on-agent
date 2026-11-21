import { describe, expect, it } from 'vitest';
import { classifyByRules, decideControl, needsControlClassification } from './control.core';
import { agentIdOf, conversationIdOf, orgIdOf, personIdOf } from '../shared/ids';

const agents = [
  { slug: 'ferro', displayName: 'Ferrobô' },
  { slug: 'arquivista', displayName: 'Arquivista' },
];

const intentOf = (text: string) => classifyByRules(text, agents);

describe('classifyByRules', () => {
  it('recognizes the plain commands', () => {
    expect(intentOf('pare')).toMatchObject({ intent: 'stop', target: null, confidence: 1 });
    expect(intentOf('Pare agora!')).toMatchObject({ intent: 'stop' });
    expect(intentOf('continue')).toMatchObject({ intent: 'continue' });
    expect(intentOf('pausar tudo')).toMatchObject({ intent: 'pause_all' });
    expect(intentOf('retomar tudo')).toMatchObject({ intent: 'resume_all' });
    expect(intentOf('modo leitura')).toMatchObject({ intent: 'read_only_on', target: null });
    expect(intentOf('modo só leitura')).toMatchObject({ intent: 'read_only_on' });
    expect(intentOf('modo escrita')).toMatchObject({ intent: 'read_only_off' });
  });

  it('targets an agent named before or after the command', () => {
    expect(intentOf('ferro pare')).toMatchObject({ intent: 'stop', target: 'ferro' });
    expect(intentOf('Ferrobô, pausar')).toMatchObject({ intent: 'pause_agent', target: 'ferro' });
    expect(intentOf('pausar arquivista')).toMatchObject({ intent: 'pause_agent', target: 'arquivista' });
    expect(intentOf('arquivista retomar')).toMatchObject({ intent: 'resume_agent', target: 'arquivista' });
    expect(intentOf('arquivista modo leitura')).toMatchObject({ intent: 'read_only_on', target: 'arquivista' });
  });

  it('leaves sentences for the model or for the run', () => {
    expect(intentOf('pare de falar de crypto')).toBeNull();
    expect(intentOf('não continue')).toBeNull();
    expect(intentOf('pausar')).toBeNull();
    expect(intentOf('')).toBeNull();
  });
});

describe('decideControl', () => {
  it('trusts the rules first', () => {
    expect(decideControl({ intent: 'stop', target: null, confidence: 1 }, null)).toEqual({ intent: 'stop', target: null });
  });

  it('applies the model only with confidence of at least 0.8', () => {
    expect(decideControl(null, { intent: 'pause_all', target: null, confidence: 0.8 })).toEqual({ intent: 'pause_all', target: null });
    expect(decideControl(null, { intent: 'pause_all', target: null, confidence: 0.79 })).toEqual({ intent: 'none', target: null });
    expect(decideControl(null, null)).toEqual({ intent: 'none', target: null });
  });

  it('never lets the model loosen a control', () => {
    for (const intent of ['resume_all', 'resume_agent', 'read_only_off'] as const) {
      expect(decideControl(null, { intent, target: null, confidence: 1 })).toEqual({ intent: 'none', target: null });
    }
    expect(decideControl({ intent: 'resume_all', target: null, confidence: 1 }, null)).toEqual({ intent: 'resume_all', target: null });
  });
});

describe('needsControlClassification', () => {
  const scope = { orgId: orgIdOf('o'), agentId: agentIdOf('a'), conversationId: conversationIdOf('c') };

  it('only classifies messages from a person', () => {
    expect(needsControlClassification({ kind: 'message.received', scope: { ...scope, personId: personIdOf('p') } })).toBe(true);
    expect(needsControlClassification({ kind: 'message.received', scope: { ...scope, personId: null } })).toBe(false);
    expect(needsControlClassification({ kind: 'timer.due', scope: { ...scope, personId: personIdOf('p') } })).toBe(false);
  });
});
