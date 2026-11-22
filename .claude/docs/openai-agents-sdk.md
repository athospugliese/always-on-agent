# OpenAI Agents SDK (TypeScript) — referência do projeto

Fonte: https://openai.github.io/openai-agents-js/ (consultado em 2026-11-15).
Pacote: `@openai/agents` (+ `zod` para os schemas das tools).
**Antes de usar uma API daqui, confira na versão instalada no `package.json`. O SDK muda rápido.**

## Como o projeto usa o SDK

| Conceito do artigo | Peça do SDK |
|---|---|
| Run | uma chamada `run(agent, input, { context, maxTurns })` |
| Sessão | `Session` próprio, gravado no Postgres (`PostgresSession`); nunca `conversationId`/`previousResponseId` |
| Deferred tool call | `needsApproval` → `result.interruptions` → `result.state.toString()` salvo na sessão |
| Retomada | `RunState.fromString(agent, saved)` → `state.approve/reject` → `run(agent, state)` |
| Permissões | `needsApproval` + guardrails; credenciais só dentro do `execute`, nunca no prompt |

## run()

```ts
import { Agent, run } from '@openai/agents';

const result = await run(agent, input, {
  context: { userId },   // repassado a tools, guardrails e handoffs (não vai para o modelo)
  maxTurns: 10,          // default 10; ao estourar lança MaxTurnsExceededError
  session,               // nossa PostgresSession
  signal,                // AbortSignal (shutdown do worker)
});
result.finalOutput;      // texto final
result.history;          // histórico anterior + itens novos
result.interruptions;    // aprovações pendentes (vazio se não houver)
result.state;            // RunState serializável
```

O `input` aceita três formas: `string`, `AgentInputItem[]` ou `RunState` (para retomar).

Estratégias de estado: `result.history`, `session`, `conversationId` e `previousResponseId`.
- `conversationId` e `previousResponseId` guardam o estado na OpenAI. **Proibido no projeto.**
- **Não misturar** histórico mantido no cliente com estado no servidor (duplica contexto).

## Tools

Nenhuma tool chama `tool()` do SDK direto. Toda tool nasce de `defineTool` (`src/core/tools`), que monta a tool do SDK e cuida do que se repetia em cada uma. Desenho completo: `.claude/docs/tools.md`. Passo a passo: skill `vertical-slice`.

```ts
import { z } from 'zod';
import { err, ok } from '../../core/shared';
import { defineTool } from '../../core/tools';

export const webhookPostTool = defineTool({
  name: 'webhook_post',
  description: 'Posta uma mensagem num webhook do Discord.',
  instructions: 'Monte a mensagem completa antes de chamar; o usuário aprova exatamente o texto proposto.',
  parameters: z.object({ webhook: z.string(), content: z.string() }),
  toolClass: 'external',
  approval: 'always',
  describeApproval: ({ webhook, content }) => `Postar no webhook **${webhook}**:\n${content}`,
  destinationOf: ({ webhook }) => `webhook:${webhook}`,
  execute: ({ webhook, content }, { run }) => {
    const planned = planWebhookPost(webhook, content, allowed);
    if (!planned.ok) {
      return err(describeWebhookError(planned.error));
    }
    run.queue(planned.value);
    return ok(`Mensagem na fila para o webhook ${webhook}.`);
  },
});
```

O que a factory faz no `execute` do SDK:
- resolve o contexto da run (`runContext.context.runtime`); a tool recebe `{ run, config }` pronto;
- valida o trecho de `tool_config` do agente com o schema `config` da tool;
- converte `err(mensagem)` em `Erro: mensagem` (`toolFailure`), que conta para a trava de erros seguidos;
- corta a saída acima de 40 KB e registra o corte no recibo da run.

O `needsApproval` do SDK sai de `approval`: `never` e `always` viram booleano, e uma função pura da entrada vira o callback.
O contexto que vai ao `run()` tem uma forma só: `{ agentId, conversationId, runId, runtime }` (`toRunContext`). O `runtime` não é serializado no RunState; a retomada entra com um contexto novo (`contextStrategy: 'replace'`).

## Human-in-the-loop (deferred tool call)

```ts
const deleteThing = tool({
  name: 'delete_thing',
  parameters: z.object({ id: z.string() }),
  needsApproval: true, // ou async (ctx, args) => boolean
  execute: async ({ id }) => { /* ... */ },
});
```

