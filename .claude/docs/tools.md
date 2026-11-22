# Tools, registry e tipos de base

Desenho do refactor `refactor/tools-and-types`. Fonte da verdade para a factory `defineTool`, o `ToolRegistry`, os branded IDs e a separação de contratos e erros.
Os snippets servem só de referência de forma; o código real não tem comentários.

Status: **aprovado em 2026-11-21**. As decisões tomadas estão na última seção.

## Problemas que o desenho resolve

| Hoje | Depois |
|---|---|
| Cada tool chama `tool()` do SDK, resolve o contexto com `runtimeOf` e repete `NO_CONTEXT` | A factory resolve o contexto uma vez; a tool recebe o contexto pronto |
| Erro só conta para a trava de 8 seguidos se a tool lembrar de usar `toolFailure(...)` | O `execute` devolve `Result`; a factory converte `err` em `toolFailure` |
| `readTools`, `replyTools` e `destinations` ficam na contribuição, longe da tool | Classe, aprovação, destino e descrição da aprovação ficam na definição da tool |
| `describeApprovalRequest` tem `switch` por nome de tool de feature dentro do core | O core chama o `describeApproval` da definição; JSON é o fallback |
| `select(names)` descarta calado um nome que não existe | `select` devolve `Result` com os nomes desconhecidos |
| `ChannelRegistry.register` sobrescreve calado | Duplicata dá `throw` nos três registries |
| `agent_versions.tool_config` é gravado e não lido | A factory entrega a cada tool o trecho dela, validado por schema |
| `agentId`, `conversationId`, `runId` são todos `string` | Branded IDs: trocar um pelo outro não compila |
| Features importam qualquer arquivo do core | Features importam só `src/core/<módulo>/index.ts` |

## Tipos

Arquivo: `src/core/tools/tool.types.ts`.

```ts
export type ToolClass = 'read' | 'stage' | 'external';

export type ToolApproval<Input> = 'never' | 'always' | ((input: Input) => boolean);

export type ToolParameters<Input> = z.ZodObject & z.ZodType<Input>;

export type ToolOutcome = Result<string, string>;

export type ToolSpecBase<Input, Config> = Readonly<{
  name: string;
  description: string;
  instructions: string;
  parameters: ToolParameters<Input>;
  toolClass: ToolClass;
  approval: ToolApproval<Input>;
  describeApproval?: (input: Input) => string;
  destinationOf?: (input: Input, context: ToolContext<Config>) => string | null;
  keptInReadOnly?: boolean;
  describeWith?: (config: Config) => string;
  execute: (input: Input, context: ToolContext<Config>) => ToolOutcome | Promise<ToolOutcome>;
}>;

export type PlainToolSpec<Input> = ToolSpecBase<Input, undefined> & Readonly<{ config?: undefined }>;

export type ConfiguredToolSpec<Input, Config> = ToolSpecBase<Input, Config> & Readonly<{ config: z.ZodType<Config> }>;

export type ToolSpec<Input, Config = undefined> = [Config] extends [undefined]
  ? PlainToolSpec<Input>
  : ConfiguredToolSpec<Input, Config>;

export type ToolDefinition = Readonly<{
  name: string;
  description: string;
  instructions: string;
  toolClass: ToolClass;
  keptInReadOnly: boolean;
  tool: AgentTool;
  needsApproval: (rawInput: unknown) => boolean;
  describeApproval: (rawInput: unknown) => string | null;
  destinationOf: (rawInput: unknown, run: ToolRunContext) => string | null;
  checkConfig: (rawConfig: unknown) => Result<void, string>;
  descriptionFor: (rawConfig: unknown) => string;
  run: (rawInput: unknown, run: ToolRunContext, callId?: string) => Promise<string>;
}>;
```

