# Memória do projeto

Decisões, estado e pendências. Atualizar a cada sessão de trabalho.

## Decisões (2026-11-15)

- Arquitetura segue o artigo "Building always-on agents" (ver `CLAUDE.md`).
- Backend: NestJS + TypeScript.
- Fila: BullMQ só como gatilho. Postgres é a fonte da verdade da inbox, dos timers, das sessões, da memória e da outbox.
- LLM: OpenAI, via OpenAI Agents SDK (`@openai/agents`).
  - Descartados: Agno (Python, não roda no Nest) e Vercel AI SDK.
  - Motivo da escolha: human-in-the-loop nativo (`needsApproval` + RunState serializável), que se encaixa no deferred tool call do artigo.
- Código: vertical slices em `src/features/*` + núcleo compartilhado em `src/core/*`.
- Entrega: fatias ponta a ponta.
- HTTP: Fastify como adapter do Nest (decidido em 2026-11-15, mesmo com ganho de performance pequeno na PoC).
- Código sem comentários (preferência do usuário).
- Drizzle (ORM), Vitest (testes), Node 26 (já instalado localmente).
- Commits e PRs sem coautoria do Claude (preferência do usuário).
- Tudo commitado por etapa verificada, numa branch por fatia; todo commit atualiza o `CHANGELOG.md` (Keep a Changelog).
- Regras aplicadas por ESLint + hooks (lint por arquivo, tsc no Stop).
- Estilo funcional: functional core, imperative shell; `Result` próprio; dados imutáveis; sem `fp-ts`/`Effect`.
- 2026-11-20: dreaming e wiki por agente adotados na fatia 8 (saem do fora de escopo), a partir do artigo "The components of agent memory".
- 2026-11-20: fatia 9 de observabilidade, evals e segurança criada a partir de quatro artigos da Anthropic; evals de volume saem do fora de escopo quando a fatia 9 for implementada.
- Ambiente local: `docker-compose.yml` só com Postgres 17 + Redis 7.4 (AOF ligado, `noeviction`).
  O NestJS roda no host (`npm run start:dev`) para ter hot reload e debug.
  Containerizar a app só depois da fatia 1, se for para o Railway ou precisar de mais réplicas.

## Em aberto

- [x] Caso de uso: **digest diário**. Um schedule lê as fontes e manda o resumo; o usuário ajusta preferências por mensagem.
  - Fontes ainda a definir.
- [x] Canal: **Discord**, usando o bot que o usuário já tem.
  - Entrada pelo Gateway (discord.js).
  - Aprovações por botões.
- [x] Modelos em dois níveis via env (conferidos na doc da OpenAI em 2026-11-15):
  - `OPENAI_MODEL_FAST=gpt-6-luna` ($0.10/$0.50 por MTok);
  - `OPENAI_MODEL_STRONG=gpt-6.1-sol` ($2/$10 por MTok);
  - `gpt-6-astra` ($10/$50 por MTok) só se a qualidade exigir.
- [x] Fontes do digest: **Discord** (canais escolhidos, últimas 24h) + **Hacker News**.
  - Fontes futuras: GitHub, Google Calendar, cotações.
- [x] Canais do Discord a resumir: configurados no `.env` em `DISCORD_GUILD_ID` e `DISCORD_DIGEST_CHANNEL_IDS` (separados por vírgula).
  - Seed inicial. Depois, a lista de canais vai para a memória do usuário, editável por mensagem.
- [x] Usuário do Discord: `user_id = uuidv5(discordUserId)`. Só mensagens de `DISCORD_OWNER_ID` viram evento (DM ou menção ao bot). A resposta vai para o mesmo canal.
- [x] `DISCORD_BOT_TOKEN`, `DISCORD_OWNER_ID` e `OPENAI_API_KEY` no `.env` local.
  - DM do usuário para o bot pode ser barrada pelo Discord; menção no servidor funciona. Habilitar o intent `MessageContent` no Developer Portal.
- [x] Remote: https://github.com/athospugliese/always-on-agent, branch `main`.
- [x] eslint-plugin-boundaries 7.4: regra `boundaries/dependencies` com `policies`; feature só importa a própria via `captured: { feature: '{{ from.element.captured.feature }}' }`. Precisa de `import/resolver` com `.ts`.
- TypeScript 6.0.x: typescript-eslint 8.72 não suporta TS 7. `tsx` descartado (esbuild não emite decorator metadata); dev usa `nest start -b swc`.
- [ ] Deploy futuro: Railway ou outro (ambiente local já decidido).

- [x] Evolução para espaço de AI coworkers: plano em `.claude/docs/coworkers-plan.md` (fases 6 a 18).
  - 2026-11-20: inbox e lock por `(agent_id, conversation_id)`; bot único do Discord com nome e avatar por agente via webhook por canal (DM sai com a identidade do bot).
  - Em aberto: se a PoC vira produto (muda o fora de escopo do `CLAUDE.md`), UI, hospedagem, cofre de credenciais.

## Riscos conhecidos