Esse é o formato cru do SDK. No projeto, declare `approval: 'always'` (ou uma função pura da entrada) e `describeApproval` em `defineTool`.

- Argumentos que não passam no schema nunca executam a tool: o modelo recebe o erro de entrada inválida. Se o SDK pede aprovação antes disso depende da política (booleana ou callback) e da versão; confira `runner/toolExecution` na versão instalada antes de depender do detalhe. Na factory, uma política em função trata entrada inválida como "pede aprovação".
- A run **pausa no fim do turno**, e as pendências aparecem em `result.interruptions` (inclui `agent.asTool()` aninhado).

Fluxo no worker:
```ts
if (result.interruptions?.length) {
  await sessions.savePending(userId, result.state.toString(), result.interruptions);
  await outbox.enqueueApprovalRequest(userId, result.interruptions);
  return; // encerra a run; o worker fica livre
}
```

Retomada, quando chega o evento `approval.decided`:
```ts
import { RunState } from '@openai/agents';

const state = await RunState.fromString(agent, saved); // MESMO agent raiz
for (const item of state.getInterruptions()) {        // confira o nome na versão instalada
  decision.approved
    ? state.approve(item)
    : state.reject(item, { message: decision.reason });
}
const result = await run(agent, state, { context });
```

- Opções: `{ alwaysApprove: true }` e `{ alwaysReject: true }` valem até o fim da run.
- Pendências não resolvidas pausam a run de novo.

**Segurança (pela própria doc):** `RunState.fromString` não autentica o snapshot.
- Desserializar só a partir do nosso Postgres.
- Autenticar quem aprova.
- Validar a decisão contra as pendências gravadas.
- **Consumir a pendência de forma atômica** (`UPDATE ... WHERE status='pending' RETURNING`), para que não seja retomada duas vezes.
- Nunca usar `toString({ includeTracingApiKey: true })`.

## Session customizada (Postgres)

Interface com 5 métodos assíncronos:

```ts
import type { AgentInputItem, Session } from '@openai/agents-core';

export class PostgresSession implements Session {
  constructor(private id: string, private repo: SessionRepo) {}
  async getSessionId() { return this.id; }
  async getItems(limit?: number): Promise<AgentInputItem[]> { /* SELECT ... ORDER BY seq; slice(-limit) */ }
  async addItems(items: AgentInputItem[]) { /* INSERT em lote */ }
  async popItem() { /* DELETE último RETURNING */ }
  async clearSession() { /* DELETE WHERE session_id */ }
}
```

- `getItems` é chamado a cada turno: precisa de índice em `(session_id, seq)`.
- Na 0.22 (conferido em 2026-11-21), uma run sem stream só chama `addItems` no fim (no `finally`, inclusive quando a run falha). Para gravar por turno, o projeto usa o `callModelInputFilter`, que roda antes de cada chamada ao modelo com a entrada inteira (fatia 8).
- Para retries idempotentes, ver `SessionHistoryTransactionAwareSession` (grava o operation ID junto com a mudança no histórico).
- `RunContextAwareSession` recebe o contexto da run (roteamento por tenant).
- Para compactação, existe `OpenAIResponsesCompactionSession`, mas ela depende do servidor da OpenAI. Avaliar antes de usar; preferir resumo próprio gravado na memória.

## Erros (todos estendem `AgentsError`, que tem `.state`)

| Erro | Ação no worker |
|---|---|
| `MaxTurnsExceededError` | salvar `.state`, marcar evento `failed`, avisar no log |
| `ModelBehaviorError` | retry 1x, depois `failed` |
| `ModelTimeoutError` | retry com backoff (job do BullMQ) |
| `ModelRefusalError` | `done` sem resposta + log |
| `*GuardrailTripwireTriggered` | `done` + registrar bloqueio |
| `ToolCallError` / `ToolTimeoutError` | depende da tool; default retornar erro ao modelo |
| `UserError` | bug de configuração: falhar alto |

- `errorHandlers: { maxTurns, modelRefusal, invalidFinalOutput, default }` transformam erros em `finalOutput`.
- `toolNotFoundBehavior: 'return_error_to_model'` evita derrubar a run.

## Prompt caching

O cache da OpenAI é automático para prefixos de 1024 tokens ou mais. Ordem no prompt:
1. instruções estáveis;
2. tools;
3. instruções do usuário;
4. índice da memória;
5. eventos da run.

Mantenha as `instructions` do Agent determinísticas, sem timestamp no topo.
