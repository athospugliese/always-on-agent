# Catálogo de agentes

Desenho do refactor `refactor/agent-directory`. Fonte da verdade para o `AgentDirectory`, o `AgentImportService`, a factory `buildAgentSpec`, a ficha do agente e o ciclo de vida.
Os snippets servem só de referência de forma; o código real não tem comentários.

Status: **aprovado em 2026-11-21**. As decisões tomadas estão na última seção.

## Princípios

- O Postgres é a única fonte da verdade dos agentes em runtime. Os arquivos `agents/*.md` são a fonte de autoria.
- Criar um agente é escrever um `.md` e rodar `npm run build && npm run seed`. Nenhum código muda.
- Nenhuma lista de agentes ou de tools fica duplicada em código ou em env.
- **Não existe registry de agentes em memória.** Agente é dado versionado: um cache por processo ficaria velho depois do seed e divergiria entre réplicas. Toda leitura vai ao banco. Cache do `resolve` só se uma medição pedir, e então com chave `agent_version_id`.
- Quem roteia ou delega lê a ficha de cada agente, nunca um `switch` por slug.

## Problemas que o desenho resolve

| Hoje | Depois |
|---|---|
| `AgentRepository` (leituras e escritas) é injetado em 6 lugares do core, no seed e no inject | Leitura só pelo `AgentDirectory`; escrita só dentro do módulo `agents` |
| O import do agente (`seedAgent`) mora em `seed.ts`, fora de transação única e sem teste | `AgentImportService` no core, no molde do `RoutineImportService`, com o plano em função pura |
| O seed valida as tools contra uma lista montada à mão (`TOOL_CATALOG`) | O seed sobe os módulos das features e valida contra o `ToolRegistry` |
| A versão ativa com uma tool que saiu do código só falha dentro do `buildAgent` | O `resolve` já devolve `unknownTools` |
| `AgentService.buildAgent` mistura decisão (prompt, tools, modelo) com a criação do `Agent` do SDK | `buildAgentSpec` pura decide; o shell só instancia |
| O roteamento só conhece slug e nome | `listActive` devolve a ficha (`description`) de cada agente |
| Mudar só `display_name` no `.md` não atualiza nada (o import só olha a versão) | O import atualiza a identidade sem criar versão |
| `status` tem `disabled`, mas nada o lê fora do `resolve` nem o grava | Ciclo de vida explícito, com comando |
| `DEFAULT_AGENT_SLUG` (`ferro`) importado da slice do Discord pelo seed e pelo inject | Seed e inject usam o agente do argumento ou o padrão da config |

## Tipos

Arquivo: `src/core/agents/agents.core.ts` (os que já existem ficam; mudam os marcados).

```ts
export type AgentStatus = 'active' | 'disabled' | 'archived';

export type AgentIdentity = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  homeConversationId: ConversationId;
  status: AgentStatus;
}>;

export type AgentVersion = Readonly<{
  id: AgentVersionId;
  agentId: AgentId;
  version: number;
  description: string;
  instructions: string;
  model: ModelAlias;
  toolNames: ReadonlyArray<string>;
  toolConfig: Readonly<Record<string, unknown>>;
}>;

export type ResolvedAgent = Readonly<{ identity: AgentIdentity; version: AgentVersion }>;

export type AgentCard = Readonly<{
  id: AgentId;
  orgId: OrgId;
  slug: string;
  displayName: string;
  description: string;
}>;
```

- `AgentCard` é a **ficha do agente**: o que o roteamento, o classificador de controle e (fase 11) a delegação veem de um agente. Não leva instruções, tools nem status: só agente `active` tem ficha listada.
- `ResolvedAgent` continua sendo dado puro (identidade + versão). As definições de tool não entram nele: quem monta o agente as recebe à parte.

## `AgentDirectory`

Arquivo: `src/core/agents/agent.directory.ts`. Exportado pelo `src/core/agents/index.ts`. É a única porta de leitura de agentes para features, entrypoints (`seed.ts`, `inject-event.ts`) e os outros módulos do core.

```ts
@Injectable()
export class AgentDirectory {
  resolve(agentId: AgentId): Promise<Result<ResolvedAgent, AgentLookupError>>
  resolveVersion(agentId: AgentId, agentVersionId: AgentVersionId): Promise<Result<ResolvedAgent, AgentLookupError>>
  listActive(orgId: OrgId): Promise<ReadonlyArray<AgentCard>>
  findBySlug(orgId: OrgId, slug: string): Promise<Result<AgentIdentity, AgentLookupError>>
}
```

