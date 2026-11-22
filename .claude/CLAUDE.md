# Always-on Agent PoC

PoC de um agente "always-on" baseado no artigo da Anthropic
[Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) (13/11/2026).

Decisões, estado e pendências do projeto: @memory.md

Referências e skills do projeto:
- `.claude/docs/openai-agents-sdk.md`: padrões do SDK (run, tools, needsApproval/RunState, Session, erros). Ler antes de mexer em `src/core/agent` ou em tools.
- Skill `vertical-slice`: onde colocar código e como criar uma slice.
- Skill `verify-cycle`: prova ponta a ponta dos critérios de sucesso.
- Skill `git-workflow`: commit, PR, review e merge.
- `.claude/docs/data-model.md`: schema (fonte da verdade). Ler antes de mexer em tabelas.
- `.claude/docs/glossary.md`: nomes oficiais dos conceitos.
- `.claude/docs/tools.md`: `defineTool`, `ToolRegistry`, classes de tool, branded IDs e separação de contratos e erros. Ler antes de criar ou alterar uma tool.
- `.claude/docs/memory-system.md`: sistema de memória dos agentes, com diagramas (camadas, escopos, paths, preferências no prompt de sistema, preâmbulo, tools `memory_read`, `memory_search`, `memory_write` e `session_read`, escrita otimista, extrator automático, compactação e dreaming). Ler antes de mexer em `src/core/memory`, `src/core/session` ou nas tools de memória.
- `.claude/docs/agents.md`: `AgentDirectory`, `AgentImportService`, `buildAgentSpec`, ficha do agente e ciclo de vida. Ler antes de mexer em `src/core/agents` ou em `agents/*.md`.
- `.claude/docs/coworkers-plan.md`: plano de longo prazo (multiagente, multiusuário, ambiente, fases 6 a 18).
- `.claude/prompts/fase-6.md`: prompt de implementação da fase 6 (6a, 6b e 6c).
- `.claude/prompts/fatia-7.md`: prompt de implementação da fatia 7 (automações confiáveis).
- `.claude/prompts/fatia-8.md`: prompt de implementação da fatia 8 (sessão e memória em camadas).
- `.claude/prompts/fatia-9a.md` e `.claude/prompts/fatia-9b.md`: prompts de implementação da fatia 9 (9a: observabilidade e segurança; 9b: evals).
- `.claude/prompts/refactor-tools-types.md`: prompt do refactor de base (registry, `defineTool`, built-ins, types, schemas, branded IDs e skill vertical-slice).
- `.claude/prompts/refactor-agent-directory.md`: prompt do catálogo de agentes (`AgentDirectory`, `AgentImportService`, `buildAgentSpec`, ficha e ciclo de vida). Roda depois do `refactor-tools-types.md`.
- `.claude/docs/references-review.md`: revisão de projetos de referência (Tucano, OpenBot e outros) e o que não adotar.
- Subagent `architecture-reviewer`: revisão do diff contra a arquitetura. Rodar antes de abrir PR.

Regras aplicadas por ferramenta: ESLint (`eslint.config.mjs`: boundaries, sem comentários, pure core) e hooks em `.claude/hooks/`.
- `lint-file.sh` roda após cada Edit/Write.
- `typecheck.sh` roda no Stop.
Os hooks ficam inativos até o `npm install`. Não desabilitar regras para passar o lint: corrigir o código.

Commits e PRs **sem coautoria do Claude** (`Co-Authored-By` ou "Generated with Claude Code").

## Commits e changelog

- **Todo trabalho é commitado.** Cada etapa concluída e verificada (tsc + lint + testes) gera um commit, seguindo a skill `git-workflow`.
  - Trabalhar numa branch por fatia (`feat/slice-<n>-<slug>`), nunca na `main`. Fatias com letra seguem o mesmo padrão (`feat/slice-6a-<slug>`).
- **Todo commit atualiza o `CHANGELOG.md`** no mesmo commit.
  - Formato [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/), com entradas em `## [Unreleased]` nas seções `Added`, `Changed`, `Fixed`, `Removed` e `Security`.
  - Uma linha por mudança, em português, descrevendo o efeito, não o arquivo.