- Canal `discord-agent` é at-least-once: a rota de webhook do Discord não aceita `nonce`/`enforce_nonce`, então um crash entre o POST e o `markSent` repete a mensagem. Exatamente-uma-vez só no canal `discord` (DM e fallback).
- `writeScopeFor` grava no escopo `person` sempre que a run tem pessoa. Uma preferência aprendida no chat não é lida nas runs de timer da mesma conversa (`person_id` nulo lê só org e agente). Resolver junto com o digest.
- Lote com duas pessoas na mesma conversa lê e escreve na memória da primeira. Só vale a partir do multiusuário real (fase 14).
- Tracing do SDK: mitigado em 2026-11-21. O `@openai/agents` envia traces à OpenAI por padrão, com conteúdo (`traceIncludeSensitiveData ?? true`), salvo `NODE_ENV=test` ou `OPENAI_AGENTS_DISABLE_TRACING=1`. `src/core/agent/tracing-bootstrap.ts` remove os processadores (`setTraceProcessors([])`) e chama `setTracingDisabled(true)`; é o primeiro import de `main.ts`, `inject-event.ts` e `seed.ts`. O teste do bootstrap roda um processo filho com `NODE_ENV=production` e confere o tracing ligado sem o bootstrap e desligado com ele. `src/entrypoints.spec.ts` falha se um arquivo de `src/` que não seja spec, core ou module deixar de importar o bootstrap na primeira linha. Sem traces até a fatia 9a, que registra explicitamente um processador que grava no Postgres.
- Orçamento mensal (6c): cada run lê o gasto do mês uma vez, no início. Com `RUN_CONCURRENCY` 5, conversas paralelas do mesmo agente podem passar do teto juntas, e o aviso de 80% pode sair duas vezes ou nenhuma.
- Run morta no meio (`kill -9`) não grava recibo em `run_usage`: os tokens já gastos ficam fora do mensal.
- Recibo ignora gravação de cache e preço de contexto longo (acima de 272 mil tokens), que o uso do SDK não separa.
- Trava anti-loop conta só as chamadas feitas na run atual (por `callId`). Um loop que atravessa aprovações (uma chamada por run) não é visto.
- Os comandos de controle (`continue`, `pare`, pausas, modo leitura) são lidos do `payload.text` do `message.received`, que é tipo do core. Se uma slice nova trouxer mensagens com outro formato, os comandos dela não são reconhecidos.
- Comandos globais ("pausar tudo", "modo leitura" sem agente) não conferem se quem mandou é o dono da org. Hoje só o `DISCORD_OWNER_ID` gera evento; vira risco real no multiusuário (fase 14).
- O custo do classificador de controle com modelo não entra em `run_usage` nem no orçamento mensal. É uma chamada curta ao modelo rápido por mensagem que as regras não reconhecem.
- `notify_on_failure` e `carries_effects` valem para o lote inteiro de drafts de uma run, não por mensagem.
- A janela do heartbeat começa na última mudança do agente (`agents.updated_at`), que também muda por motivos que não são controle. O erro é para o lado de alertar menos.
- O fuso da pessoa vem do `profile.md` no escopo `person`, que é o par (pessoa, agente). Mudar o fuso com um agente não muda com os outros até existir memória de pessoa sem agente (fase 14).
- Ferrobô declara `webhook_post` com `tool_config: {}`: desde o refactor de tools ele não posta em webhook nenhum, até o `agents/ferro.md` listar os nomes em `tool_config.webhook_post.webhooks` e o seed rodar.
- `webhook_post` pede aprovação antes de conferir a lista do agente (a política de aprovação é função pura da entrada). Um nome fora da lista é aprovado e depois recusado pela tool. A descrição da tool lista os nomes válidos.
- Um nome de tool que não existe no `ToolRegistry` (tool removida do código sem novo seed) falha a run como `configuration`, sem aviso à pessoa: só o log da run e o `logger.error` da conferência na subida da app.
- `toolConfigOf` e `RunScope.toolConfig` estão no contrato que a tool recebe: uma tool consegue ler o trecho de config de outra. A config leva nomes, nunca segredos.
- `planDeferral` usa `<callId>-approval` como ID quando faltam IDs gerados, marcado como `ApprovalId` sem ser UUID. Hoje o `RunService` sempre gera um ID por pedido.
- Gatilho de run: um teste de integração falhou uma vez porque o `approval.decided` chegou no mesmo segundo em que a run anterior da conversa terminava, e nenhuma run começou até o sweep. Hipótese não provada: o `jobId` fixo faz o BullMQ descartar o gatilho enquanto o job anterior ainda está ativo. O sweep (30 s) cobre. Voltou a acontecer na verificação final (2 testes de retomada de aprovação com timeout de 20 s, 40/40 no rerun). O gatilho e o processor só mudaram em tipo no refactor, então a janela já existia na `main`; pode deixar o CI instável.
- `message.received` tem três contratos (escritor do Discord, leitor do chat, leitores de controle) e segue sem schema único: unificar apertaria pelo menos um parse.
- Run de `outbox.failed` entra com `person_id` nulo e não carrega a memória da pessoa: a resposta à falha ignora o `instructions.md` dela. Mesmo risco do `writeScopeFor`, visto no verify-cycle.
- Run parada por "pare" grava recibo com `model_calls = 0` e custo zero, mesmo com uma chamada ao modelo em andamento.
- O banco `agent_test` acumula orgs de runs interrompidas da suíte; `defaultOrg()` pode não devolver a org do teste.
- Agente padrão continua global: `DISCORD_DEFAULT_AGENT`, com `ferro` como fallback dentro da config do Discord. Sem um agente ativo com esse slug, mensagem sem menção é ignorada, o `npm run inject` sem `--agent` falha e o `npm run seed` pula a memória de base. O seed e o inject leem o padrão da config de uma slice (`parseDiscordConfig`). Padrão por conversa só na fase 10.
- Follow-ups vencidos enquanto o agente estava `disabled` ou `archived` disparam todos ao reativar, com qualquer atraso. Só o schedule tem política de ocorrência perdida (pular).
- Arquivar um agente entre o `resolve` da run e o `resolveVersion` da retomada encerra a aprovação pendente com aviso no canal, em vez de segurar. Janela de milissegundos.
- Dois `npm run seed` ao mesmo tempo criando o mesmo slug novo: o segundo falha com a exceção do `UNIQUE (org_id, slug)`, não com erro descrito.
- O `status` do agente só muda pelo `npm run agent:status`, que precisa de acesso ao banco: não há comando por mensagem para desligar ou arquivar.
- Versões de agente criadas antes da migration `0014` têm ficha vazia. Uma aprovação pendente presa a uma delas retoma normalmente; só a listagem (`listActive`) lê a ficha, e ela vem da versão ativa.