- `ToolSpec<Input, Config>` é o que a slice escreve: tipado pelo schema zod (`Input` sai de `parameters`, nunca de um tipo escrito à mão). São duas formas: `PlainToolSpec` (sem schema de config; o `execute` recebe `config: undefined`) e `ConfiguredToolSpec` (com `config`). Separar as duas é o que dispensa `as` na factory.
- `ToolParameters<Input>` é um `z.object(...)`: o `z.ZodObject` é o que o `tool()` do SDK aceita em modo estrito, e o `z.ZodType<Input>` é de onde o `Input` é inferido. Schema que não é objeto não compila.
- O `execute` devolve `Result<string, string>` direto ou numa `Promise`. A tool síncrona não precisa de `async` (o lint barra `async` sem `await`).
- `ToolDefinition` é o que a factory devolve e o registry guarda: sem genéricos. Toda função dela aceita a entrada crua (`unknown`) e faz o parse com o schema da própria tool. É isso que deixa o registry guardar tools de entradas diferentes numa lista só, sem `as` e sem `any`.
- `tool` é a tool do SDK pronta (`AgentTool = Tool<SerializableRunContext>`).
- `describeWith(config)` é a descrição da tool para a config de um agente (função pura). `descriptionFor(rawConfig)` valida o trecho e devolve essa descrição, ou a `description` fixa quando a tool não tem `describeWith` ou o trecho não passa no schema.
- `run` é o mesmo caminho que o `execute` do SDK usa, sem o SDK: parse, execução, `Result` → texto, corte. É o que o helper de teste chama. O `callId` opcional identifica o corte no recibo; sem ele (helper de teste), o corte é anotado com um ID novo do contexto.
- O `execute` e o `needsApproval` gerados para o SDK recebem a entrada como `unknown` e passam por `run` e `needsApproval` da definição, que fazem o parse de novo. O schema de parâmetros precisa ser idempotente (sem `transform` nem `coerce`).

### ToolClass

| Classe | Significado | Tools atuais |
|---|---|---|
| `read` | Só lê; não deixa efeito | `memory_read`, `memory_search`, `session_read`, `timer_list` |
| `stage` | Deixa efeito dentro do sistema (memória, timers), aplicado no commit da run | `memory_write`, `timer_followup`, `timer_schedule`, `timer_cancel` |
| `external` | O efeito sai do sistema (mensagem num canal, webhook) | `send`, `webhook_post` |

- Regra de hoje preservada: tudo que não é `read` é escrita. O modo só leitura tira as tools que não são `read`, salvo as marcadas com `keptInReadOnly` (hoje só `send`, para a run poder avisar). `keptInReadOnly` substitui o `replyTools`.
- Nesta entrega a classe é **só metadado**, mais o filtro do modo só leitura. A aprovação continua vindo de `approval`, não da classe. A derivação "classe → aprovação" é da fatia 9a.

### Aprovação

- `approval` é `never`, `always` ou uma função **pura** da entrada e do escopo da run (`RunScope | null`, sem I/O). Ex.: `memory_write` usa `({ path }, scope) => writeNeedsApproval(path, scope?.event ?? null)`: `instructions.md` pede aprovação fora do escopo `person`, e sem escopo (`null`) pede sempre.
- A factory gera o `needsApproval` do SDK a partir dela: `never` e `always` viram `false` e `true` fixos (o `true` fixo é a aprovação durável do SDK), e a função vira uma política que recebe a entrada crua.
- `needsApproval(rawInput, scope?)` da definição responde o mesmo que a tool do SDK (que passa o escopo do contexto da run): `false` para `never` e `true` para `always`, qualquer que seja a entrada; com função, faz o parse e pede aprovação quando a entrada não passa no schema.
- A regra da rotina (tool de escrita fora de `allowed_tools` ou destino fora de `allowed_destinations` pede aprovação) continua em `withRoutineScope`, que agora lê `toolClass` e `destinationOf` da definição em vez dos mapas da contribuição.
- `describeApproval(input)` devolve o texto do pedido. Sem ele, ou se a entrada não passar no schema, o core usa o JSON dos argumentos (fallback atual).

### As 10 tools

| Tool | Mora em | Classe | `approval` | `keptInReadOnly` | `destinationOf` | `describeApproval` |
|---|---|---|---|---|---|---|
| `send` | core (built-in) | `external` | `never` | sim | `<channel>:<address>` do `replyTo` | não |
| `memory_read` | core (built-in) | `read` | `never` | | | não |
| `memory_search` | core (built-in) | `read` | `never` | | | não |
| `session_read` | core (built-in) | `read` | `never` | | | não |
| `memory_write` | core (built-in) | `stage` | `instructions.md` fora do escopo `person` | | | sim |
| `timer_followup` | `features/timers` | `stage` | `never` | | | não |
| `timer_schedule` | `features/timers` | `stage` | `always` | | | sim |
| `timer_list` | `features/timers` | `read` | `never` | | | não |
| `timer_cancel` | `features/timers` | `stage` | `never` | | | não |
| `webhook_post` | `features/webhooks` | `external` | `always` | | `webhook:<nome>` | sim |

## Contexto da tool

Arquivo: `src/core/tools/tool-context.types.ts`. O `tool.registry.ts`, as tools e os testes dependem só deste contrato; a classe `AgentRunContext` (`src/core/agent/run-context.ts`) o implementa. A factory importa de `run-context.ts` só o `runtimeOf` e o `SerializableRunContext`, para achar o contexto dentro do `RunContext` do SDK; `run-context.ts` importa `src/core/tools` só como tipo, então não há ciclo em runtime.

