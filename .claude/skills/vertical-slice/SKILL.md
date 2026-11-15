---
name: vertical-slice
description: Vertical Slice Architecture em NestJS/TypeScript para este projeto. Usar ao criar, alterar ou revisar uma feature (src/features/*), ao decidir onde colocar código, ou quando pedirem "nova slice", "nova feature", "scaffold de feature".
---

# Vertical Slice (NestJS + TypeScript)

Adaptado de codewithmukesh/dotnet-claude-kit (`skills/vertical-slice`) para NestJS e para a arquitetura do agente always-on.

## Princípios

- **Organizar por feature, não por camada.** Cada slice reúne o que ela precisa: event handlers, tools do agente, trecho de prompt, DTOs/schemas zod, endpoint (se houver) e testes.
- **Baixo acoplamento entre slices.** Infra compartilhada fica em `src/core/` (inbox, worker, scheduler, session, memory, agent, outbox).
- **Comece com um arquivo por slice** e divida só quando a complexidade exigir.
- **Um handler, uma operação.**

## Estrutura

```
src/
  core/                      # infra; nunca importa features
    registry/tool.registry.ts
    registry/event.router.ts
    inbox/ worker/ scheduler/ session/ memory/ agent/ outbox/
  features/
    followup/
      followup.module.ts     # registra tools + handlers no onModuleInit
      followup.tools.ts      # tool({...}) do @openai/agents
      followup.handlers.ts   # reage a tipos de evento (ex.: 'timer.followup.due')
      followup.prompt.ts     # trecho de instruções (string estável, sem timestamps)
      followup.core.ts       # funções puras: decisões da slice, sem I/O
      followup.core.spec.ts  # testes do core, sem mocks
      followup.spec.ts
```

## Functional core, imperative shell

- `<slice>.core.ts` contém só funções puras: entram dados (incluindo `now` e IDs) e saem decisões ou valores.
  - Sem imports de Nest, ORM, BullMQ ou SDK.
- O handler (shell) faz três coisas: carrega dados → chama o core → aplica os efeitos que o core devolveu.
- Efeitos como dados: o core retorna `ReadonlyArray<Effect>` (ex.: `{ kind: 'enqueueEvent' }`, `{ kind: 'setTimer' }`, `{ kind: 'send' }`) e o shell executa.
- Erros esperados: `Result<T, E>` de `src/core/shared/result.ts`.
- Tipos discriminados por `kind`, com `switch` exaustivo e `assertNever`.
- Dados `readonly`; nunca mutar argumentos.

```ts
export const planFollowup = (
  request: FollowupRequest,
  now: Date,
): Result<ReadonlyArray<Effect>, FollowupError> =>
  request.delayMinutes <= 0
    ? err({ kind: 'invalidDelay' })
    : ok([{ kind: 'setTimer', dueAt: addMinutes(now, request.delayMinutes), payload: request }]);
```

Comece com `<slice>.module.ts` + `<slice>.ts` e divida conforme crescer.

## Padrão de handler

Recomendado: **classes injetáveis simples registradas num registry do core.** O ciclo do agente já é event-driven e não precisa de mediator.

```ts
// core/registry/event.router.ts
export interface EventHandler<T = unknown> {
  type: string;                                   // ex.: 'telegram.message'
  handle(events: InboxEvent<T>[], ctx: RunCtx): Promise<HandlerResult>;
}
```

```ts
// features/followup/followup.module.ts
@Module({ imports: [CoreModule], providers: [FollowupHandler] })
export class FollowupModule implements OnModuleInit {
  constructor(
    private tools: ToolRegistry,
    private router: EventRouter,
    private handler: FollowupHandler,
  ) {}
  onModuleInit() {
    this.tools.register(setFollowupTool, cancelFollowupTool);
    this.router.register(this.handler);
  }
}
```

Alternativa: `@nestjs/cqrs` (CommandBus/EventBus), só se a slice tiver muitos endpoints HTTP com comandos e queries. Não usar no fluxo do agente, porque a inbox já é o barramento.

## Comunicação entre slices

- **Preferido:** emitir um evento na inbox (`inbox.enqueue({ type: 'x.y', ... })`). A outra slice reage na próxima run.
- **Aceitável:** um contrato pequeno em `src/core/contracts/` (tipos e interfaces), sem lógica.
- **Proibido:** importar o handler, service ou repo de outra slice.

## Anti-patterns

- Criar `Service` + `Repository` genéricos dentro da slice "por padrão". Use o client do ORM direto no handler até doer.
- Uma slice chamando o handler de outra.
- Um arquivo gigante com várias operações.
- Duplicar inbox, sessão, memória ou outbox dentro da slice: quebra o worker único e o dedupe.
- Uma slice chamando o agente ou o LLM direto, fora do worker.
- Timestamps ou dados voláteis no `<slice>.prompt.ts` (quebra o prompt caching).
- I/O, `Date.now()`, `Math.random()` ou import de Nest/ORM dentro do `<slice>.core.ts`.
- Lançar exceção para erro esperado em vez de retornar `Result`.
- Comentários no código.

## Procedimento: criar uma nova slice

1. Confirmar o nome e quais **tipos de evento** a slice consome e emite.
2. Criar `src/features/<nome>/` com module, tools, handlers, prompt e spec.
3. Tools: `tool()` do `@openai/agents` com `zod`. Se escrevem para fora, usar `needsApproval: true` (ver `.claude/docs/openai-agents-sdk.md`).
4. Registrar no `onModuleInit` (ToolRegistry + EventRouter) e importar o module no `AppModule`.
5. Testes:
   - core puro (`<slice>.core.spec.ts`) cobre as decisões, sem mocks;
   - handler: recebe um lote de eventos → expõe as tools certas → grava o efeito (outbox/timers/memória).
6. Rodar `npx tsc --noEmit` e os testes da slice.
7. Atualizar `.claude/memory.md` (roadmap/log).

## Decisão rápida

| Situação | Escolha |
|---|---|
| Feature reage a eventos do agente | handler + registry (padrão) |
| Muitos endpoints CRUD HTTP | `@nestjs/cqrs` dentro da slice |
| Fluxo longo de vários passos | vários arquivos na pasta + progresso de tarefa na memória |
| Duas slices precisam conversar | evento na inbox |