| Método | Devolve | Erros |
|---|---|---|
| `resolve` | identidade + versão ativa, com as tools conferidas | `agentNotFound`, `agentDisabled`, `agentArchived`, `noActiveVersion`, `unknownTools`, `invalidToolConfig` |
| `resolveVersion` | identidade + a versão pedida (retomada de aprovação), com as tools conferidas | `versionGone`, `agentDisabled`, `agentArchived`, `unknownTools`, `invalidToolConfig` |
| `listActive` | fichas dos agentes `active` com versão ativa, em ordem de slug | nenhum (lista vazia é resposta válida) |
| `findBySlug` | identidade em qualquer `status`; quem chama decide o que fazer com `disabled` e `archived` | `slugNotFound` |

- `resolve` e `resolveVersion` chamam `checkAgentTools(version.toolNames, version.toolConfig, registry.all(), REPLY_TOOL_NAME)` (função pura de `tools.core.ts`) e convertem o erro. Uma tool que saiu do código deixa de ser descoberta só dentro da montagem do agente.
- `listActive` faz um `SELECT` com join na versão ativa. Não valida tools: listar não pode falhar porque um agente está mal configurado. Um agente `active` sem versão ativa não é listado.
- O `agents` passa a depender do `tools` (`ToolRegistry`), nunca o contrário. Por isso o `AgentToolsAudit` muda de `src/core/tools/` para `src/core/agents/agent-tools.audit.ts`, onde usa o repositório direto.

### Erros

Arquivo: `src/core/agents/agents.errors.ts`.

```ts
export type AgentLookupError =
  | Readonly<{ kind: 'agentNotFound'; agentId: AgentId }>
  | Readonly<{ kind: 'slugNotFound'; slug: string }>
  | Readonly<{ kind: 'agentDisabled'; slug: string }>
  | Readonly<{ kind: 'agentArchived'; slug: string }>
  | Readonly<{ kind: 'noActiveVersion'; slug: string }>
  | Readonly<{ kind: 'versionGone'; agentVersionId: AgentVersionId }>
  | Readonly<{ kind: 'unknownTools'; slug: string; toolNames: ReadonlyArray<string>; resolved: ResolvedAgent }>
  | Readonly<{ kind: 'invalidToolConfig'; slug: string; toolName: string; reason: string; resolved: ResolvedAgent }>;

export const isAgentInactive = (error: AgentLookupError): boolean
export const agentBehind = (lookup: Result<ResolvedAgent, AgentLookupError>): ResolvedAgent | null
```

- Os dois erros de tool carregam o agente (`resolved`): ele existe e está ativo, só não pode rodar. `agentBehind` devolve o agente de um `ok` ou de um erro de tool, e `null` nos outros casos.
- Quem só precisa da identidade (nome no aviso do controle, conversa `home`, identidade do alerta do heartbeat) usa `agentBehind`, para um agente mal configurado continuar sendo pausável e alertável.
- Na retomada de aprovação (`resolveVersion`), um erro de tool encerra o pedido pendente com o motivo no canal (`abandonPending`), como já acontecia com `versionGone`.

O `RunService` trata as três famílias de jeito diferente:

| Erro do `resolve` | O que a run faz |
|---|---|
| `agentDisabled`, `agentArchived` | não começa: sem claim, eventos continuam `pending`, log `run held ... : disabled|archived` |
| `unknownTools`, `invalidToolConfig` | `logger.error` (`agent misconfigured ...`) com o slug, a versão e os nomes, e a run segue com o agente de `agentBehind`: o `buildAgentSpec` devolve o mesmo erro, os eventos do lote viram `failed` (`configuration`, sem retry) e o recibo `failed` é gravado em `run_usage`. O modelo não é chamado |
| `agentNotFound`, `noActiveVersion` | `logger.error` e a run é pulada (comportamento atual) |

### Acesso às escritas