```ts
export interface ToolRunContext {
  readonly scope: RunScope;
  newId(): string;
  queue(draft: OutboxDraft): void;
  readMemory(path: string): Promise<string | null>;
  listMemory(): Promise<ReadonlyArray<string>>;
  checkWrite(): Result<MemoryScope, MemoryAccessError>;
  stageMemory(write: MemoryWrite): void;
  stageMemoryAfterDelivery(write: MemoryWrite): void;
  stageTimer(op: TimerOp): void;
  activeTimers(): Promise<ReadonlyArray<Timer>>;
  toolConfigOf(toolName: string): unknown;
  noteOutputCut(callId: string): void;
}

export type ToolContext<Config = undefined> = Readonly<{ run: ToolRunContext; config: Config }>;
```

- `RunScope` (evento, `runId`, `now`, fuso, `replyTo`, acesso à memória) muda de `run-context.ts` para este arquivo, já com os branded IDs.
- `config` é o trecho de `agent_versions.tool_config[<nome da tool>]`, já validado pelo schema `config` da spec. Tool sem schema de config recebe `undefined`.
- `runtimeOf` passa a aceitar uma forma só: `{ context: { runtime } }` (o `SerializableRunContext`). A forma "o próprio `AgentRunContext` como contexto" some.

## `defineTool`

Arquivo: `src/core/tools/define-tool.ts` (importa o SDK, por isso não é `.core.ts`).

```ts
export function defineTool<Input>(spec: PlainToolSpec<Input>): ToolDefinition;
export function defineTool<Input, Config>(spec: ConfiguredToolSpec<Input, Config>): ToolDefinition;
```

`Input` e `Config` são inferidos na chamada, sem anotação.

O `execute` gerado, na ordem:

1. Resolve o contexto com `runtimeOf`. Sem contexto, devolve `toolFailure('Contexto da run indisponível.')` num lugar só; as tools perdem o `NO_CONTEXT`.
2. Lê `run.toolConfigOf(name)` e valida com `spec.config`. Config inválida vira `toolFailure('Configuração inválida para <tool>: <motivo>')` (não deveria acontecer: a config já foi validada no load). Tool sem schema de config recebe `undefined`, qualquer que seja o trecho gravado.
3. Chama `spec.execute(input, { run, config })`.
4. Converte `err(mensagem)` em `toolFailure(mensagem)`. Isso fecha o risco "erros de tool só contam quando a tool usa o helper".
5. Aplica o corte da 6c (`truncateText`, 40 KB) na saída e avisa o contexto (`noteOutputCut(callId)`), para o recibo continuar com o corte `toolOutput`. O `callId` vem do terceiro argumento do `execute` do SDK (`details.toolCall.callId`).

A entrada que não passa no schema vira `toolFailure('Argumentos inválidos para <tool>: <issues>')` sem executar. Exceção dentro do `execute` não é convertida: sobe para o SDK, que a reporta como erro da tool.

`checkConfig(rawConfig)` devolve só o motivo, sem prefixo. Uma tool sem schema de config recusa qualquer trecho (`a tool não aceita configuração.`): config para ela na definição do agente é erro de load.

Exemplo de uso numa slice:

```ts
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
```

### Corte de saída

Desde a fatia 8, a sessão é o log e a janela é a visão (`data-model.md`, `session_items`):
- A factory não corta mais em 40 KB. Ela guarda a saída inteira para a sessão, com um teto duro de 1 MB (`TOOL_OUTPUT_HARD_MAX_BYTES`) contra saída patológica, e anota o corte (`run.noteOutputCut`) quando a saída passa do limite da janela.
- O corte acontece na montagem de cada chamada ao modelo, pelo `callModelInputFilter` puro (`shapeWindow`): o resultado acima de `TOOL_OUTPUT_MAX_BYTES` sai cortado, com o `call_id` e o deslocamento para ler o resto com `session_read`; o resultado com mais de `STALE_TOOL_RESULT_TURNS` turnos vira um marcador com o `call_id`.
- O `MeteredModel` continua cortando em 40 KB como rede; depois do filtro, ele não muda nada.
- O recibo (`run_usage.cuts`) continua com `toolOutput`, e só a run que executou a tool registra o corte.

### Helper de teste

Arquivo: `src/testing/run-tool.ts`.

```ts
export type FakeRunState = Readonly<{
  scope: Partial<RunScope>;
  memory: Readonly<Record<string, string>>;
  timers: ReadonlyArray<Timer>;
}>;
export type FakeToolRunContext = AgentRunContext;
export const FAKE_RUN_SCOPE: RunScope
export const fakeToolRunContext = (overrides: Partial<FakeRunState> = {}): FakeToolRunContext
export const runTool = (definition: ToolDefinition, input: unknown, context: ToolRunContext): Promise<string>
```