- Ao fechar uma fatia, mover as entradas para `## [0.<n>.0] - AAAA-MM-DD`. A partir da fase 6, a versão sobe um minor por fatia fechada (6a = 0.6.0, 6b = 0.7.0, 6c = 0.8.0, 7 = 0.9.0, 8 = 0.10.0, 9a = 0.11.0, 9b = 0.12.0).
- Nunca commitar `.env`. Conferir `git diff --cached --name-only` antes.

## Conceito (resumo do artigo)

O agente não roda continuamente. Ele dorme e acorda para **runs** curtas:
recebe evento(s) → trabalha dentro de uma **sessão** (transcript de mensagens e tool calls)
→ grava estado → dorme. O "always-on" é a experiência, não a mecânica.

### Os 5 primitivos

1. **Event inbox**
   - Fontes (webhooks, timers, jobs, mensagens) gravam numa inbox durável. Nunca chamam o agente direto (gera runs concorrentes e perde eventos).
   - Handler HTTP responde rápido. Checagens pesadas (ex.: prompt injection) ficam na run.
   - A inbox é a fonte da verdade: após um crash, outro worker retenta.
   - Só **1 worker ativo por inbox**. Uma inbox por **agente e conversa** (`(agent_id, conversation_id)`), desde a fatia 6b.
   - Status por evento e dedupe pelo ID da origem.
   - Eventos pendentes entram em lote numa run só (várias mensagens rápidas geram uma resposta).
   - Eventos que chegam durante a run: ficam para a próxima run (padrão escolhido), entram na atual ou interrompem.
2. **Timers**
   - Follow-ups (prazos que o agente define para si) e schedules (recorrentes).
   - Ficam num store separado da inbox; a inbox guarda só trabalho pronto.
   - Scheduler acha os timers vencidos, marca follow-up como feito ou avança o schedule, e insere um evento na inbox.
3. **Memória**
   - Store durável próprio, fora do worker.
   - Guardar só o que o agente não consegue consultar de novo; senão, guardar um ponteiro.
   - Tipos: instruções do usuário (carregadas em toda run), notas do usuário (índice carregado no início, arquivos sob demanda), mensagens já enviadas (evita repetir), progresso por tarefa (permite retomar).
   - "Dreaming" (curadoria offline): entra na fatia 8, mantendo uma wiki por agente (ver `coworkers-plan.md` §8.12).
   - Contexto inicial enxuto e com cache. Antes de compactar ou trocar de sessão, salvar fatos importantes na memória.
4. **Permissões** (área de maior risco: a run usa o acesso do usuário sem supervisão)
   - Credenciais injetadas fora do agente (proxy); o agente nunca vê segredos.
   - Classificadores / guardrails bloqueiam ações perigosas.
   - **Deferred tool calls:** pausar a tool, salvar a sessão e encerrar a run. A resposta do usuário volta como evento na inbox e retoma a sessão. Enquanto isso, o worker atende outros eventos.
5. **Outbox**
   - A run termina de 3 jeitos: envia mensagem, fica em silêncio ou faz um pedido diferido.
   - Uma tool `send` simples basta; tabela + dispatcher quando precisar de ritmo ou retry.
   - Volume calibrado por evals. Começar quieto.

## Stack

- **NestJS** (TypeScript) com **Fastify** (`@nestjs/platform-fastify`, `rawBody: true` para validar a assinatura dos webhooks).
  - Não usar middlewares do Express; usar os equivalentes `@fastify/*`.
  - Bull Board: usar `@bull-board/fastify`.
- **Postgres**: inbox, timers, sessões, memória, outbox. É a fonte da verdade.
- **BullMQ + Redis**: apenas **gatilho** de runs e de timers, nunca fonte da verdade.
  - Redis com `maxmemory-policy noeviction` e AOF ligado.
- **OpenAI Agents SDK** (`@openai/agents`) com modelos OpenAI.
- **Drizzle ORM** + `pg` (SQL cru disponível para advisory locks e claims).
- **Vitest** para testes (com `unplugin-swc` por causa dos decorators do Nest).
- **Node 26** (`.nvmrc`); TS `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`.