- `AgentRepository` continua existindo, com as leituras cruas e as escritas (`insertAgent`, `insertVersion`, `setActiveVersion`, `updateIdentity`, `setStatus`) e o retrato para o import (`snapshotForImport`, com `FOR UPDATE` na linha do agente). `nextVersionNumber` não existe mais: o número sai do retrato, dentro da transação. Só `AgentDirectory`, `AgentImportService`, `AgentLifecycleService` e `AgentToolsAudit` o injetam.
- O `AgentsModule` (`src/core/agents/agents.module.ts`) fornece o `AgentDirectory`, o `AgentImportService` e o `AgentLifecycleService` e não exporta o repositório, nem no Nest nem no `index.ts`. O `AgentToolsAudit` sobe num módulo à parte (`AgentsAuditModule`), só na app, para a conferência não rodar nos scripts.
- O `RegistriesModule` (`src/core/registries.module.ts`, global) fornece `ToolRegistry`, `EventRouter` e `ChannelRegistry` e registra as tools built-in. O `CoreModule` importa os dois; o seed, o inject e o `agent:status` também, sem subir filas nem workers.
- `ToolSlicesModule` (`src/tool-slices.module.ts`) reúne as slices que registram tools. A app, o seed e o inject importam esse módulo, então o catálogo de tools é um só. Slice nova com tool entra nele.
- ESLint: `no-restricted-imports` barra `**/agents/agent.repository` em todo arquivo fora de `src/core/agents/` (specs incluídas: teste de integração monta agente pelo `AgentImportService`).

### O que o `index.ts` exporta

`AgentDirectory`, `AgentImportService`, `AgentLifecycleService`, `scopeForAgent`, `describeAgentLookupError`, `describeAgentImportError` e os tipos `AgentIdentity`, `AgentCard`, `AgentStatus`, `AgentStatusChange`, `ResolvedAgent`, `AgentImportOutcome`, `AgentImportResult`, `AgentLookupError` e `AgentImportError`. Os tipos moram em `agents.core.ts` e `agents.errors.ts`, nunca num arquivo de serviço.

## `AgentImportService`

Arquivo: `src/core/agents/agent-import.service.ts`. Molde do `RoutineImportService`.

```ts
export type AgentImportOutcome = 'created' | 'newVersion' | 'identityUpdated' | 'unchanged';

export type AgentImportResult = Readonly<{
  slug: string;
  outcome: AgentImportOutcome;
  version: number;
  warnings: ReadonlyArray<string>;
}>;

@Injectable()
export class AgentImportService {
  importFile(raw: string, orgId: OrgId): Promise<Result<AgentImportResult, AgentImportError>>
  withoutFile(orgId: OrgId, importedSlugs: ReadonlyArray<string>): Promise<ReadonlyArray<string>>
}
```

O import não recebe `now`: nenhuma decisão dele depende do relógio.

Passos do `importFile`, tudo numa transação:

1. `parseAgentDefinition(raw)` (pura): frontmatter, `description` obrigatória, corpo não vazio.
2. `checkAgentTools(...)` contra o `ToolRegistry`. Nome desconhecido ou `tool_config` inválido é erro; agente sem `send` vira um item de `warnings`.
3. Lê o agente pelo slug e a versão ativa dele.
4. `planAgentImport(definition, orgId, existing, ids)` (pura, em `agent-definition.core.ts`) decide:

| Situação | Plano | Outcome |
|---|---|---|
| slug não existe | insere agente, versão 1 e ponteiro | `created` |
| agente `archived` | erro `agentArchived` | |
| a definição difere da versão ativa (`definitionMatchesVersion`: ficha, instruções, modelo, tools, `tool_config`, `limits`), ou o agente não tem versão ativa | insere a versão seguinte à maior que existe, move o ponteiro e atualiza a identidade | `newVersion` |
| só `display_name` ou `avatar_url` mudou | atualiza a identidade | `identityUpdated` |
| nada mudou | nada | `unchanged` |

5. O shell aplica o plano. Os IDs (`randomUUID`) nascem no shell e entram no plano por parâmetro.

- Idempotente: rodar duas vezes com o mesmo arquivo dá `unchanged` na segunda.
- Um agente `disabled` é importado normalmente; o `status` não muda.
- `limits` (fatia 8) é opcional no frontmatter e validado com schema `strict` em `agent-limits.core.ts`: chave desconhecida ou valor fora da faixa falha o import. Mudar um limite cria versão nova. A tabela das chaves e dos padrões do env está em `data-model.md` (`agent_versions`). `buildAgentSpec` entrega os limites já resolvidos (`resolveAgentLimits`, valor da versão ou padrão do env) em `AgentSpec.limits`; o `RunService` usa a mesma função para as guardas, a janela, a compactação e o teto do contexto injetado.
- `definitionMatchesVersion` compara `tool_config` por JSON com as chaves em ordem estável e `tools` sem olhar a ordem, para a ordem no YAML não criar versão (o prompt e as tools já saem em ordem de nome).
- Dois imports ao mesmo tempo do mesmo agente: o `FOR UPDATE` na linha do agente põe o segundo em fila. Na criação concorrente de um slug novo não há linha para travar: o segundo estoura o `UNIQUE (org_id, slug)` como exceção e falha inteiro (risco aceito; o seed é um comando manual).