- `runTool` chama `definition.run`, sem passar pelo SDK.
- `fakeToolRunContext` devolve um `AgentRunContext` de verdade sobre stores em memória, então tem a mesma semântica de uma run (acesso à memória da rotina, escritas encenadas visíveis na leitura) e expõe o que foi enfileirado, encenado e cortado (`queuedDrafts`, `stagedMemory`, `stagedAfterDelivery`, `stagedTimers`, `cutOutputs`).
- `overrides.scope` é aplicado campo a campo sobre `FAKE_RUN_SCOPE`. Os arquivos de `memory` ficam no escopo de escrita do evento. Os IDs saem como `id-1`, `id-2`.

## `ToolRegistry`

Arquivo: `src/core/tools/tool.registry.ts` (sai de `src/core/registry/`).

```ts
@Injectable()
export class ToolRegistry {
  register(...definitions: ReadonlyArray<ToolDefinition>): void
  select(names: ReadonlyArray<string>): Result<ReadonlyArray<ToolDefinition>, ToolSelectionError>
  find(name: string): ToolDefinition | undefined
  all(): ReadonlyArray<ToolDefinition>
}
```

- `register` dá `throw` em nome repetido (é bug de montagem, não erro esperado).
- `select` devolve `err({ kind: 'unknownTools', toolNames })` quando algum nome não existe. A ordem de saída é por nome, estável (prompt caching).
- A parte pura fica em `src/core/tools/tools.core.ts`:

```ts
export type AgentToolsCheck = Readonly<{ tools: ReadonlyArray<ToolDefinition>; missingReply: boolean }>;
export const selectTools = (all, names): Result<ReadonlyArray<ToolDefinition>, ToolSelectionError>
export const withoutWrites = (definitions): ReadonlyArray<ToolDefinition>
export const toolInstructionSections = (definitions): ReadonlyArray<InstructionSection>
export const checkAgentTools = (toolNames, toolConfig, all, replyToolName): Result<AgentToolsCheck, AgentToolsError>
export type AgentToolsFinding = Readonly<{ level: 'error' | 'warning'; message: string }>;
export const agentToolsFinding = (toolNames, toolConfig, all, replyToolName): AgentToolsFinding | null
export const REPLY_TOOL_NAME = 'send';
export const describeMissingReplyTool = (replyToolName: string): string
export const withConfigDescriptions = (definitions, toolConfig): ReadonlyArray<ToolDefinition>
export const describeApprovalWith = (definition: ToolDefinition | undefined, request: ApprovalRequest): string
```

- `selectTools` ordena por unidade de código (não por `localeCompare`), para a ordem não depender do locale do ICU. Os nomes desconhecidos voltam sem repetição, na ordem pedida. `buildInstructions` ordena as seções do prompt do mesmo jeito.
- `checkAgentTools` confere, nesta ordem: nomes desconhecidos; trecho de `tool_config` para uma tool que o agente não selecionou; o trecho de cada tool selecionada (`checkConfig`). Devolve as definições selecionadas (`tools`), para o `buildAgent` validar e selecionar numa chamada só, e `missingReply` quando o agente não selecionou a tool de resposta (`replyToolName`).

- `withConfigDescriptions` troca a descrição de cada tool pela `descriptionFor` do trecho do agente, na definição e numa cópia da tool do SDK. O `AgentService.buildAgent` aplica isso antes do filtro do modo só leitura e do escopo da rotina, então o modelo vê a descrição daquele agente. Tool cuja descrição não muda volta intacta.
- `agentToolsFinding` resume o `checkAgentTools` para quem só reporta: erro (com o texto de `describeAgentToolsError`), aviso de agente sem a tool de resposta, ou `null`.
- `REPLY_TOOL_NAME` é o único lugar com o nome da tool de resposta; a própria tool `send` usa a constante.
- Erros em `src/core/tools/tools.errors.ts`: `ToolSelectionError`, `AgentToolsError` (`unknownTools`, `invalidToolConfig`) e as funções `describe…Error`. A checagem de nomes saiu de `agent-definition.core.ts` (`validateToolNames` e a variante `unknownTools` do `DefinitionError` não existem mais).

### Validação da definição de agente

`checkAgentTools` é uma função pura, usada em três pontos:

