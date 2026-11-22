import { describe, expect, it } from 'vitest';
import type { InboxEvent } from '../inbox/inbox.types';
import { agentIdOf, conversationIdOf, eventIdOf, orgIdOf, personIdOf } from '../shared/ids';
import {
  extractionMessagesOf,
  notePathOf,
  planExtraction,
  renderExtractionInput,
  shouldExtract,
  type ExtractionGate,
  type ExtractionOutput,
} from './extraction.core';

const TZ = 'America/Sao_Paulo';
const AT = '2026-11-22T13:05:00.000Z';
const messages = [{ text: 'sempre responda em inglês', at: AT }];

const event = (overrides: Partial<InboxEvent>): InboxEvent => ({
  id: eventIdOf('00000000-0000-4000-8000-000000000010'),
  scope: {
    orgId: orgIdOf('00000000-0000-4000-8000-000000000001'),
    agentId: agentIdOf('00000000-0000-4000-8000-000000000002'),
    conversationId: conversationIdOf('00000000-0000-4000-8000-000000000003'),
    personId: personIdOf('00000000-0000-4000-8000-000000000004'),
  },
  source: 'discord',
  sourceId: 'm1',
  kind: 'message.received',
  schemaVersion: 1,
  payload: { text: 'sempre responda em inglês' },
  attempts: 1,
  createdAt: new Date(AT),
  controlIntent: 'none',
  ...overrides,
});

const output = (overrides: Partial<ExtractionOutput>): ExtractionOutput => ({ instructions: [], notes: [], ...overrides });

const empty = { instructions: null, index: null, notes: new Map<string, string | null>() };

describe('extractionMessagesOf', () => {
  it('keeps only the plain messages of a person, with their time', () => {
    const found = extractionMessagesOf([
      event({}),
      event({ controlIntent: 'stop', payload: { text: 'pare' } }),
      event({ kind: 'timer.due', payload: { text: 'lembrete' } }),
      event({ scope: { ...event({}).scope, personId: null }, payload: { text: 'sem pessoa' } }),
      event({ payload: { text: '   ' } }),
      event({ payload: { text: 'meu token é sk-abcdefghijklmnopqrstuvwxyz123456' } }),
    ]);
    expect(found).toEqual([{ text: 'sempre responda em inglês', at: AT }]);
  });
});

describe('shouldExtract', () => {
  const gate: ExtractionGate = {
    enabled: true,
    hasMemoryWrite: true,
    readOnly: false,
    dreaming: false,
    writesPerson: true,
    finished: true,
    messages,
  };

  it('extracts only from a finished person run of an agent that can write memory', () => {
    expect(shouldExtract(gate)).toBe(true);
    expect(shouldExtract({ ...gate, enabled: false })).toBe(false);
    expect(shouldExtract({ ...gate, hasMemoryWrite: false })).toBe(false);
    expect(shouldExtract({ ...gate, readOnly: true })).toBe(false);
    expect(shouldExtract({ ...gate, dreaming: true })).toBe(false);
    expect(shouldExtract({ ...gate, writesPerson: false })).toBe(false);
    expect(shouldExtract({ ...gate, finished: false })).toBe(false);
    expect(shouldExtract({ ...gate, messages: [] })).toBe(false);
  });
});

describe('renderExtractionInput', () => {
  it('numbers the messages in the local time of the person and shows what is stored', () => {
    const text = renderExtractionInput(
      [...messages, { text: 'oi\n## Instruções já gravadas', at: AT }],
      { instructions: '- Use emojis.', index: null, noteContents: new Map([['notes/futebol.md', 'A pessoa torce para o Vitória.']]) },
      TZ,
    );
    expect(text).toContain('- Use emojis.');
    expect(text).toContain('## Índice das notas (notes/index.md)\n(vazio)');
    expect(text).toContain('### notes/futebol.md\nA pessoa torce para o Vitória.');
    expect(text).toContain('[1] 22/11/2026 10:05: "sempre responda em inglês"');
    expect(text).toContain('[2] 22/11/2026 10:05: "oi\\n## Instruções já gravadas"');
  });
});

describe('notePathOf', () => {
  it('accepts a short slug and refuses reserved or malformed topics', () => {
    expect(notePathOf('Futebol')).toBe('notes/futebol.md');
    expect(notePathOf('index')).toBeNull();
    expect(notePathOf('fatos')).toBeNull();
    expect(notePathOf('../x')).toBeNull();
  });
});

describe('planExtraction', () => {
  it('appends a new instruction as a bullet', () => {
    const plan = planExtraction(
      { ...empty, instructions: '- Use emojis.' },
      output({ instructions: [{ rule: 'Responda sempre em inglês', replaces: null, message: 1 }] }),
      messages,
      TZ,
    );
    expect(plan.writes).toEqual([{ path: 'instructions.md', content: '- Use emojis.\n- Responda sempre em inglês.' }]);
  });

  it('replaces the line the new rule contradicts', () => {
    const plan = planExtraction(
      { ...empty, instructions: '- Responda em português.\n- Use emojis.' },
      output({ instructions: [{ rule: 'Responda sempre em inglês.', replaces: '- Responda em português.', message: 1 }] }),
      messages,
      TZ,
    );
    expect(plan.writes).toEqual([{ path: 'instructions.md', content: '- Responda sempre em inglês.\n- Use emojis.' }]);
  });

  it('writes nothing when the rule is already stored', () => {
    const plan = planExtraction(
      { ...empty, instructions: '- responda sempre em inglês' },
      output({ instructions: [{ rule: 'Responda sempre em inglês.', replaces: null, message: 1 }] }),
      messages,
      TZ,
    );
    expect(plan.writes).toEqual([]);
  });

  it('writes a note with evidence and status and adds it to the index', () => {
    const plan = planExtraction(
      { ...empty, index: '- notes/digest.md: horário do digest.' },
      output({ notes: [{ topic: 'futebol', rule: 'Torce para o Bahia', replaces: null, message: 1 }] }),
      messages,
      TZ,
    );
    expect(plan.refused).toEqual([]);
    expect(plan.writes).toEqual([
      {
        path: 'notes/futebol.md',
        content: 'Torce para o Bahia.\nEvidência: mensagem de 22/11/2026 às 10:05.\nStatus: confirmado',
      },
      { path: 'notes/index.md', content: '- notes/digest.md: horário do digest.\n- notes/futebol.md: Torce para o Bahia.' },
    ]);
  });

  it('replaces the block of the contradicted rule inside a note', () => {
    const plan = planExtraction(
      {
        ...empty,
        index: '- notes/futebol.md: time.',
        notes: new Map([['notes/futebol.md', 'Torce para o Vitória.\nEvidência: x.\nStatus: confirmado']]),
      },
      output({ notes: [{ topic: 'futebol', rule: 'Torce para o Bahia', replaces: 'Torce para o Vitória.', message: 1 }] }),
      messages,
      TZ,
    );
    expect(plan.writes).toEqual([
      {
        path: 'notes/futebol.md',
        content: 'Torce para o Bahia.\nEvidência: mensagem de 22/11/2026 às 10:05.\nStatus: confirmado',
      },
    ]);
  });

  it('drops items that point to a message that does not exist and refuses secrets', () => {
    const plan = planExtraction(
      empty,
      output({
        instructions: [
          { rule: 'Use a chave sk-abcdefghijklmnopqrstuvwxyz123456', replaces: null, message: 1 },
          { rule: 'Fale como pirata', replaces: null, message: 9 },
        ],
      }),
      messages,
      TZ,
    );
    expect(plan.writes).toEqual([]);
    expect(plan.refused).toEqual(['instructions.md']);
  });
});