## Canal: Discord

- Entrada pelo **Gateway** (`discord.js`, conexão WebSocket persistente), não por webhook HTTP.
  - O listener do Gateway é uma **fonte de eventos** como qualquer outra.
  - Ele só grava em `events` (`source='discord'`, `source_id` = ID da mensagem ou da interaction) e dispara o trigger.
  - Nunca chama o agente.
- Aprovações usam botões (components). A interaction precisa de resposta em até **3 s**.
  - Fluxo: `deferUpdate()` → gravar o evento `approval.decided` → o worker decide e responde depois.
- A saída passa pelo dispatcher da outbox, que usa o client do bot (`channel.send` / DM).
- Rodar o client do Gateway em **uma única instância**: duas conexões duplicam os eventos. O dedupe cobre, mas evite.
- Intents mínimos: `Guilds`, `DirectMessages`, `GuildMessages`. `MessageContent` só se ler mensagens em servidor.

## Digest (caso de uso)

- Um schedule diário (horário e timezone ficam na memória do usuário) gera o evento `timer.due` (digest). A run coleta as fontes, resume e envia pela outbox.
  - Se não houver nada relevante, a run fica em silêncio.
- Fontes, uma slice cada, com tools só de leitura:
  - **discord-source:** mensagens dos canais configurados desde o último digest (`channel.messages.fetch`, paginado). Requer o intent `MessageContent`.
  - **hn-source:** `https://hacker-news.firebaseio.com/v0/topstories.json` + `item/<id>.json`. Sem autenticação; limitar a top N com concorrência baixa.
- Memória guarda **ponteiros**, não conteúdo:
  - o cursor do último digest por fonte (último message ID por canal e timestamp do HN);
  - os IDs já reportados (`sent/recent.md`), para não repetir;
  - preferências ("menos sobre X", horário).
- A mensagem do usuário no Discord ("menos crypto", "mude para 9h") vira evento. A run atualiza as notas e o schedule.

## Regras de arquitetura

- O handler grava o evento no Postgres (`UNIQUE (agent_id, source, source_id)`) e então faz
  `queue.add('run', { agentId, conversationId }, { jobId: \`run-${agentId}-${conversationId}\` })`. O jobId fixo junta gatilhos repetidos (o BullMQ proíbe `:` em jobId).
- O gatilho leva prioridade (`runPriorityOf`): evento de pessoa e `approval.decided` = 1, recuperação (sweep e retry) = 5, timers e rotinas = 10. Um evento de pessoa sobe a prioridade do gatilho que já estava na fila para aquela conversa.
- Mensagem de pessoa passa pelo classificador de controle (fila `control`) antes de entrar numa run: regras de frase exata primeiro, depois o modelo rápido com schema, aplicado só com confiança de 0,8 ou mais e só para `stop`, `continue`, pausas e modo só leitura (retomar e sair do modo leitura só por frase exata). A run não pega eventos mais novos que uma mensagem ainda sem classificação.
- Toda tool declara uma classe (`toolClass`): `read`, `stage` ou `external`. Tudo que não é `read` conta como escrita: some no modo só leitura (salvo `send`) e pede aprovação fora do escopo da rotina.
- A lista `tools` do agente é o controle de permissão: nada é injetado sozinho, e um nome que não existe no `ToolRegistry` ou um `tool_config` inválido falha o seed e a run.
- O processor pega `pg_try_advisory_lock(hashtextextended('<agentId>:<conversationId>', 0))`, lê **todos** os eventos pendentes daquele par, executa uma run e marca os eventos.
- A mesma mensagem pode virar um evento para mais de um agente: o dedupe é por agente, e o roteamento escolhe os agentes por função pura (nome do agente no texto → agente padrão, hoje global em `DISCORD_DEFAULT_AGENT` → ignorar).
- Agentes: `agents/<slug>.md` é a fonte de autoria e o Postgres é a única fonte da verdade em runtime. Criar um agente é escrever o `.md` e rodar `npm run seed`, sem tocar em código. Não existe registry nem cache de agentes em memória, nem lista de agentes em código ou env.
  - Leitura só pelo `AgentDirectory`; escrita só pelo `AgentImportService` e pelo `AgentLifecycleService`. O ESLint barra o repositório de agentes fora de `src/core/agents/`.
  - `description` (ficha) é obrigatória e fica na versão. Quem roteia ou delega lê a ficha, nunca um `switch` por slug.
  - `status`: `active`, `disabled` ou `archived`, mudado só por `npm run agent:status`. Agente que não está `active` não roteia, não dispara timer e não roda; os eventos pendentes dele esperam. Agente nunca é apagado.
  - O agente do SDK é montado por run pela função pura `buildAgentSpec`.