| Ponto | Nome desconhecido ou config inválida | Agente sem `send` |
|---|---|---|
| `npm run seed` (import de `agents/*.md`) | o seed falha com `<arquivo>: Tools que não existem no registry: x, y` | linha `<arquivo>: aviso: ...` no stdout |
| Subida da app (`AgentToolsAudit`, no `onApplicationBootstrap`, uma vez por versão ativa de agente ativo) | `logger.error` por agente; a app sobe e os outros agentes seguem | `logger.warn` |
| Montagem do agente na run (`AgentService.buildAgent`) | a run falha como `configuration` (sem retry) com a mesma mensagem, sem chamar o modelo | nada |

- O seed não importa as tools das features uma a uma: monta o catálogo com `BUILTIN_TOOLS` do core mais as listas exportadas pelas slices (`TIMER_TOOLS`, `webhookTools([])`).
- Um nome desconhecido já gravado no banco falha a run (antes era ignorado em silêncio). É a mudança pedida ("nome errado falha no load").
- `AgentRepository.listActiveVersions()` devolve a versão ativa de cada agente ativo, para a conferência da subida.

### Prompt

- `buildInstructions(base, sections)` continua igual. As seções vêm de `toolInstructionSections(selecionadas)`: uma seção `## <nome da tool>` por tool selecionada, em ordem de nome. Os arquivos `<slice>.prompt.ts` não existem mais; o texto mora no `instructions` de cada tool.
- O texto das instruções é agrupado por tool (antes era por slice: `## chat`, `## memory`, `## timers`, `## webhooks`). O conteúdo das frases foi mantido; mudou a divisão. No modo só leitura, o prompt não cita as tools removidas.
- Frase que fala de evento ou do começo da run, e não de uma tool, não fica presa a uma tool: senão ela some quando o agente não tem aquela tool (ou quando o modo só leitura a tira). A orientação do `timer.due` vai no texto do próprio evento (`describeTimerDue`), e o papel de `instructions.md` e de `notes/index.md` vai no cabeçalho de cada arquivo no preâmbulo de memória (`buildMemoryPreamble`). A frase sobre `message.received` fica no `send`.
- Frases que valem para mais de uma tool (a nota do timer, a confirmação do horário e a hora atual) aparecem no `timer_followup` e no `timer_schedule`, para cada seção valer sozinha quando o agente só tem uma delas.

### Descrição da aprovação

`approval.core.ts` não tem mais o `switch` por nome de tool: `approvalMessage(description)` só põe o cabeçalho do pedido, e `quote` é exportada para as tools montarem o texto. O `RunService` passa para o `planDeferral` uma função que pede a descrição ao `AgentService`, que já tem o registry:

```ts
(request) => this.agent.describeApproval(request)

describeApproval(request: ApprovalRequest): string {
  return approvalMessage(describeApprovalWith(this.tools.find(request.toolName), request));
}
```

Os textos de `webhook_post`, `memory_write` e `timer_schedule` são os mesmos de antes, cada um no `describeApproval` da própria tool. Uma tool sem `describeApproval`, uma entrada que não passa no schema ou um nome que não está no registry caem no JSON dos argumentos.

### Escopo da rotina

`withRoutineScope(definitions, scope)` devolve as tools do SDK já com a regra da rotina: tool `read` passa intacta; nas demais, o `needsApproval` pede aprovação quando a própria tool pede, quando a tool está fora de `allowed_tools` ou quando `definition.destinationOf(input, runtime)` está fora de `allowed_destinations`.

## Config por agente (`tool_config`)

- Forma no frontmatter: um objeto por nome de tool. O formato de cada trecho é o schema `config` da tool.
- O trecho é lido de `agent_versions.tool_config` da versão em uso (`RunScope.toolConfig`), validado no load (`checkAgentTools`) e de novo a cada chamada da tool.
- `webhook_post` aceita só os webhooks listados no trecho dele **e** configurados no ambiente (`DISCORD_WEBHOOKS`). O schema é `{ webhooks: [nomes] }`, estrito; sem o trecho vale a lista vazia, então nenhum webhook é permitido. O erro lista os permitidos.
- A descrição que o modelo vê lista os webhooks daquele agente (`describeWith`), para ele não pedir aprovação para um nome que não pode usar.
- As URLs continuam só no ambiente; a config do agente lista nomes, nunca segredos.
- Para um agente postar: declarar `tool_config: { webhook_post: { webhooks: [nome] } }` no `agents/<slug>.md` e rodar `npm run seed`, que cria uma versão nova.
- Cada nome da lista passa pela mesma regra de nome do `DISCORD_WEBHOOKS` (`WEBHOOK_NAME`), então uma URL colada no frontmatter é recusada no load, antes de ir para o banco ou para o git.
- A aprovação é pedida antes da conferência da lista (a política de aprovação é função pura da entrada, sem config). Um nome fora da lista pede aprovação e depois falha; a descrição da tool lista os nomes válidos para o modelo não errar.
- Limitação conhecida: `RunScope.toolConfig` e `toolConfigOf(nome)` fazem parte do contrato que a tool recebe, então uma tool consegue ler o trecho de outra. A config leva nomes, nunca segredos.