- Checkpoint (fatia 8): o SDK 0.22 só chama `addItems` no fim da run, então o checkpoint é gravado no `callModelInputFilter`. Uma versão nova do SDK que mude esse ponto pode duplicar itens; o teste de integração do checkpoint pega.
- Run que falha de vez ou é parada deixa na sessão os itens de checkpoint (o evento e as leituras) sem marca de que a run não terminou.
- A compactação grava `notes/fatos.md` no escopo `agent`, mesmo vindo de conversa com pessoa: os fatos de uma pessoa ficam visíveis para o agente com qualquer pessoa. Mesmo risco do `writeScopeFor`; resolver na fase 14.
- Escritas `after_delivery` aplicadas pelo dispatcher não gravam `memory.sources`, e um descarte por versão só aparece no log (`stale=<n>`), sem o path no recibo.
- Numa passada de dreaming, a evidência escrita como "itens N" vira `sources` com a sessão do dreaming; só `session:<id>#<seq>` no frontmatter aponta para a sessão certa.
- `wiki/index.md` é escrito pelo dreaming a partir de transcripts de várias conversas. Hoje só o link entra no contexto injetado; se um dia o conteúdo entrar, validar o formato antes.
- A escolha do modelo `strong` no dreaming está em dois lugares (`AgentService.buildAgent` e o medidor do `RunService`).
- Decisão do usuário (2026-11-22): a memória da pessoa vence o corpo do agente. Regra na seção "Regras de todo agente" e na seção `## Preferências` do fim do prompt de sistema.
- O `instructions.md` da pessoa é gravado sem aprovação e sem aviso (pelo agente, só com mensagem da pessoa no lote e fora de rotina, e pelo extrator). Um texto de terceiros colado pela pessoa pode virar preferência dela com aquele agente.
- O extrator só acrescenta linhas ao `instructions.md`: sem consolidação, o arquivo cresce, o índice some do preâmbulo (as preferências reservam o teto antes) e acima de 20 000 caracteres a extração é recusada só no log.
- Extração e compactação com o mensal estourado (run liberada por `continue`) fazem retry até falhar. Modo só leitura ligado entre o commit e a extração descarta a extração.
- O extrator (`memory.extract`) custa uma chamada ao modelo rápido por run com mensagem de pessoa, mesmo sem nada para gravar, e não vê a resposta do agente: um "sim" a uma pergunta do agente não vira preferência.
- `notes/propostas.md` (dreaming) fica no escopo `agent`: a preferência de uma pessoa fica visível nas conversas do agente com qualquer pessoa (mesmo risco da compactação, fase 14), e ninguém lê sozinho.

## Roadmap de fatias

1. [x] Inbox + worker + agente respondendo mensagem via `send` (ciclo básico). Fechada em 2026-11-15 (v0.1.0).
2. [x] Memória: instruções e notas carregadas no início da run. Fechada em 2026-11-15 (v0.2.0).
3. [x] Timers: follow-up e schedule. Fechada em 2026-11-15 (v0.3.0).
4. [x] Deferred approval: pausar, aprovar pelo canal, retomar. Fechada em 2026-11-15 (v0.4.0).
5. [x] Robustez: matar o worker no meio da run → retry sem duplicar. Fechada em 2026-11-15 (v0.5.0).
6a. [x] Base de engenharia: CI, banco de teste separado, seeds. Fechada em 2026-11-20 (v0.6.0).
6b. [x] Agentes como entidade: migration com org, pessoa e agente padrão, lock por agente e conversa, tools por agente. Fechada em 2026-11-20 (v0.7.0).
6c. [x] Guardas de run: uso, orçamento, anti-loop, corte de resultado de tool, prioridade para pessoas. Fechada em 2026-11-21 (v0.8.0).
7. [x] Automações confiáveis: rotina em arquivo, fuso da pessoa, tetos visíveis, efeito só após a entrega, heartbeat (v0.9.0). Fechada em 2026-11-21. Prompt: `.claude/prompts/fatia-7.md`.
R. [x] Refactor de base de tools e tipos: `defineTool`, registry de definições, built-ins no core, `tool_config` por agente, branded IDs, contratos e erros por módulo, `index.ts` por módulo do core. Sem versão; entradas em `[Unreleased]`. Fechado em 2026-11-21. Prompt: `.claude/prompts/refactor-tools-types.md`. Desenho: `.claude/docs/tools.md`.
R2. [x] Catálogo de agentes: `AgentDirectory`, `AgentImportService`, `buildAgentSpec`, ficha do agente e ciclo de vida com `archived`. Sem versão; entradas em `[Unreleased]`. Fechado em 2026-11-21. Prompt: `.claude/prompts/refactor-agent-directory.md`. Desenho: `.claude/docs/agents.md`.
8. [x] Sessão e memória em camadas: compactação reversível, releitura e busca, checkpoint por turno, tempo até a primeira resposta, contexto injetado com teto, wiki por agente mantida por dreaming (v0.10.0). Fechada em 2026-11-21. Prompt: `.claude/prompts/fatia-8.md`.
9a. [ ] Observabilidade e segurança: spans do SDK no Postgres, linha do tempo e replay de run, métricas e alertas, feedback, classes de tool, decisão de aprovação, limites de ambiente (v0.11.0). Prompt: `.claude/prompts/fatia-9a.md`.
9b. [ ] Evals: runner com casos versionados, juiz calibrado, portão de promoção, revisão semanal (v0.12.0). Prompt: `.claude/prompts/fatia-9b.md`.
10 a 12. [ ] Conversas, agente ↔ agente, digest multiagente (ver `coworkers-plan.md` §6).

