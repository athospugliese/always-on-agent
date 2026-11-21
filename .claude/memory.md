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
- `agent_versions.tool_config` é gravado e ainda não lido: a lista de webhooks continua global, então todo agente com `webhook_post` alcança todos os webhooks. Fecha com as classes de tool (fase 9).
- Tracing do SDK: mitigado em 2026-11-21. O `@openai/agents` envia traces à OpenAI por padrão, com conteúdo (`traceIncludeSensitiveData ?? true`), salvo `NODE_ENV=test` ou `OPENAI_AGENTS_DISABLE_TRACING=1`. `src/core/agent/tracing-bootstrap.ts` remove os processadores (`setTraceProcessors([])`) e chama `setTracingDisabled(true)`; é o primeiro import de `main.ts`, `inject-event.ts` e `seed.ts`. O teste do bootstrap roda um processo filho com `NODE_ENV=production` e confere o tracing ligado sem o bootstrap e desligado com ele. `src/entrypoints.spec.ts` falha se um arquivo de `src/` que não seja spec, core ou module deixar de importar o bootstrap na primeira linha. Sem traces até a fatia 9a, que registra explicitamente um processador que grava no Postgres.
- Orçamento mensal (6c): cada run lê o gasto do mês uma vez, no início. Com `RUN_CONCURRENCY` 5, conversas paralelas do mesmo agente podem passar do teto juntas, e o aviso de 80% pode sair duas vezes ou nenhuma.
- Run morta no meio (`kill -9`) não grava recibo em `run_usage`: os tokens já gastos ficam fora do mensal.
- Recibo ignora gravação de cache e preço de contexto longo (acima de 272 mil tokens), que o uso do SDK não separa.
- Trava anti-loop conta só as chamadas feitas na run atual (por `callId`). Um loop que atravessa aprovações (uma chamada por run) não é visto.
- O comando `continue` é lido do `payload.text` do `message.received`, que é tipo do core. Se uma slice nova trouxer mensagens com outro formato, o `continue` dela não é reconhecido.
- Erros de tool só contam para a trava de 8 seguidos quando a tool devolve `toolFailure(...)` (prefixo `Erro: `) ou quando o SDK reporta exceção ou timeout. Tool nova precisa usar o helper.
- O fuso da pessoa vem do `profile.md` no escopo `person`, que é o par (pessoa, agente). Mudar o fuso com um agente não muda com os outros até existir memória de pessoa sem agente (fase 14).

## Roadmap de fatias

1. [x] Inbox + worker + agente respondendo mensagem via `send` (ciclo básico). Fechada em 2026-11-15 (v0.1.0).
2. [x] Memória: instruções e notas carregadas no início da run. Fechada em 2026-11-15 (v0.2.0).
3. [x] Timers: follow-up e schedule. Fechada em 2026-11-15 (v0.3.0).
4. [x] Deferred approval: pausar, aprovar pelo canal, retomar. Fechada em 2026-11-15 (v0.4.0).
5. [x] Robustez: matar o worker no meio da run → retry sem duplicar. Fechada em 2026-11-15 (v0.5.0).
6a. [x] Base de engenharia: CI, banco de teste separado, seeds. Fechada em 2026-11-20 (v0.6.0).
6b. [x] Agentes como entidade: migration com org, pessoa e agente padrão, lock por agente e conversa, tools por agente. Fechada em 2026-11-20 (v0.7.0).
6c. [x] Guardas de run: uso, orçamento, anti-loop, corte de resultado de tool, prioridade para pessoas. Fechada em 2026-11-21 (v0.8.0).
7. [ ] Automações confiáveis: rotina em arquivo, fuso da pessoa, tetos visíveis, efeito só após a entrega, heartbeat (v0.9.0). Prompt: `.claude/prompts/fatia-7.md`.
8. [ ] Sessão e memória em camadas: compactação reversível, releitura e busca, checkpoint por turno, tempo até a primeira resposta, contexto injetado com teto, wiki por agente mantida por dreaming (v0.10.0). Prompt: `.claude/prompts/fatia-8.md`.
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