## Branded IDs

Arquivo: `src/core/shared/ids.ts`.

```ts
declare const idBrand: unique symbol;
type Id<Name extends string> = string & { readonly [idBrand]: Name };

export type AgentId = Id<'AgentId'>;
export const agentIdOf = (value: string): AgentId => value as AgentId;
export const agentIdSchema = z.string().min(1).transform(agentIdOf);
```

| Tipo | Construtor | Entidade |
|---|---|---|
| `OrgId` | `orgIdOf` | `orgs.id` |
| `PersonId` | `personIdOf` | `people.id` |
| `AgentId` | `agentIdOf` | `agents.id` |
| `AgentVersionId` | `agentVersionIdOf` | `agent_versions.id` |
| `ConversationId` | `conversationIdOf` | `conversation_id` |
| `EventId` | `eventIdOf` | `events.id` |
| `RunId` | `runIdOf` | `run_id` |
| `SessionId` | `sessionIdOf` | `sessions.id` |
| `ApprovalId` | `approvalIdOf` | `approvals.id` |
| `TimerId` | `timerIdOf` | `timers.id` |
| `RoutineId` | `routineIdOf` | `routines.id` |
| `OutboxId` | `outboxIdOf` | `outbox.id` |

- O `as` para o brand só existe em `ids.ts`. Uma regra `no-restricted-syntax` barra `as <X>Id` em qualquer outro arquivo.
- Geração: `newAgentId(randomUUID())` não existe; o shell chama `agentIdOf(randomUUID())`. O core puro continua recebendo o ID pronto por parâmetro.
- IDs de linha que nenhum outro módulo referencia ficam `string`: `memory.id`, `run_usage.id`, `stop_requests.id`, `pending_memory_writes.id`.
- `callId` (ID da chamada de tool, vem do SDK) fica `string`.

### Onde a marca é aplicada

| Fronteira | Como |
|---|---|
| Banco (Drizzle) | `uuid('agent_id').$type<AgentId>()` em `schema.ts`: a linha lida já sai com a marca e o insert exige o ID certo em cada coluna |
| Banco (SQL cru: claim, lock, sweep) | construtor no mapeamento da linha |
| Gateway do Discord e `uuidv5` | `personIdOf(v5(...))`, `conversationIdOf(v5(...))` em `discord.core.ts` |
| `randomUUID` | construtor no ponto de geração (`eventIdOf(randomUUID())`) |
| Payload validado por zod | o schema do ID (`approvalIdSchema`), então o tipo inferido já carrega a marca |
| Job do BullMQ | o processor aplica os construtores ao ler `job.data` |

- `$type<>()` é só tipo: não gera migration.
- Repositórios continuam mapeando `$inferSelect` para o tipo de domínio. O core puro nunca importa tipo de tabela.
- `InboxKey`, `EventScope`, `RunScope`, `inboxKeyText` (lock) e `RunJobData` / `ControlJobData` (fila) passam a usar os brands.

## Schema como fonte do tipo

Onde um `z.object` tem um tipo escrito à mão ao lado, o tipo passa a ser `Readonly<z.infer<typeof schema>>` e o manual é apagado. Schema e tipo no mesmo arquivo.

Tipos derivados: `PendingState` (`worker.core.ts`), `ApprovalDecidedPayload` (`approval.core.ts`), `TimerDuePayload` (`scheduler.core.ts`, com o schema `timerDuePayloadSchema` no core e usado pela slice `timers`), `ControlClassification` (`control.core.ts`), `RoutineOccurrence` (`run-record.core.ts`), `DeliveryFailurePayload` (`delivery-failure.core.ts`), `ReplyTarget` (`replyTargetSchema` em `inbox.types.ts`), `MemoryAccess` e `RequiredFile` (`routine.core.ts`).

Ficaram de fora, de propósito:
- `message.received`: são três contratos diferentes (o leitor do chat, os leitores de controle e o escritor do Discord). Um schema único apertaria pelo menos um dos parses, então `MessageReceivedPayload` continua escrito à mão em `discord.core.ts`.
- `AgentDefinition`, `RoutineDefinition`, `Profile` e `AppConfig`: são tipos mapeados (camelCase, campos resolvidos), não cópias do schema.

## Contratos, erros e API pública

### Arquivos