Prompt de implementação da fase 6: `.claude/prompts/fase-6.md`.
O digest com um agente só (hn-source) foi adiado em 2026-11-20 para depois da fase 6.

## Critério de sucesso

Sobreviver a restart sem perder eventos, retomar tarefa entre sessões, respeitar uma preferência aprendida
e esperar aprovação antes de uma ação de escrita.

## Log

- 2026-11-15: projeto criado; só documentação, sem código ainda.
- 2026-11-15: fatia 1 fechada (branch `feat/slice-1-basic-cycle`, v0.1.0).
  - verify-cycle: checks 1-5 e 9 PASS; 6-8 SKIP. Teste feito via `npm run inject`, porque o Discord estava desabilitado (faltava `DISCORD_BOT_TOKEN` ou `DISCORD_OWNER_ID` no `.env`).
  - Decisões: run atômica (sessão + outbox + eventos numa transação); trigger com delay de 1 s como janela de lote; jobId `run-<userId>`; lease na outbox; `lockDuration` de 10 s nos workers BullMQ.
  - Pendente: entrega real no Discord (token novo + `DISCORD_OWNER_ID` no `.env`); `npm run test:integration` não pode rodar com a app no ar (compartilham a fila).
  - Achados da revisão adiados: `lockDuration` (o BullMQ renova o lock sozinho), config do Discord via `APP_CONFIG`, `openFor` ao entrar `awaiting_approval` (fatia 4).
- 2026-11-15: ciclo confirmado no Discord real: menção `@Ferrobô tester` → run → resposta no mesmo canal.
- 2026-11-15: fatia 2 fechada (branch `feat/slice-2-memory`, v0.2.0).
  - Check 7 (memória) PASS no Discord real: "sempre responda em inglês" foi gravado em `instructions.md` e respeitado depois do restart.
  - O agente grava `instructions.md` e `notes/<nome>.md` (decisão do usuário). Escritas em buffer, commitadas na transação da run. O preâmbulo não é gravado na sessão.
  - Menção ao cargo gerenciado do bot chega sem texto quando falta o intent `MessageContent`. Recomendado ativar o intent no Developer Portal (o digest vai precisar).
- 2026-11-15: fatia 3 fechada (branch `feat/slice-3-timers`, v0.3.0).
  - Check 6 PASS no Discord real: "me lembre de beber água daqui a 2 minutos" criou o follow-up, que disparou na hora (`timer.due` → run → "Reminder: drink some water! 💧") e ficou `done`.
  - RRULE via lib `rrule`, sem DTSTART/TZID, exigindo BYHOUR/BYMINUTE. Conversão de wall time com `Intl`, cobrindo gap e sobreposição de DST.
  - Disparo: job atrasado `tick-<id>-<dueMs>` na hora certa + tick periódico de 15 s. O schedule pula ocorrências perdidas em downtime.
- 2026-11-15: fatia 4 (deferred approval) no PR #1, mergeado na `main` com merge commit, junto com as fatias 1 a 3. Fechamento v0.4.0 em `chore/slice-4-close`.
  - Check 8 PASS no Discord real: pedido para alterar `instructions.md` → botões → clique em Aprovar → a run retomou em 1 s e gravou a memória.
  - Aprovação exigida em `webhook_post`, `memory_write` em `instructions.md` e `timer_schedule`. Expira em 24 h, e expirada vale como rejeição.
  - Durante `awaiting_approval`, só `approval.decided` é processado; o resto espera.
  - `QUEUE_PREFIX` separa as filas do teste e da app. Banco ainda compartilhado.
  - Pendente: `DISCORD_WEBHOOKS` no `.env` para testar `webhook_post` de verdade; fatia 5 (robustez) e digest.
- 2026-11-15: fatia 5 fechada (branch `feat/slice-5-robustness`, v0.5.0). Roadmap 1 a 5 completo.
  - `kill -9` real no meio da run: reprocessado em 16 s, 1 mensagem enviada.
  - Nonce do Discord por linha da outbox, lease de 45 s com fencing por `attempts`, teto de tentativas também em exceções.
  - Testes de integração: retomada com falha do modelo faz retry e executa a ação 1 vez; órfão recuperado pelo sweep.
  - Próximo: digest (discord-source + hn-source + schedule diário, timezone na memória). Requer o intent `MessageContent`.
