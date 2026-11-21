Vamos fazer um refactor de base: evoluir o registry de tools, criar a factory `defineTool`, mover as tools built-in para o core, separar types, schemas e erros, introduzir branded IDs e registrar essas regras na skill vertical-slice (branch `refactor/tools-and-types`, sem versão nova; entradas em `## [Unreleased]`).

Pré-requisito: a fatia 7 mergeada na main. Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md (riscos conhecidos), .claude/docs/openai-agents-sdk.md, .claude/docs/data-model.md, .claude/docs/glossary.md, .claude/prompts/fatia-9a.md (classes de tool e decisão de aprovação) e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: functional core / imperative shell, Result, dados imutáveis, nenhum comentário no código.

Objetivo: toda tool nasce de uma factory única, que injeta o contexto da run, converte `Result` em `toolFailure`, corta a saída e carrega os metadados (classe, aprovação, descrição da aprovação). O core não conhece nome de tool de feature. Um nome de tool errado na definição de agente falha no load. IDs de entidades diferentes não se misturam em tempo de compilação. **Sem mudança de comportamento para o usuário**, salvo onde a etapa diz o contrário.

Cada etapa termina com tsc + lint + testes (unitários e integração) passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro, sem código: escrever em `.claude/docs/tools.md` os tipos `ToolSpec`, `ToolDefinition` e `ToolClass`, a assinatura de `defineTool`, a nova API do `ToolRegistry`, a lista de branded IDs e onde fica cada arquivo novo. Me mostre e espere meu ok.
3. Imports só de tipo: ligar `verbatimModuleSyntax` no tsconfig e `@typescript-eslint/consistent-type-imports` no ESLint. Corrigir com `--fix`. Se o build com SWC ou o Nest quebrar (decorator metadata precisa de import de valor), pare e me avise antes de contornar.
4. Schema como fonte do tipo: nos `z.object` de `src/` que têm tipo escrito à mão ao lado (ex.: `pendingStateSchema` e `PendingState` em `worker.core.ts`), derivar o tipo com `Readonly<z.infer<typeof schema>>` e apagar o tipo manual. Schema e tipo ficam no mesmo arquivo.
5. Branded IDs em `src/core/shared/ids.ts`: `AgentId`, `ConversationId`, `RunId`, `PersonId`, `OrgId`, `EventId`, `SessionId`, `ApprovalId`, `TimerId`, `RoutineId` e `AgentVersionId` (confirme a lista na etapa 2).
   - Cada um com um construtor (`agentIdOf(value: string): AgentId`). O `as` para o brand só existe em `ids.ts`; uma regra `no-restricted-syntax` barra `as <X>Id` fora dele.
   - A marca é aplicada na fronteira: repositórios (linha do banco → domínio), gateway do Discord, `uuidv5`, `randomUUID` e payloads validados por zod (`.brand()` ou construtor).
   - `InboxKey`, `EventScope`, `RunScope`, o lock e a fila passam a usar os brands.
6. Separar contratos e erros:
   - Tipos que atravessam a fronteira core → feature vão para `<módulo>.types.ts` (já existe `inbox.types.ts`): contratos de tool, `EventHandler`, `EventInput`, `ChannelSender`, `Delivery`, `DeliveryError`. Tipo usado só dentro do módulo fica junto do código.
   - Erros discriminados e suas funções `describe…Error` vão para `<módulo>.errors.ts`. Ex.: `describeInputError` sai do `run.service.ts` para o módulo da inbox.
   - Repositórios mapeiam a linha do Drizzle (`$inferSelect`) para o tipo de domínio; o core puro nunca importa tipo de tabela.
   - `tool.registry.ts` deixa de importar a classe `AgentRunContext`: o contrato do contexto vira tipo em arquivo próprio.