```
src/core/shared/
  ids.ts                      branded IDs, construtores e schemas
  index.ts                    Result, assertNever, ids
src/core/tools/
  tool.types.ts               ToolSpec, ToolDefinition, ToolClass, ToolApproval, AgentTool
  tool-context.types.ts       ToolRunContext, ToolContext, RunScope
  tools.core.ts               selectTools, withoutWrites, toolInstructionSections, checkAgentTools, describeApprovalWith
  tools.errors.ts             ToolSelectionError, AgentToolsError, describe…Error
  define-tool.ts              factory
  tool.registry.ts            ToolRegistry
  agent-tools.audit.ts        AgentToolsAudit (confere as versões ativas na subida da app)
  builtin/
    send.tool.ts
    memory.tools.ts
    index.ts                  BUILTIN_TOOLS
  index.ts                    API pública: defineTool, ToolRegistry e os tipos que a slice usa
src/core/inbox/
  inbox.types.ts              EventHandler, EventInput, EnqueueOutcome, IncomingMessage, IncomingDecision, IngestOutcome, DecisionOutcome, RoutingReason
  inbox.errors.ts             BuildRunInputError, EventDescribeError, describeInputError
  event.router.ts             EventRouter
  index.ts
src/core/outbox/
  outbox.types.ts             ChannelSender, Delivery, DeliveryError, DeliveryIdentity, OutboxDraft
  outbox.errors.ts            SendError, describeSendError
  channel.registry.ts         ChannelRegistry
  index.ts
src/core/memory/memory.errors.ts        MemoryError, ProfileError e os describe
src/core/scheduler/scheduler.errors.ts  TimerError, RecurrenceError e os describe
src/core/agents/agents.errors.ts        AgentLookupError, DefinitionError e os describe
src/core/routines/routines.errors.ts    MemoryAccessError, RoutineDefinitionError, RoutineImportError e os describe
src/core/agents/index.ts, approval/index.ts, scheduler/index.ts
src/testing/run-tool.ts       runTool, fakeToolRunContext, FAKE_RUN_SCOPE
```

- `src/core/registry/` não existe mais: cada registry mora no módulo do primitivo que ele serve.
- Só `inbox` e `outbox` têm `.types.ts`. Nos outros módulos, os tipos que a slice usa (`AgentIdentity`, `Timer`, `TimerScope`) ficam no `.core.ts` e saem pelo `index.ts`.
- Erro sem função `describe` (`ConfigError`, `PricingError`, `FrontmatterError`, `LockBusy`) fica junto do código que o devolve.
- Os built-ins (`send`, `memory_read`, `memory_search`, `memory_write`, `session_read`) moram em `src/core/tools/builtin/` e são registrados pelo `CoreModule` (`BUILTIN_TOOLS`). Continuam declarados no `agents/*.md`: nada é injetado sozinho.
- `src/features/memory/` não existe mais. `src/features/chat/` ficou com o `describeMessage` e o registro do handler de `message.received`.
- `MAX_MESSAGE_LENGTH` mora em `src/core/outbox/outbox.core.ts`, porque o `send` mora no core.

### Regras

- Tipo que atravessa a fronteira core → feature fica em `<módulo>.types.ts`. Tipo usado só dentro do módulo fica junto do código.
- Erro discriminado e a função `describe…Error` dele ficam em `<módulo>.errors.ts`.
- Cada módulo do core usado por feature tem um `index.ts` que reexporta só o contrato: tipos, constantes, funções puras de uso da slice, e os serviços injetáveis que a slice pode pedir (`InboxService`, `ToolRegistry`, `EventRouter`, `ChannelRegistry`). Repositórios não são exportados.
- Dentro do core, um arquivo importa o outro pelo caminho direto, nunca por um `index.ts` (evita ciclo em runtime pelos barrels).
- `*.types.ts` e `*.errors.ts` seguem as regras do pure core no ESLint (sem I/O, sem framework, sem `throw`). Só `src/core/tools/tool.types.ts` pode importar tipo do SDK (`AgentTool`).
- ESLint (`eslint-plugin-boundaries` 7.4): `src/features/**` só importa `src/core/*/index.ts`. A regra é `allow: { to: [{ element: { type: 'core' }, file: { path: 'src/core/*/index.ts' } }] }` na política das features. Specs (categoria `test`) continuam livres.

### O que cada `index.ts` exporta