- 2026-11-20: fatia 6a fechada (branch `feat/slice-6a-engineering-base`, v0.6.0).
  - Banco de teste `agent_test`, separado do banco da app. O container cria na primeira subida (`docker/postgres/init/`); em volume já existente, quem cria é a preparação da suíte, que também aplica as migrations. A suíte recusa qualquer banco cujo nome não termine em `_test`, e a guarda roda tanto na carga da configuração quanto no setup.
  - Com banco e `QUEUE_PREFIX` próprios, `npm run test:integration` passou 9/9 **com `npm run start:dev` no ar e o bot conectado ao Discord**: a app fez 0 runs e 0 erros durante a suíte, e o banco dela ficou intacto. Resolve a pendência da fatia 1.
  - `npm test` roda só os unitários (85). Configuração de integração separada em `vitest.integration.config.mts`.
  - `npm run seed` idempotente: garante `instructions.md` e `notes/index.md` do dono com `onConflictDoNothing`, sem sobrescrever (preservou o "sempre responda em inglês" gravado na fatia 2). Org, pessoa e agentes entram na 6b.
  - CI em `.github/workflows/ci.yml`: lint, typecheck, unitários, integração (Postgres 17 + Redis 7.4 como services) e build, com o Node do `.nvmrc` e sem segredo nenhum. Só executa de verdade quando o PR abre.
  - Boundaries: specs ganharam a categoria `test` (`boundaries/files`) para usar `src/testing` sem liberar esse acesso ao código de produção. Verificado por probe: core de produção importando `testing` falha o lint; spec passa.
  - architecture-reviewer: nenhum invariante quebrado. 6 dos 8 achados corrigidos. Recusados: reusar `MemoryRepository` no seed (o `upsert` dele sobrescreve, e o seed não pode) e fazer `npm run seed` buildar sozinho (segue o padrão do `npm run inject`).
- 2026-11-20: fatia 6b fechada (branch `feat/slice-6b-agents`, v0.7.0).
  - Base da branch: `docs/coworkers-plan`, porque o prompt da fase 6 não existia na `main` (escolha do usuário).
  - Schema aprovado antes da migration. Decisões tomadas fora dos docs: `conversation_id` = `uuidv5('discord:channel:<id>')` sem FK até a fase 10; escopo `person` da memória é o par (pessoa, agente), com `UNIQUE NULLS NOT DISTINCT`; ponteiro da versão ativa em `agent_active_versions` (evita FK circular e mantém versões imutáveis); `model` por alias (`fast`/`strong`) resolvido por run.
  - Migration em 4 passos: colunas nulas → backfill → `NOT NULL` + troca de índices → remoção do `user_id`. O passo 3 veio depois do core, senão quebraria o código do passo anterior. Backfill validado nos dados reais: `people.id` herda o antigo `user_id`, e o `instructions.md` da fatia 2 foi preservado.
  - O backfill não tinha o canal nas linhas antigas (`sessions` nunca guardou canal), então apontou tudo para a conversa própria do agente; a sessão legada foi fechada por migration.
  - Definição de agente em **Markdown com frontmatter** (`agents/<slug>.md`), não YAML puro: o prompt é o corpo do arquivo, sem indentação nem escape, e diffa linha a linha em PR. Custou a dep `yaml`.
  - Agentes de exemplo: `ferro` (9 tools) e `arquivista` (só `send` + memória, sem timers).
  - Prova real no Discord, no mesmo canal: Arquivista respondeu em português com a identidade dele; Ferrobô respondeu em inglês (o `instructions.md` da fatia 2, só na memória dele) e **não viu** a nota do Arquivista. Duas sessões na mesma `conversation_id`, uma por agente. Aprovação pedida e aprovada pelos botões **dentro da mensagem de webhook**, com retomada em `version=1`.
  - architecture-reviewer: 16 achados, nenhum invariante do núcleo quebrado. 12 corrigidos, 2 documentados como risco aceito, 2 recusados (reescrever migration já aplicada; agente padrão por canal, que depende de `conversations` na fase 10).
  - Achado que virou bug real: `this.worker` não existe no `onModuleInit` do processor. A concorrência do worker é configurada no `onApplicationBootstrap`. Sem `RUN_CONCURRENCY`, o BullMQ rodava 1 run por vez e as conversas em paralelo não aconteciam.