- Um sweep periódico re-enfileira as inboxes com eventos pendentes antigos (defesa contra perda no Redis).
- Timers: a tabela `timers` é a fonte da verdade. Jobs atrasados / `upsertJobScheduler` do BullMQ só disparam.
  Quando um timer vence, ele **insere um evento na inbox**; nunca executa o agente direto.
- Sessão por `(agent_id, conversation_id)`, no nosso storage. Não usar estado de servidor da OpenAI (`previous_response_id`, conversations) como sessão.
- Deferred approval: tools com `needsApproval`. Interrupção → serializar `result.state` (RunState) e a `agent_version_id` na sessão
  → encerrar a run → resposta do usuário chega como evento → `RunState.fromString` → approve/reject → retomar.
- Prompt caching (OpenAI, automático para prefixos de 1024 tokens ou mais): conteúdo estável primeiro (instruções, tools), volátil no fim (memória que muda, eventos).

## Estilo de código

- **Sem comentários no código.** Nomes claros substituem comentários. Vale para `src/`, testes e arquivos de config (yml, json, Dockerfile).
  Os snippets dos docs em `.claude/` servem só como referência; não copie os comentários deles.
- **Functional core, imperative shell.**
  - **Shell:** classes do Nest (modules, controllers, processors do BullMQ, repositórios). São finas: injetam dependências e executam efeitos (DB, Redis, LLM, envio).
  - **Core:** funções puras, sem I/O, sem `Date.now()` e sem `Math.random()`. Tempo e IDs chegam por parâmetro.
    Exemplos: `batchEvents`, `nextOccurrence`, `buildPrompt`, `planOutcome`.
  - Fluxo do worker: **carregar → decidir (puro) → aplicar efeitos**.
- **Dados imutáveis:** `readonly` e `ReadonlyArray`, sem mutar argumentos.
- **Tipos discriminados** (`kind`) com `switch` exaustivo (`assertNever`).
- **Erros esperados como valor:** usar `Result<T, E>` próprio em `src/core/shared/result.ts`. Exceção fica só para bug ou falha inesperada.
- Tools: toda tool nasce de `defineTool` (`src/core/tools`), nunca de `tool()` direto. O `execute` chama funções puras, devolve `Result` e encena os efeitos no contexto da run; o shell aplica no commit.
- IDs de entidade são branded (`src/core/shared/ids.ts`); o `as <X>Id` só existe nesse arquivo. Tipo de payload sai do schema zod (`z.infer`).
- Não usar `fp-ts` nem `Effect`.

## Organização do código (vertical slice + núcleo compartilhado)

```
src/core/       inbox, worker, scheduler, session, memory, agent, outbox (infra, sem regra de feature)
src/features/   chat, followup, approval, digest, ... (cada uma: module + tools + event handlers + testes)
```

- Features registram tools, tipos de evento e canais no core (`ToolRegistry`, `EventRouter`, `ChannelRegistry`) via `onModuleInit`.
- O core não importa features. Uma feature importa só o `index.ts` de cada módulo do core.
- Tools built-in (`send`, `memory_*`) moram em `src/core/tools/builtin/`.
- Inbox, sessão e memória nunca são duplicadas dentro das slices.
- Não abstrair o core antes da 2ª ou 3ª slice.
- Entrega por fatias ponta a ponta: a 1ª fatia percorre o ciclo inteiro, mesmo de forma rudimentar.

## Fora do escopo da PoC

Proxy de credenciais (usar env vars e documentar o risco), multiusuário real, evals de volume.