| Módulo | Exporta |
|---|---|
| `shared` | `ok`, `err`, `mapResult`, `collectResults`, `Result`, `assertNever` e tudo de `ids.ts` |
| `tools` | `defineTool`, `ToolRegistry`, `ToolSpec`, `ToolDefinition`, `ToolClass`, `ToolApproval`, `ToolOutcome`, `ToolContext`, `ToolRunContext`, `RunScope` |
| `inbox` | `InboxService`, `EventRouter`, `MESSAGE_RECEIVED`, `CURRENT_SCHEMA_VERSION`, `replyTargetSchema` e os tipos de evento, de handler e das fachadas |
| `outbox` | `ChannelRegistry`, `ChannelSender`, `Delivery`, `DeliveryError`, `DeliveryIdentity`, `OutboxDraft` |
| `agents` | `scopeForAgent`, `AgentIdentity` |
| `approval` | `APPROVAL_DECIDED`, `quote`, `ApprovalDecidedPayload`, `ApprovalVerdict` |
| `scheduler` | `TIMER_DUE`, `timerDuePayloadSchema`, `planFollowup`, `planSchedule`, `planCancel`, `describeTimer`, `describeTimerError` e os tipos de timer |

### Fachadas para o gateway do Discord

O gateway injeta só o `InboxService`; o `CoreModule` não exporta mais `AgentRepository`, `OrgRepository` nem `ApprovalRepository`.

```ts
ingestMessage(message: IncomingMessage): Promise<IngestOutcome>
recordApprovalDecision(decision: IncomingDecision): Promise<DecisionOutcome>
```

- `IncomingMessage`: provedor, ID externo do autor, `PersonId` de fallback, texto, slug do agente padrão e uma função pura `toEvent(agent, personId) => NewEvent` (a slice continua dona do formato do payload).
- `IngestOutcome`: `enqueued` | `duplicate` | `noOrg` | `noAgent`. `enqueued` e `duplicate` levam o agente, o motivo do roteamento e `personLinked`, que o gateway usa nos logs.
- `IncomingDecision`: `ApprovalId` e `toEvent(scope) => NewEvent`. `DecisionOutcome`: `{ kind }` com `recorded` | `duplicate` | `unknownApproval`.
- O roteamento (`routeToAgent`) continua função pura, chamada dentro da fachada.

## Imports só de tipo (etapa 3)

Sondagem feita antes do desenho, sem alterar arquivo:

- `verbatimModuleSyntax` com o `module: commonjs` atual dá 1478 erros (`TS1287` e `TS1295`): o TypeScript não aceita sintaxe ESM em arquivo CommonJS com essa opção ligada.
- Com `module: preserve` e `moduleResolution: bundler` o `tsc --noEmit` passa com zero erros. O `tsc` só faz typecheck aqui; quem emite CommonJS é o SWC (`.swcrc`).
- A regra `consistent-type-imports` do typescript-eslint instalado pula os arquivos com decorators quando `experimentalDecorators` e `emitDecoratorMetadata` estão ligados, então ela não transforma em `import type` uma classe injetada pelo Nest.

A etapa 3 depende, portanto, de trocar `module` no `tsconfig.json` (decisão 6).

## Ordem de entrega

A etapa 10 (migrar as 9 tools para `defineTool`) entra antes da etapa 9 (registry de definições). Na etapa 10 as tools já nascem da factory e as slices registram `definition.tool` no registry antigo, de contribuições, sem mudar prompt, modo só leitura nem escopo de rotina. A etapa 9 troca o registry, o prompt e a validação de uma vez, já com todas as definições prontas. Depois vêm a 11 (built-ins no core) e a 12 (config por agente).

## Fora do escopo

Quebrar o `RunService`, mover `planFollowup` e afins para a slice `timers`, tirar o comando `continue` do core e a decisão de aprovação da fatia 9a (aqui só entram os metadados que ela vai usar).

## Decisões (aprovadas em 2026-11-21)

1. **`ToolClass`:** `read` | `stage` | `external`. A fatia 9a mapeia os nomes dela para estes ao derivar a aprovação da classe.
2. **Branded IDs:** os 11 pedidos mais `OutboxId`. `callId` fica `string`.
3. **Agente sem `send`:** aviso (seed e subida da app), não erro. Um agente pode ser silencioso de propósito.
4. **Prompt:** uma seção `## <nome da tool>` por tool selecionada.
5. **Nome de tool desconhecido na subida da app:** `logger.error` e a app sobe; só a run daquele agente falha.
6. **Etapa 3:** `module: preserve` e `moduleResolution: bundler` no `tsconfig.json`, para ligar o `verbatimModuleSyntax`. O SWC continua emitindo CommonJS.
7. **Caminhos:** a árvore da seção "Arquivos", incluindo o fim de `src/core/registry/` e de `src/features/memory/`.
8. **`tool_config` do `webhook_post`:** `tool_config: { webhook_post: { webhooks: [nome1, nome2] } }`; sem o trecho, nenhum webhook é permitido.
9. **Descrição por config:** a spec pode declarar `describeWith(config)`; a factory expõe `descriptionFor(rawConfig)` e o `buildAgent` entrega ao SDK uma cópia da tool com essa descrição.