- 2026-11-21: 6a, 6b, plano das fatias 7 a 9b e correção de tracing mergeados na `main` (PRs #5 a #9). O CI de push na `main` falhou por um teste instável que as runs em paralelo da 6b expuseram; corrigido no PR #8.
- 2026-11-21: fatia 6c fechada (branch `feat/slice-6c-run-guards`, v0.8.0).
  - Decisões do usuário: teto de US$ 0,25 por resposta e US$ 10 por mês por agente (env, iguais para todos até a fase 8); "até 2 liberações automáticas" = a run segue sozinha 2 vezes com aviso e pausa na 3ª; mensal estourado pausa cada run nova, e `continue` libera uma.
  - Preço de cache conferido na página de preços da OpenAI em 2026-11-21: luna 0,10 / 0,01 / 0,50 e sol 2,00 / 0,10 / 10,00 por MTok (entrada, cache, saída).
  - Desenho: um `MeteredModel` embrulha o modelo de cada run e consulta o `RunGuard` antes de cada chamada. Parar = devolver uma resposta sintética com uma nota, para a run terminar normalmente, a sessão guardar a nota e o `continue` retomar pelo histórico, sem serializar RunState.
  - verify-cycle com a app real e o modelo real (via `npm run inject`, canal falso, nada entregue no Discord): checks 1, 2, 3, 5 (`kill -9`, recuperado em 11 s, 1 resposta) e 9 PASS; check 12 PASS com `MONTHLY_BUDGET_USD=0.000001` (pausa sem chamar o modelo, mensagem comum esperou, `continue` liberou as duas num lote). Checks 4, 6, 7, 8, 10, 11 e 13 cobertos pelos testes de integração (19/19). Unitários: 169.
  - architecture-reviewer: 16 achados, nenhum invariante do núcleo quebrado. Corrigidos 13, entre eles o HIGH: retomada de aprovação com orçamento estourado violava o `CHECK` da sessão e falhava em loop. Ficaram como risco: gasto mensal lido no início da run, run morta sem recibo e loop que atravessa aprovações. Depois do fechamento, entraram o teste da ordem real na fila (com a fila pausada, a pessoa fica à frente da rotina) e o aviso no canal quando a run liberada por `continue` falha.
  - Variáveis novas com padrão no código (`RUN_BUDGET_USD`, `MONTHLY_BUDGET_USD`, `RUN_BUDGET_AUTO_RELEASES`). Pendente: acrescentá-las ao `.env.example` (o agente não tem permissão de ler nem escrever nesse arquivo).
  - Risco do `instructions.md` sem aprovação removido da lista: o `needsApproval` em `memory_write` para `instructions.md` existe desde a fatia 4.
- 2026-11-21: fatia 7 fechada (branch `feat/slice-7-reliable-automations`, v0.9.0).
  - Decisões do usuário: fuso da pessoa em `profile.md` no escopo `person` (frontmatter `timezone`); teto de gasto da rotina = 4 × a mediana das últimas 10 runs, com piso de US$ 0,25; heartbeat alerta 15 min depois do `due_at`; teto de tempo padrão de 2 min com abort duro 30 s depois; import das rotinas pelo `npm run seed`.
  - Comandos de controle: o usuário pediu entendimento, não match de palavra. Classificador híbrido num job próprio (fila `control`): regras de frase exata primeiro, depois o modelo rápido com schema; aplica só com confiança de 0,8 ou mais e confirma no canal. A mensagem de pessoa só entra numa run depois de classificada.
  - Decisão tomada fora dos docs, na revisão: o modelo só decide `stop`, `continue`, `pause_all`, `pause_agent` e `read_only_on`. Retomar e sair do modo leitura só por frase exata, para que um texto ambíguo nunca afrouxe um controle. `continue` ficou com o modelo porque o usuário decidiu que ele passa pelo classificador.
  - Desenho: "pare" grava um `stop_request` que a run consulta a cada 1 s e de novo antes do commit; a run parada não aplica efeito nenhum. Escritas `after_delivery` esperam em `pending_memory_writes` e só valem no `markSent` das mensagens do próprio agente. Tools contam como escrita salvo as declaradas em `readTools`.
  - verify-cycle com a app real e o modelo real (via `npm run inject`, canal falso): checks 1, 18 ("pare" no meio de uma run) e 19 PASS. No 19, o classificador com modelo entendeu uma paráfrase como `pause_all`, "retomar tudo" liberou a mensagem e o modo leitura montou a run sem `memory_write`. Checks 14 a 17 e 20 cobertos pelos testes de integração (38/38, duas vezes seguidas). Unitários: 236.
  - architecture-reviewer: 2 HIGH, corrigidos. (1) Os avisos do sistema liberavam as escritas `after_delivery`; agora só as mensagens do agente (`carries_effects`) liberam. (2) Uma rotina parada por pausa ficava presa e o "pare" não alcançava runs de outra conversa. Os MEDIUM e LOW também foram corrigidos: uma ocorrência de rotina por run, pausa filtrada no SQL do scheduler, timeout de 5 s no classificador, ordem das mensagens preservada, `profile.md` só no escopo da pessoa, heartbeat contado a partir da última mudança de controle.
  - Variáveis novas com padrão no código: `RUN_MAX_DURATION_MS`, `ROUTINE_BUDGET_FLOOR_USD`, `ROUTINE_HEARTBEAT_MS`. Pendente: acrescentá-las ao `.env.example`, junto com as da 6c.
- 2026-11-21: refactor de base de tools e tipos fechado (branch `refactor/tools-and-types`, sem versão).
  - Decisões do usuário (as 8 de `.claude/docs/tools.md`): `ToolClass` = `read` | `stage` | `external`; 12 branded IDs (os 11 pedidos mais `OutboxId`); agente sem `send` é aviso; uma seção de prompt por tool; nome de tool desconhecido na subida só loga; `module: preserve` no `tsconfig.json`; fim de `src/core/registry/` e de `src/features/memory/`; `tool_config: { webhook_post: { webhooks: [...] } }`, e sem o trecho nenhum webhook vale.
  - `verbatimModuleSyntax` não funciona com `module: commonjs` (1478 erros `TS1287`/`TS1295`). O typecheck usa `module: preserve`; o SWC continua emitindo CommonJS com a metadata dos decorators.
  - Ordem de entrega: a etapa 10 (migrar as 9 tools) entrou antes da 9 (registry de definições), para cada commit ficar verde.
  - Trabalho em paralelo com agentes em worktrees (`.claude/worktrees/`, ignorada no git e no ESLint): tipos e IDs de um lado, factory de tools do outro; depois contratos e erros de um lado, registry e built-ins do outro. A suíte de integração roda atrás de um lock, porque o banco de teste e o prefixo do Redis são compartilhados.
  - Riscos fechados: `tool_config` gravado e não lido (o `webhook_post` lê o trecho do agente, validado no seed, na subida e na run) e erro de tool que só contava com `toolFailure` (a factory converte `err` em falha marcada).
  - Mudanças de comportamento: `webhook_post` limitado aos webhooks do agente; nome de tool desconhecido falha a run; canal duplicado no `ChannelRegistry` dá `throw`; o corte de 40 KB acontece na saída da tool, então a sessão guarda o texto cortado e só a run que executou a tool registra o corte.
  - Boundaries: `to: { element: { type: 'core' }, file: { path: 'src/core/*/index.ts' } }` na política das features (plugin 7.4.4, conferido por sonda).
  - architecture-reviewer: nenhum HIGH, nenhum invariante do núcleo quebrado. 1 MEDIUM corrigido: com a seção por tool, a orientação do `timer.due` e a do preâmbulo de memória sumiam quando a tool que as carregava não estava selecionada; foram para o texto do evento e para o cabeçalho do preâmbulo. LOW corrigidos: nome de webhook validado no `tool_config`, conferência da subida não derruba a app, ordem das seções do prompt. Os demais viraram riscos.
  - verify-cycle com a app real e o modelo real (via `npm run inject`, canal falso, nada entregue no Discord; US$ 0,016): checks 1, 2, 3, 4, 5 (`kill -9`, órfão liberado pelo sweep, 1 resposta), 8 (`timer_schedule` aprovado uma vez, replay ignorado), 9, 15, 18 e 19 PASS; 14, 16, 17 e 20 cobertos pelos testes de integração. Específicos do refactor PASS: subida sem erro de registro nem de conferência, `memory_write` grava no commit, texto de aprovação legível, modo leitura só com `send` e leitura, `webhook_post` recusado sem webhook liberado, recibo em toda run. Os checks 2 a 5, 8, 15, 18 e 19 rodaram no commit `58c176e`, antes das correções do reviewer; depois delas rodaram de novo o 1 e os específicos.
  - Estado final: 349 unitários e 40 de integração.
  - Pendente: listar os webhooks do Ferrobô em `agents/ferro.md`; decidir se falha de configuração avisa a pessoa no canal; texto de aprovação do `timer_schedule` mostra `(null)` com `timezone` nulo (já era assim na `main`); `.env.example` segue sem as variáveis das fatias 6c e 7.
- 2026-11-21: catálogo de agentes fechado (branch `refactor/agent-directory`, sem versão).
  - Decisões do usuário: `archived` é um status novo (terceiro valor, ao lado de `disabled`); a ficha (`description`) fica na versão; comando `npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>`; o `resolve` devolve `unknownTools` e `invalidToolConfig`; mudar só nome ou avatar atualiza o agente sem criar versão; textos das fichas de `ferro` e `arquivista` aprovados.
  - Decisões tomadas fora do desenho, na implementação: o erro de tool do `resolve` carrega o agente (`agentBehind`), para a run ainda falhar uma vez com recibo e para controle e heartbeat continuarem lendo a identidade; uma aprovação pendente numa versão com tool removida é encerrada com o motivo no canal; `AgentsModule`, `AgentsAuditModule`, `RegistriesModule` e `ToolSlicesModule` para os scripts subirem o mesmo catálogo da app sem filas; o `npm run inject` sem `--agent` passa pelo roteamento do gateway.
  - Ordem de entrega: as etapas 8 (ciclo de vida) e 9 (agente padrão) entraram antes da 7 (ficha), que esperava o texto.
  - Migration `0014` aplicada no banco da app; `ferro` e `arquivista` estão na versão 2, com ficha.
  - Bugs antigos corrigidos no caminho: mudar só o `display_name` não atualizava nada; a ordem das chaves do `tool_config` podia criar versão a cada seed; `seed`, `inject` e `agent:status` engoliam a mensagem de erro (saía "Unhandled rejection object" com código 0).
  - architecture-reviewer: nenhum HIGH, nenhum invariante do núcleo quebrado. 3 MEDIUM corrigidos: rotina de agente inativo abortava o seed (agora é pulada); um arquivo de agente arquivado derrubava o seed inteiro (agora os erros saem no fim, com código 1); aprovação que expirava com o agente inativo ficava sem retomada (agora só expira depois da volta). LOW corrigidos: agente resolvido de novo a cada lote da drenagem, repositório fora dos `exports`, lock na mudança de status, sweep ignora agente sem versão ativa, `tools` comparadas sem ordem, catálogo de slices num módulo só, tipos fora dos arquivos de serviço, código morto. Viraram risco: follow-ups atrasados ao reativar, corrida de milissegundos na retomada e criação concorrente do mesmo slug.
  - verify-cycle com a app real e o modelo real, no commit final `5e9a7b9` (via `npm run inject`, canal falso, nada entregue no Discord): checks 1, 2, 3, 4, 5 (`kill -9`, órfão liberado pelo sweep, reprocessado em 15 s, 1 resposta), 8 (`timer_schedule` aprovado uma vez, replay ignorado), 18 ("pare" no meio da run: eventos `cancelled`, recibo `stopped` com `model_calls = 0`, nada aplicado) e 19 ("pausar tudo" segurou a mensagem, "retomar tudo" liberou, a paráfrase virou `pause_all` pelo modelo, e no modo leitura o agente recusou gravar a nota) PASS. Checks 14 a 17 e 20 cobertos pelos testes de integração (42/42). Os checks 1 a 5 e 8 também tinham passado no commit `ad08a44`, antes das correções do reviewer.
  - Prova extra PASS: `agents/poeta.md` + `npm run seed`, sem mudar código e **sem reiniciar a app**, e o `poeta` respondeu por menção com a identidade dele; arquivado, a menção caiu no agente padrão, o inject forçado foi recusado e o seed recusou o arquivo. O arquivo foi apagado; o agente `poeta` fica `archived` no banco da app.
  - Estado final: 387 unitários e 42 de integração.
  - Pendente: `.env.example` segue sem as variáveis das fatias 6c e 7; listar os webhooks do Ferrobô em `agents/ferro.md`.
- 2026-11-21: fatia 8 fechada (branch `feat/slice-8-session-memory`, v0.10.0).
  - Decisões do usuário: compactação acima de 24 mil tokens estimados, 20 itens recentes, resultado de tool vira marcador depois de 3 turnos; resumo com `fast` e dreaming com `strong`; contexto injetado com teto de 200 linhas e 16 KB; dreaming diário às 3h com teto de US$ 0,20 e wiki até 0,5 vez as notas e os resumos; `npm run stats:latency`; 8 casos de eval escritos à mão; saída inteira da tool na sessão (teto duro de 1 MB) com o corte de 40 KB na janela; tools do dreaming por interseção em `buildAgentSpec`; `session_read` e `memory_search` em `ferro` e `arquivista`.
  - Decisões tomadas na implementação: checkpoint no `callModelInputFilter` (o SDK 0.22 só grava a sessão no fim); marcador de resultado antigo só para o histórico, porque a trava anti-loop compara saídas; referência por `call_id` em vez de `seq`; `tasks/<nome>.md` com `status` e `## Progresso` para o bloco "tarefa ativa"; passada de dreaming com até 30 turnos; `memory_search` e `session_read` alcançam as sessões das outras conversas só no dreaming; o check 21 antigo do verify-cycle virou o 28.
  - Migration `0015` aplicada no banco da app. `ferro` e `arquivista` na versão 3 (`memory_list` trocado por `memory_search`, mais `session_read`); nenhuma aprovação pendente estava presa a `memory_list`. Rotinas `ferro-dreaming` e `arquivista-dreaming` importadas.
  - verify-cycle com a app real e o modelo real (via `npm run inject`, canal falso): checks 1, 2, 3, 9, 19, 21 (resumo cobrindo 1 a 56, 77 itens preservados, o agente achou o item 14 com `memory_search` e releu com `session_read`), 22 (`kill -9` depois do checkpoint da leitura; retry em 12 s, evento e leitura uma vez, 1 resposta), 25 (dreaming real: nota corrigida pelo transcript, 3 páginas ligadas, US$ 0,159; a pergunta que cruza as duas notas foi respondida) e 26 PASS. Check 27 PASS pelo eval (100%). Checks 23 e 24 cobertos pela integração (o canal falso não entrega, então `first_reply_ms` fica nulo no teste manual). Os demais cobertos pela integração (48/48).
  - O eval achou e a fatia corrigiu: o prompt de compactação perdia o fato marcado (50% → 100%) e a regra de evidência recusava notas válidas (5 → 1 recusa).
  - architecture-reviewer: nenhum HIGH. 5 MEDIUM corrigidos (versão lida perdida na retomada do checkpoint, escrita `after_delivery` do mesmo arquivo sempre descartada, "não existia" virando `notAfter` na entrega, compactação na frente da pessoa, estado da sessão divergente depois do commit); 1 MEDIUM recusado (`wiki/index.md` não entra como conteúdo no contexto injetado). Dos LOW, corrigido o histórico na retomada de aprovação; os outros viraram risco.
  - Integração falhou por timeout de retomada de aprovação (gatilho perdido) 2 vezes em 12 rodadas; numa delas a fila do `ScriptedModel` compartilhado derrubou outros 10 testes em cascata.
  - Estado final: 454 unitários e 48 de integração.
  - Pendente: variáveis novas no `.env.example`.
- 2026-11-22: no PR #14, as regras de todo agente passaram a entrar no prompt (o `BASE_INSTRUCTIONS` existia, mas a montagem não o usava) e a memória da pessoa passou a vencer o corpo do agente. Eval: 5/8 → 7/8 com memória.
- 2026-11-22: preferências e extrator (branch `feat/memory-preferences`, a partir de `docs/memory-system`, que sai da `feat/slice-8-session-memory`; sem versão, entradas em `[Unreleased]`).
  - Decisão do usuário: implementar a proposta do `memory-system.md` inteira (preferências no prompt de sistema, extrator automático, `instructions.md` da pessoa sem aprovação, propostas do dreaming) e registrar diagramas do funcionamento da memória.
  - Decisões tomadas na implementação: `## Preferências` no fim do prompt de sistema, depois das seções das tools, para o prefixo continuar no cache; o teto do contexto injetado guarda as preferências antes do índice; a política de aprovação de uma tool recebe o escopo da run (`RunScope | null`, sem escopo pede aprovação); o evento `memory.extract` entra na mesma transação do commit, com `source_id = extract:<primeira mensagem>`, só com as mensagens da pessoa (nunca a resposta do agente nem texto de tool); o extrator só roda em agente que declara `memory_write`; `MEMORY_EXTRACT` (padrão ligado) desliga, e a suíte de integração roda com ele desligado; `instructions.md` ganha uma linha `- <regra>.` por instrução; propostas do dreaming em `notes/propostas.md` no escopo `agent`.
  - Bug da fatia 8 achado e corrigido: uma compactação no mesmo lote que uma mensagem de pessoa deixava a mensagem presa em `processing` até o sweep de órfãs (5 min). O teste novo falha sem o fix (timeout) e passa com ele.
  - Eval (`gpt-6-luna`, depois das correções da revisão): 8/8 com memória (era 7/8), 6/8 sem, leitura 75% (a preferência já vem no prompt de sistema), resumo 100%, US$ 0,041. O caso `idioma-depois` passou. O eval roda o `dist/`: rodar `npm run build` antes.
  - architecture-reviewer: nenhum invariante quebrado. HIGH corrigido: a escrita sem aprovação valia para follow-up e rotina no escopo da pessoa (conteúdo de terceiros sem ela presente); agora só com mensagem da pessoa no lote e fora de rotina (`RunScope.personSpoke`). MEDIUM corrigidos: as preferências não sobrescrevem as regras de base (`send`, silêncio, evidência, segredos); o extrator vê o conteúdo das notas para achar a linha contradita. LOW corrigidos: mensagens como JSON no input do extrator, mensagem com segredo fora do payload, nome `housekeeping`. Viraram risco: escrita silenciosa, crescimento do `instructions.md`, orçamento estourado, modo só leitura, propostas no escopo `agent`.
  - Estado final: 470 unitários e 50 de integração.
  - Pendente: `MEMORY_EXTRACT` no `.env.example`; PR depois do merge do #14.

