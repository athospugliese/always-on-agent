---
name: vertical-slice
description: Vertical Slice Architecture em NestJS/TypeScript para este projeto. Usar ao criar, alterar ou revisar uma feature (src/features/*), ao criar ou alterar uma tool, ao decidir onde colocar código, ou quando pedirem "nova slice", "nova feature", "nova tool", "scaffold de feature".
---

# Vertical Slice (NestJS + TypeScript)

Adaptado de codewithmukesh/dotnet-claude-kit (`skills/vertical-slice`) para NestJS e para a arquitetura do agente always-on.
Detalhe das tools, do registry e dos IDs: `.claude/docs/tools.md`.

## Princípios

- **Organizar por feature, não por camada.** Cada slice reúne o que ela precisa: tools do agente, descrição dos eventos que ela consome, funções puras, schemas zod, senders de canal e testes.
- **Baixo acoplamento entre slices.** Infra compartilhada fica em `src/core/`. Uma slice nunca importa outra.
- **A slice fala com o core pelo `index.ts` de cada módulo.** O ESLint recusa o import de um arquivo interno do core.
- **Comece com poucos arquivos** e divida só quando a complexidade exigir.

## Estrutura

```
src/
  core/                          infra; nunca importa features
    shared/                      Result, assertNever, branded IDs (ids.ts)
    tools/                       defineTool, ToolRegistry, built-ins (send, memory_*)
    inbox/                       InboxService, EventRouter, tipos de evento
    outbox/                      ChannelRegistry, ChannelSender, OutboxDraft
    scheduler/ agents/ approval/ memory/ routines/ worker/ session/ ...
    <módulo>/index.ts            API pública do módulo: o único arquivo que uma slice importa
  features/
    timers/
      timers.module.ts           registra tools e handlers no onModuleInit
      timers.tools.ts            defineTool({...}) e a lista TIMER_TOOLS
      timers.core.ts             funções puras da slice, sem I/O
      timers.core.spec.ts        testes do core, sem mocks
      timers.tools.spec.ts       testes das tools via runTool
  testing/                       runTool, fakeToolRunContext (só specs importam)
```

Arquivos de uma slice, todos opcionais menos o module:

| Arquivo | Conteúdo |
|---|---|
| `<slice>.module.ts` | Module do Nest: injeta registries do core e registra no `onModuleInit` |
| `<slice>.tools.ts` | Tools da slice, cada uma nascida de `defineTool`, e a lista exportada (`<SLICE>_TOOLS`) |
| `<slice>.core.ts` | Funções puras: decisões, parse de payload, descrição de evento |
| `<slice>.types.ts` | Tipos que outro arquivo da slice ou o app usa. Tipo de um arquivo só fica nele |
| `<slice>.errors.ts` | Erros discriminados da slice e as funções `describe…Error`, quando passam de um ou dois |
| `<slice>.sender.ts` / `.gateway.ts` | Shell de canal (`ChannelSender`) ou fonte de eventos |

Não existe `<slice>.prompt.ts`: a instrução mora na própria tool (`instructions`), e o prompt monta só as seções das tools selecionadas para o agente.

## Functional core, imperative shell

- `<slice>.core.ts`, `*.types.ts` e `*.errors.ts` são puros: entram dados (incluindo `now` e IDs) e saem decisões ou valores. Sem imports de Nest, ORM, BullMQ ou SDK, sem `Date.now()`, sem `throw`.
- O shell faz três coisas: carrega dados → chama o core → aplica os efeitos que o core devolveu.
- Erros esperados: `Result<T, E>` de `src/core/shared`. Exceção só para bug.
- Tipos discriminados por `kind`, com `switch` exaustivo e `assertNever`.
- Dados `readonly`; nunca mutar argumentos.

## Tools

Toda tool nasce de `defineTool`. A factory resolve o contexto da run, converte `err` em falha marcada (conta para a trava anti-loop), corta a saída acima de 40 KB e carrega os metadados.

```ts
import { z } from 'zod';
import { describeTimerError, planCancel } from '../../core/scheduler';
import { err, ok } from '../../core/shared';
import { defineTool, type ToolDefinition } from '../../core/tools';

export const timerCancelTool = defineTool({
  name: 'timer_cancel',
  description: 'Cancela um timer ativo pelo id.',
  instructions: 'Use timer_list antes de cancelar.',
  parameters: z.object({ timer_id: z.string() }),
  toolClass: 'stage',
  approval: 'never',
  execute: async ({ timer_id: timerId }, { run }) => {
    const planned = planCancel(timerId, await run.activeTimers());
    if (!planned.ok) {
      return err(describeTimerError(planned.error));
    }
    run.stageTimer(planned.value);
    return ok(`Timer ${timerId} cancelado (vale ao fim da run).`);
  },
});

export const TIMER_TOOLS: ReadonlyArray<ToolDefinition> = [timerCancelTool];
```

Campos da spec:

| Campo | Regra |
|---|---|
| `name`, `description` | O que o modelo vê no schema da tool |
| `instructions` | Seção `## <nome>` do prompt, só quando a tool está selecionada. Texto estável, sem timestamp |
| `parameters` | `z.object`. O tipo da entrada sai dele; nunca escreva um tipo ao lado |
| `toolClass` | `read` (só lê), `stage` (efeito dentro do sistema: memória, timers) ou `external` (sai do sistema: canal, webhook). Tudo que não é `read` some no modo só leitura |
| `approval` | `never`, `always` ou função pura da entrada |
| `describeApproval` | Texto do pedido de aprovação. Obrigatório na prática quando `approval` não é `never`; sem ele o usuário vê o JSON dos argumentos |
| `destinationOf` | `<canal>:<endereço>` para onde a tool manda, quando ela manda. A rotina usa isso para conferir `allowed_destinations` |
| `keptInReadOnly` | Só para a tool de resposta (`send`) |
| `config` + `describeWith` | Schema do trecho de `tool_config` do agente para esta tool, e a descrição que depende dele |
| `execute(input, { run, config })` | Devolve `Result<string, string>`. Chama funções puras e encena efeitos no `run` (`queue`, `stageMemory`, `stageTimer`); nunca faz I/O direto |

Built-ins (`send`, `memory_read`, `memory_search`, `memory_write`, `session_read`) moram em `src/core/tools/builtin/` porque servem primitivos do core. Continuam declarados em `agents/<slug>.md`: a lista de tools do agente é o controle de permissão, nada é injetado sozinho.

## Agentes

Agente é dado, não código. Detalhe em `.claude/docs/agents.md`.

Criar um agente:

1. Escrever `agents/<slug>.md`: frontmatter + o prompt no corpo.
2. `npm run build && npm run seed`. O seed cria o agente com a versão 1; rodar de novo não muda nada.
3. Testar sem Discord: `npm run inject -- --agent=<slug> --text="oi"`, ou por menção ao nome no texto.

```md
---
slug: arquivista
display_name: Arquivista
avatar_url: null
description: "Guarda e recupera as notas do espaço. Chame para anotar algo ou para consultar o que já foi registrado."
model: fast
tools:
  - send
  - memory_read
tool_config: {}
---

Você é o Arquivista...
```

| Campo | Regra |
|---|---|
| `slug` | Obrigatório. `[a-z0-9-]`, único na org. É o nome usado no roteamento e no `--agent` |
| `display_name` | Obrigatório. Nome mostrado no canal |
| `avatar_url` | Opcional |
| `description` | Obrigatório. A **ficha**: uma linha, até 400 caracteres, dizendo o que o agente faz e quando chamá-lo. É o que o roteamento e a delegação leem; não entra no prompt do próprio agente |
| `model` | Obrigatório. `fast` ou `strong` |
| `tools` | Obrigatório, pelo menos uma. Nomes do `ToolRegistry`; nome que não existe falha o seed. Sem `send`, o seed avisa |
| `tool_config` | Opcional. Um trecho por tool, no schema `config` dela |
| corpo | Obrigatório. O prompt base |

- Mudar ficha, prompt, modelo, tools ou `tool_config` cria uma versão nova. Mudar só `display_name` ou `avatar_url` atualiza o agente sem versão.
- Ciclo de vida: `npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>`. `disabled` é desligar para voltar; `archived` é aposentar. Agente nunca é apagado.
- Apagar o `.md` não arquiva: o seed só avisa. Um slug arquivado é recusado pelo seed até ser reativado.
- Ler agentes no código: só pelo `AgentDirectory` (`src/core/agents`). `listActive` devolve as fichas dos agentes ativos.

Proibido: lista de agentes em código ou env, `switch` por slug, registry ou cache de agentes em memória, e usar o repositório de agentes fora de `src/core/agents/`.

## Registro no module

```ts
import { Module, type OnModuleInit } from '@nestjs/common';
import { EventRouter } from '../../core/inbox';
import { TIMER_DUE } from '../../core/scheduler';
import { ToolRegistry } from '../../core/tools';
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
```

- `ToolRegistry`, `EventRouter` e `ChannelRegistry` dão `throw` em registro duplicado.
- Um handler de evento é `{ kind, describe }`: `describe(event)` é função pura que valida o payload com zod e devolve `Result<EventInput, EventDescribeError>` (o texto que entra na run e o `replyTo`).
- Uma fonte de eventos (gateway, webhook) entrega ao `InboxService` (`enqueue`, `ingestMessage`, `recordApprovalDecision`). Nunca usa repositório do core nem chama o agente.

## IDs e tipos

- IDs de entidade são branded (`AgentId`, `ConversationId`, `RunId`, `PersonId`, `OrgId`, `EventId`, `SessionId`, `ApprovalId`, `TimerId`, `RoutineId`, `AgentVersionId`, `OutboxId`), de `src/core/shared`. Nunca `string` crua para um desses.
- A marca entra na fronteira com o construtor: `timerIdOf(run.newId())`, `conversationIdOf(v5(...))`, ou o schema do ID num payload zod (`approvalIdSchema`). O `as <X>Id` só existe em `ids.ts`; o ESLint barra no resto, specs incluídas.
- Tipo de payload sai do schema: `export type X = Readonly<z.infer<typeof xSchema>>`, no mesmo arquivo do schema.
- Tipo de tabela (`$inferSelect`) não sai do repositório. A slice recebe tipos de domínio.

## Comunicação entre slices

- **Preferido:** emitir um evento na inbox. A outra slice reage na próxima run.
- **Aceitável:** um contrato pequeno no core (tipo ou constante exportado pelo `index.ts` do módulo), sem lógica.
- **Proibido:** importar handler, tool, service ou core de outra slice.

## Anti-patterns

- `tool()` do SDK direto, fora de `defineTool`.
- Tipo escrito à mão ao lado de um schema zod.
- `string` crua para ID de entidade; `as <X>Id` fora de `ids.ts`.
- Import de arquivo interno do core (`../../core/inbox/inbox.types`) em vez do `index.ts` (`../../core/inbox`).
- `switch` por nome de tool no core, ou o core conhecendo o nome de uma tool de feature. Metadado de tool vai na definição.
- Devolver string de erro montada à mão no `execute` em vez de `err(...)`.
- Tool que faz I/O ou entrega direto, em vez de encenar o efeito no `run`.
- Criar `Service` + `Repository` genéricos dentro da slice "por padrão".
- Duplicar inbox, sessão, memória ou outbox dentro da slice: quebra o worker único e o dedupe.
- Uma slice chamando o agente ou o LLM direto, fora do worker.
- Timestamps ou dados voláteis em `instructions` (quebra o prompt caching).
- I/O, `Date.now()`, `Math.random()` ou import de Nest/ORM dentro de `.core.ts`, `.types.ts` ou `.errors.ts`.
- Lançar exceção para erro esperado em vez de retornar `Result`.
- Lista de agentes em código ou env, `switch` por slug, ou cache de agentes em memória. Agente é linha no banco, criada pelo `.md` + seed.
- Comentários no código.

## Procedimento: criar uma tool

1. Decidir onde ela mora: serve um primitivo do core (outbox, memória) → built-in em `src/core/tools/builtin/`; senão, `<slice>.tools.ts` da feature.
2. Escrever a decisão como função pura no `.core.ts` (`plan…` devolvendo `Result`), com teste sem mock.
3. Definir a tool com `defineTool`: schema zod, `toolClass`, `approval`, e `describeApproval` se pedir aprovação. Se manda para fora, `destinationOf`.
4. Se a tool precisa de configuração por agente, declarar `config` (schema zod do trecho) e ler `config` no `execute`. O trecho vai em `tool_config: { <nome da tool>: {...} }` no `agents/<slug>.md`. Nunca segredo.
5. Acrescentar a tool à lista exportada da slice (`<SLICE>_TOOLS`), que o module registra e o `npm run seed` usa para validar os agentes. Slice nova com tool: importar o module dela no `ToolSlicesModule` (`src/tool-slices.module.ts`), que a app, o seed e o inject compartilham.
6. Testar pela factory, sem o SDK:

```ts
import { fakeToolRunContext, runTool } from '../../testing/run-tool';

it('cancels an active timer', async () => {
  const context = fakeToolRunContext({ timers: [activeTimer] });
  const output = await runTool(timerCancelTool, { timer_id: 'timer-1' }, context);
  expect(context.stagedTimers()).toEqual([{ kind: 'cancel', timerId: activeTimer.id }]);
  expect(output).toBe('Timer timer-1 cancelado (vale ao fim da run).');
});
```

   Cobrir: caminho feliz, cada erro esperado (a saída começa com `Erro: `), `needsApproval(input)` e `describeApproval(input)` quando houver.
7. Declarar a tool em `tools:` no `agents/<slug>.md` de quem pode usá-la e rodar `npm run build && npm run seed`. Nome que não existe no registry ou config inválida faz o seed falhar.
8. `npx tsc --noEmit`, `npx eslint .`, `npm test` e `npm run test:integration`.

## Procedimento: criar uma slice

1. Confirmar o nome e quais **tipos de evento** a slice consome e emite.
2. Criar `src/features/<nome>/` com o module e o que mais ela precisar (tools, core, sender).
3. Tools pelo procedimento acima.
4. Registrar no `onModuleInit` (`ToolRegistry`, `EventRouter`, `ChannelRegistry`) e importar o module no `AppModule`, ou no `ToolSlicesModule` se a slice registra tools.
5. Se faltar algo no `index.ts` de um módulo do core, acrescentar o export lá (só contrato: tipo, constante, função pura ou serviço injetável; nunca repositório).
6. Testes: core puro sem mocks; tools via `runTool`; o ciclo completo no teste de integração quando a slice muda o fluxo da run.
7. Atualizar `.claude/memory.md` (roadmap/log) e o `CHANGELOG.md`.

## Decisão rápida

| Situação | Escolha |
|---|---|
| Feature reage a eventos do agente | handler `{ kind, describe }` no `EventRouter` |
| Feature dá uma capacidade ao agente | tool com `defineTool` no `ToolRegistry` |
| Capacidade serve um primitivo do core | built-in em `src/core/tools/builtin/` |
| Feature entrega mensagens num canal | `ChannelSender` no `ChannelRegistry` |
| Feature recebe eventos de fora | fonte que chama o `InboxService` |
| Fluxo longo de vários passos | vários arquivos na pasta + progresso de tarefa na memória |
| Duas slices precisam conversar | evento na inbox |
| Um agente novo, ou um agente com outro prompt ou outras tools | `agents/<slug>.md` + `npm run seed`, sem código |