```ts
export type AgentImportError =
  | Readonly<{ kind: 'definition'; error: DefinitionError }>
  | Readonly<{ kind: 'tools'; error: AgentToolsError }>
  | Readonly<{ kind: 'agentArchived'; slug: string }>;

export const describeAgentImportError = (error: AgentImportError): string
```

`withoutFile` devolve os slugs dos agentes `active` ou `disabled` da org que não estão em `importedSlugs`. O seed imprime `agent <slug>: aviso: existe no banco e não tem arquivo em agents/. Para aposentar: npm run agent:status -- --agent=<slug> --status=archived`. Nada é arquivado sozinho.

### `npm run seed`

- O `SeedModule` sobe o `RegistriesModule` (built-ins) e o `ToolSlicesModule`, então o catálogo é o mesmo da app. `TOOL_CATALOG` e o `seedAgent` saem do `seed.ts`.
- Ordem: org e dono → agentes (`importFile` de cada `.md`, em ordem de nome) → aviso dos sem arquivo → rotinas → memória de base.
- Um arquivo com erro não interrompe o seed: os outros agentes, as rotinas e a memória de base seguem, e no fim o comando lista os erros e sai com código 1.
- A rotina de um agente que não está `active` é pulada (`skippedInactiveAgent`); ela entra no primeiro seed depois que o agente voltar.
- As rotinas continuam validando `allowed_tools` contra as tools da versão ativa do agente (`planRoutineImport`), agora lidas pelo `AgentDirectory`.

## `buildAgentSpec`

Arquivo: `src/core/agent/agent-spec.core.ts`. Função pura, extraída do `AgentService.buildAgent`.

```ts
export type AgentSpecConfig = Readonly<{
  modelNames: ModelNames;
  readOnly: boolean;
  routineScope: RoutineScope | null;
}>;

export type AgentSpec = Readonly<{
  name: string;
  instructions: string;
  model: Readonly<{ alias: ModelAlias; name: string }>;
  tools: ReadonlyArray<ToolDefinition>;
  toolConfig: Readonly<Record<string, unknown>>;
  routineScope: RoutineScope | null;
}>;

export const buildAgentSpec = (
  resolved: ResolvedAgent,
  definitions: ReadonlyArray<ToolDefinition>,
  config: AgentSpecConfig,
): Result<AgentSpec, AgentToolsError>
```

Na ordem:

1. `checkAgentTools` seleciona e confere as tools da versão (ordem estável por nome). A função não confia que o `resolve` já conferiu: devolve `Result`.
2. `withConfigDescriptions`: a descrição de cada tool para o `tool_config` daquele agente.
3. Modo só leitura: `withoutWrites`.
4. `buildInstructions(version.instructions, toolInstructionSections(tools))`: só as seções das tools que sobraram.
5. `modelNameFor(version.model, config.modelNames)`.

O shell (`AgentService`) faz só o que tem efeito ou depende do SDK:

```ts
const spec = buildAgentSpec(resolved, this.tools.all(), { modelNames, readOnly, routineScope });
new Agent<SerializableRunContext>({
  name: spec.name,
  instructions: spec.instructions,
  model: new MeteredModel(await this.resolveModel(spec.model.alias), meter, guard),
  tools: spec.routineScope === null ? spec.tools.map((d) => d.tool) : [...withRoutineScope(spec.tools, spec.routineScope)],
});
```

- A ficha (`description`) **não** entra nas instruções do próprio agente: ela descreve o agente para os outros.
- Testes do core, sem mocks: as instruções saem byte a byte iguais para a mesma entrada e independem da ordem de `tools` no `.md` (prompt caching); o prompt só tem as seções das tools selecionadas, e perde as de escrita no modo só leitura; o modelo sai do alias; nome desconhecido e config inválida voltam como `err`.

## Ficha do agente

- Campo `description` no frontmatter de `agents/<slug>.md`, obrigatório, de 1 a 400 caracteres, numa linha: 1 a 2 frases sobre o que o agente faz e quando chamá-lo.
- Gravada em `agent_versions.description` (ver `data-model.md`): mudar a ficha cria versão.
- `AgentDirectory.listActive` devolve `AgentCard`. Recebem a lista com as fichas:
  - `routeToAgent(text, cards, defaultSlug)`: **continua escolhendo por menção ao slug ou ao nome**, depois o agente padrão. Nesta entrega a ficha só trafega;
  - o classificador de controle (`ControlService`): idem, usa slug e nome.
- A escolha pela ficha (roteador com modelo barato, §8.1 do plano) é da fase 10; a delegação e o Agent Card do A2A são da fase 11. `AgentCard` é a semente dos dois.