7. API pública por módulo do core: cada módulo usado por features ganha um `index.ts` que reexporta só o contrato. Ajustar o `eslint-plugin-boundaries` para que `src/features/**` importe apenas `src/core/*/index.ts`. Confira na doc do plugin (7.4) como expressar isso. Onde uma feature hoje usa repositório do core direto (o gateway do Discord usa `AgentRepository`, `ApprovalRepository` e `OrgRepository`), criar uma fachada no core (ex.: `InboxService.ingestMessage`, `recordApprovalDecision`) em vez de exportar o repositório.
8. Factory `defineTool` em `src/core/tools/define-tool.ts`:
   - recebe `name`, `description`, `instructions`, `parameters` (zod), `toolClass` (`read` | `stage` | `external`, confirme na etapa 2), `approval` (`never` | `always` | função pura do input), `describeApproval` opcional e `execute: (input, context) => Promise<Result<string, string>>`;
   - devolve uma `ToolDefinition` com a spec e a tool do SDK pronta;
   - o `execute` gerado resolve o contexto (sem `NO_CONTEXT` nas tools), converte `err` em `toolFailure(...)` (fecha o risco da trava de 8 erros seguidos no memory.md), aplica o corte de saída da 6c e repassa a config da tool para o agente;
   - `runtimeOf` passa a aceitar uma única forma de contexto.
   - Helper de teste `runTool(definition, input, context)` em `src/testing/`, sem passar pelo SDK.
9. Registry:
   - `ToolRegistry` guarda `ToolDefinition`, não `Tool` do SDK.
   - `select(names)` devolve `Result` com os nomes desconhecidos. A definição de agente é validada no load e no `npm run seed`; nome desconhecido falha com mensagem clara. Agente sem `send` gera aviso no log.
   - Duplicata dá `throw` nos três registries (`ChannelRegistry` hoje sobrescreve calado).
   - O prompt monta as instruções só das tools selecionadas.
   - `describeApprovalRequest` em `approval.core.ts` deixa de ter `switch` por nome de tool: usa o `describeApproval` da definição, com o JSON como fallback.
10. Migrar as 9 tools para `defineTool`, sem mudar o comportamento. Os testes existentes passam sem mudar asserções; só ajustes de tipo e de chamada.
11. Built-ins: `send`, `memory_read`, `memory_list` e `memory_write` dão suporte a primitivos do core (outbox e memória). Mover para `src/core/tools/builtin/`, registrados pelo `CoreModule`. Continuam declarados explicitamente no `agents/*.md` (a lista é o controle de permissão; nada é injetado sozinho). O `describeMessage` do `message.received` fica na slice `chat`. Se uma slice ficar vazia, remova-a.
12. Config por agente: a factory entrega ao `execute` o trecho de `agent_versions.tool_config` daquela tool. O `webhook_post` passa a aceitar só os webhooks listados na config do agente. Isso **muda comportamento** e fecha o risco do memory.md: pergunte o formato da config antes de implementar.
13. Skill vertical-slice (`.claude/skills/vertical-slice/SKILL.md`): reescrever para refletir o código real.
    - Estrutura atual da slice (`<slice>.module.ts`, `.tools.ts`, `.prompt.ts`, `.core.ts`, `.types.ts`, `.errors.ts`) e o exemplo de `onModuleInit` com a API nova do registry (o exemplo atual de `followup` e `tools.register(a, b)` está desatualizado).
    - Regras novas: toda tool nasce de `defineTool`, nunca de `tool()` direto; tipo derivado do schema zod; branded IDs aplicados na fronteira; feature importa só o `index.ts` do módulo do core; tipo de tabela não sai do repositório; built-in mora no core e é declarado no agente; `describeApproval` na definição da tool.
    - Anti-patterns novos: `tool()` direto, tipo escrito à mão ao lado do schema, `string` crua para ID, `as <X>Id` fora de `ids.ts`, import de arquivo interno do core, `switch` por nome de tool no core.
    - Procedimento "criar uma tool" passo a passo, com teste via `runTool`.
    - Atualizar também `.claude/docs/openai-agents-sdk.md` (seção de tools), o `glossary.md` (tool built-in, definição de tool, classe de tool) e a linha "Tools do Agents SDK" do `CLAUDE.md`.
14. Rodar o architecture-reviewer e o verify-cycle (checks 1 a 5 e 8, mais os que a fatia 7 acrescentou) e corrigir o que apontarem. Atualizar o log e os riscos resolvidos em .claude/memory.md, commit final e push. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial: a lista final de branded IDs, os valores de `ToolClass`, o formato de `tool_config`, se agente sem `send` é aviso ou erro, e o caminho dos arquivos novos.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: quebrar o `RunService`, mover os planos de timer (`planFollowup` e afins) para a slice `timers`, o comando `continue` fora do core e a decisão de aprovação da fatia 9a (aqui só entram os metadados que ela vai usar).
