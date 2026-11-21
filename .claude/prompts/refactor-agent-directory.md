Vamos formalizar o catálogo de agentes para suportar muitos agentes: fachada de leitura `AgentDirectory`, `AgentImportService` no core, validação das tools pelo `ToolRegistry`, factory pura do agente do SDK, ficha do agente (`description`) e ciclo de vida explícito (branch `refactor/agent-directory`, sem versão nova; entradas em `## [Unreleased]`).

Pré-requisito: o refactor de `.claude/prompts/refactor-tools-types.md` mergeado na main (este prompt usa o `ToolRegistry` novo, o `select` com `Result`, os branded IDs e a API pública por `index.ts`). Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/data-model.md, .claude/docs/tools.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md, .claude/docs/coworkers-plan.md (seções 6 e as fases 10 e 11) e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: functional core / imperative shell, Result, dados imutáveis, nenhum comentário no código.

Objetivo: o Postgres continua a única fonte da verdade dos agentes em runtime, e os arquivos `agents/*.md` continuam a fonte de autoria. Criar um agente novo é escrever um `.md` e rodar `npm run seed`, sem tocar em código. Nenhuma lista de agentes ou de tools fica duplicada em código ou env. Quem roteia ou delega lê a ficha de cada agente. **Não criar registry de agentes em memória**: agente é dado versionado, e um cache por processo ficaria desatualizado depois do seed e divergiria entre réplicas.

Cada etapa termina com tsc + lint + testes (unitários e integração) passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com a coluna `description` (ficha do agente, obrigatória no frontmatter e gravada na versão, já que muda o comportamento do roteamento) e com o ciclo de vida. Hoje `agents.status` aceita `active` e `disabled`, e há `paused` e `read_only` separados (fatia 7). Proponha se arquivar é um novo valor de `status` (`archived`) ou se `disabled` já cobre; agente arquivado nunca é apagado, porque sessões, memória, `run_usage` e rotinas apontam para ele. Escrever em `.claude/docs/agents.md` a API do `AgentDirectory`, do `AgentImportService` e de `buildAgentSpec`. Me mostre os dois diffs e espere meu ok antes da migration.
3. `AgentDirectory` (leitura) no core, exportado pelo `index.ts` do módulo `agents`: `resolve`, `resolveVersion`, `listActive` e `findBySlug`, todos com branded IDs e `Result` para erro esperado. Features e outros módulos do core usam só essa fachada. As escritas do `AgentRepository` (`insertAgent`, `insertVersion`, `setActiveVersion`, `updateIdentity`, `nextVersionNumber`) deixam de ser alcançáveis fora do módulo; ajuste o boundary se preciso.
4. `AgentImportService` no core, no molde do `RoutineImportService`: parse do `.md`, validação, criação do agente ou de uma versão nova só quando a definição mudou (`definitionMatchesVersion`), troca do ponteiro ativo, tudo numa transação. O `seedAgent` sai do `seed.ts`, que passa a chamar o serviço. O import continua idempotente.
5. Validação das tools pelo registry:
   - Apagar `KNOWN_TOOL_NAMES` do `seed.ts`. O import valida contra o `ToolRegistry`, por isso o seed precisa subir os módulos das features; confira que já sobe.
   - O `resolve` também valida: se a versão ativa pede uma tool que não está registrada (saiu do código), devolve `err({ kind: 'unknownTools', ... })` e a run falha com log claro, em vez de descartar a tool calada.
   - As rotinas (`allowed_tools`) continuam validadas contra as tools do agente.
6. Factory pura do agente: extrair do `AgentService` uma função `buildAgentSpec(resolved, definitions, config)` em `*.core.ts` que devolve instruções montadas, tools selecionadas, modelo e config por tool. O shell só instancia o `Agent` do SDK com o resultado. Testes do core sem mocks: ordem estável das instruções (prompt caching), só as instruções das tools selecionadas, modelo por alias.
7. Ficha do agente:
   - `description` obrigatório no frontmatter de `agents/*.md`, com 1 a 2 frases sobre o que o agente faz e quando chamá-lo. Preencher em `ferro.md` e `arquivista.md` (me mostre o texto antes).
   - `listActive` devolve a ficha. O classificador de controle e o `routeToAgent` recebem a lista com fichas, mas o roteamento continua por menção ao nome nesta etapa: a escolha pela ficha fica para a fase 10 ou 11.
8. Ciclo de vida: aplicar o desenho da etapa 2. Agente arquivado ou desligado não aparece em `listActive`, não recebe evento novo do roteamento e não dispara rotina; eventos pendentes dele ficam como estão, sem retry. Remover um `.md` não arquiva nada sozinho: o import avisa que o agente existe no banco sem arquivo e só arquiva por um comando explícito (pergunte o nome).
9. Agente padrão: hoje `DEFAULT_AGENT_SLUG` (`ferro`) mora em `features/discord/discord.core.ts` e é usado pelo `seed.ts` e pelo `inject-event.ts`, além do `DISCORD_DEFAULT_AGENT` global. Não resolva o agente padrão por conversa (fase 10); só tire o slug fixo do seed e do inject, que passam a exigir o agente por argumento ou a usar o padrão da config, e registre o risco no memory.md.
10. Atualizar a skill vertical-slice (seção nova "Agentes": criar um agente = `.md` + seed, campos obrigatórios, ficha, ciclo de vida, nada de lista de agentes em código), o glossary.md (diretório de agentes, ficha do agente, agente arquivado) e a seção de agentes do CLAUDE.md.
11. Rodar o architecture-reviewer e o verify-cycle (checks 1 a 5 e 8, mais os da fatia 7) e corrigir o que apontarem. Prova extra: criar um terceiro agente só com um `.md` novo + `npm run seed`, sem mudar código, e ver ele responder por menção via `npm run inject`; depois arquivá-lo e ver que o roteamento o ignora. Apagar o agente de teste no fim, se não for útil. Atualizar o log e os riscos em .claude/memory.md, commit final e push. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial: `archived` como status novo ou não, o texto das fichas, o comando de arquivar, e se a `description` vai na versão ou na identidade do agente.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: registry de agentes em memória, cache do `resolve` (só se uma medição pedir, e então com chave `agent_version_id`), roteamento pela ficha, agente padrão por conversa (fase 10), agente ↔ agente e handoff (fase 11), A2A, UI de criação de agente.