## Ciclo de vida

Estados e regras em `data-model.md` ("Ciclo de vida do agente"). No código:

```ts
@Injectable()
export class AgentLifecycleService {
  setStatus(orgId: OrgId, slug: string, target: AgentStatus, now: Date): Promise<Result<AgentStatusChange, AgentLookupError>>
}
```

- Único ponto que grava `agents.status`, numa transação com `FOR UPDATE` na linha do agente (o mesmo lock do import). A mudança atualiza `agents.updated_at`, que é onde começa a janela do heartbeat: reativar um agente não gera alerta das ocorrências perdidas enquanto ele estava fora. Mudar para o estado em que o agente já está devolve `ok` com `from === to` (idempotente).
- Onde o `status` é lido:

| Lugar | Regra |
|---|---|
| `AgentDirectory.listActive` | só `active` |
| `AgentDirectory.resolve` / `resolveVersion` | `agentDisabled` / `agentArchived` |
| `TimerRepository` (timers vencidos) | `agents.status = 'active'` no SQL, junto de `paused` |
| sweep da inbox | não redispara inbox de agente que não está `active` ou que não tem versão ativa |
| `ApprovalRepository.expireDue` | só expira aprovação de agente `active`: a de um agente inativo expira no primeiro sweep depois que ele volta, e aí a run retoma com a rejeição |
| `RunService.drainInbox` | resolve o agente de novo a cada lote, então arquivar no meio de uma drenagem para no lote seguinte |
| `RoutineImportService` | pula a rotina |
| `HeartbeatService` | pula rotina de agente que não está `active` (`ControlRepository.agentControls` só devolve agentes ativos) |
| `RunService.processInbox` | `run held`, sem claim |
| `npm run inject` | recusa agente que não está `active` |
| `AgentImportService` | recusa `archived` |

- Comando: `npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>`, um entrypoint `src/agent-status.ts` (primeiro import: o bootstrap de tracing), que chama o `AgentLifecycleService` e imprime `agent <slug>: <from> -> <to>`.

## Agente padrão

- `DEFAULT_AGENT_SLUG` deixa de ser exportado por `features/discord/discord.core.ts`; fica só como fallback interno do `discordConfigFromEnv` (`DISCORD_DEFAULT_AGENT` ou `ferro`), para o gateway.
- `npm run inject`: com `--agent=<slug>`, o evento vai direto para esse agente, que precisa estar `active`. Sem ele, a mensagem passa pelo mesmo caminho do gateway (`InboxService.ingestMessage`): menção ao nome, depois o `defaultAgentSlug` da config do Discord.
- `npm run seed`: a memória de base (`instructions.md`, `notes/index.md` do dono) vai para o agente de `--agent=<slug>` ou, sem ele, para o agente padrão da config.
- A escolha é a função pura `resolveAgentSlug(env, argv)` de `seed.core.ts`, usada pelos dois scripts.
- O padrão continua **global**. Padrão por conversa depende de `conversations` (fase 10). Risco registrado no `memory.md`.

## Ordem de entrega

Como foi entregue: desenho → migration e `AgentDirectory` → `AgentImportService` (já validando no `ToolRegistry`) → tools conferidas no `resolve` → `buildAgentSpec` → ciclo de vida e comando → agente padrão → ficha obrigatória e textos → docs.

A coluna `description` entrou na primeira migration e só virou obrigatória no frontmatter junto dos textos das fichas, para cada commit ficar verde.

## Fora do escopo

Registry de agentes em memória, cache do `resolve`, roteamento pela ficha, agente padrão por conversa (fase 10), agente ↔ agente e handoff (fase 11), A2A, UI de criação de agente.

## Decisões (aprovadas em 2026-11-21)

1. **`archived` é um status novo**, terceiro valor de `agents.status`. `disabled` = desligado para voltar, com o arquivo no lugar; `archived` = aposentado, sem arquivo, slug bloqueado no import. Os dois têm o mesmo efeito em runtime.
2. **`description` fica na versão** (`agent_versions.description`): mudar a ficha cria versão.
3. **Comando:** `npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>`. Um script cobre arquivar, desarquivar e desligar.
4. **Erro de tool no `resolve`:** `unknownTools` e `invalidToolConfig`. A run falha os eventos como `configuration`, sem retry.
5. **`identityUpdated`:** mudar só `display_name` ou `avatar_url` atualiza `agents` sem criar versão.
6. **Texto das fichas** de `ferro` e `arquivista`: mostrado antes de gravar.
