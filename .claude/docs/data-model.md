# Modelo de dados

Fonte da verdade do schema. O código (Drizzle, em `src/core/db/schema.ts`) deve bater com este documento.
Mudou aqui → gerar migration (`npx drizzle-kit generate`). Mudou no código → atualizar aqui.

Convenções:
- `id uuid` (gerado pelo shell, nunca no core);
- `timestamptz` em UTC;
- `jsonb` para payloads;
- `status` como `text` + `CHECK`.

## Escopo: org, agente, pessoa e conversa

A partir da fatia 6b, todo trabalho pertence a uma organização, a um agente e a uma conversa.

- `org_id`: tenant. Toda consulta filtra por ele.
- `agent_id`: quem executa a run. A inbox, a sessão e a memória de agente são por agente.
- `conversation_id`: onde o trabalho acontece. Derivado do canal por função pura, com `uuidv5` sobre `discord:channel:<channelId>` (DM e thread usam o próprio ID de canal do Discord). A tabela `conversations` só nasce na fase 10; até lá a coluna é um `uuid` sem FK.
  - O backfill da 6b não tinha o canal nas linhas antigas (`sessions` nunca guardou canal), então ele apontou tudo para a `home_conversation_id` do agente padrão e a sessão legada foi fechada. O canal real do Discord começa com sessão nova; a memória, que é o que carrega a preferência aprendida, foi preservada.
  - O **agente padrão** usado quando ninguém é citado é global (`DISCORD_DEFAULT_AGENT`), não por canal. O padrão por canal depende de `conversations` e entra na fase 10.
- `person_id`: a pessoa envolvida, quando houver. Substitui o `user_id` das fatias 1 a 5. É nulo em eventos que nenhuma pessoa originou (timer, rotina).

A inbox e o lock passam a ser por `(agent_id, conversation_id)`: duas conversas do mesmo agente rodam em paralelo, e uma aprovação pendente numa conversa não trava as outras.

## orgs

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| name | text | |
| paused | bool default false | "pausar tudo": worker e scheduler não começam nada da org |
| read_only | bool default false | modo só leitura de todos os agentes da org |
| controls_changed_at | timestamptz null | |
| controls_changed_by | uuid null | pessoa que mudou `paused` ou `read_only` |
| created_at | timestamptz | |

- Uma linha na 6b (org padrão, criada pelo backfill e garantida pelo seed). Membros e papéis entram na fase 14.
- `paused`: o worker não faz claim e o scheduler não dispara timers da org. Ao retomar, ocorrências perdidas de schedule seguem a política atual (pular).
- `read_only`: a montagem do agente tira todas as tools de escrita (`send` continua, para a run poder avisar).

## people

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid FK orgs | |
| display_name | text | |
| created_at | timestamptz | |

- Uma linha na 6b: o dono. `memberships` entra na fase 14.

## person_identities

| coluna | tipo | nota |
|---|---|---|
| person_id | uuid FK people | |
| provider | text | `discord` (depois `slack`, `email`) |
| external_id | text | ID do usuário no provedor |
| created_at | timestamptz | |

- `PK (provider, external_id)`; `INDEX (person_id)`.
- Resolve a identidade de entrada: o listener do Discord troca o ID do autor pelo `person_id`. O vínculo verificado (código de confirmação) entra na fase 14.

## agents

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid FK orgs | |
| slug | text | nome curto usado no roteamento e no `npm run inject --agent` |
| display_name | text | nome exibido no Discord (webhook `username`) |
| avatar_url | text null | webhook `avatar_url` |
| home_conversation_id | uuid | conversa própria do agente; rotinas e backfill usam ela |
| status | text | `active` / `disabled` / `archived` (ciclo de vida, abaixo) |
| paused | bool default false | pausa só este agente: os eventos dele esperam `pending` |
| read_only | bool default false | só leitura só para este agente |
| created_at / updated_at | timestamptz | |

- `UNIQUE (org_id, slug)`.
- `CHECK (status in ('active', 'disabled', 'archived'))`.
- Uma linha de `agents` nunca é apagada: sessões, memória, `run_usage`, rotinas, timers e outbox apontam para ela.

### Ciclo de vida do agente

| Estado | Como entra | Quem muda | O `.md` |
|---|---|---|---|
| `active` | import de `agents/<slug>.md` (`npm run seed`) | | existe |
| `disabled` | desligado à mão, para voltar depois | comando explícito | continua existindo; o import segue criando versões, sem mexer no `status` |
| `archived` | aposentado | comando explícito | foi removido; o import recusa um arquivo com o slug de um agente arquivado até ele ser desarquivado |

- `paused` e `read_only` (fatia 7) são controles de operação de um agente `active`, mudados por mensagem. `status` é o ciclo de vida, mudado só por comando. São independentes: desarquivar não mexe em `paused`.
- Um agente que não está `active` (`disabled` ou `archived`):
  - não aparece em `AgentDirectory.listActive`, então o roteamento e o classificador de controle não o enxergam e ele não recebe evento novo;
  - não dispara timer nem rotina: o scheduler filtra `agents.status = 'active'` no SQL dos timers vencidos, junto do filtro de pausa. Os timers continuam `active`; ao voltar, ocorrências perdidas de schedule seguem a política atual (pular);
  - não começa run: os eventos `pending` dele ficam como estão, sem retry. O worker não faz claim e o sweep não redispara a inbox;
  - o heartbeat não alerta as rotinas dele.
- `resolve` devolve `agentDisabled` ou `agentArchived`; `resolveVersion` também, então uma aprovação pendente de um agente inativo não é retomada. Ela também não expira enquanto o agente está fora: o sweep só expira aprovação de agente `active`, então o prazo vencido vira rejeição no primeiro sweep depois da volta.
- Follow-ups vencidos enquanto o agente estava fora continuam `active` e disparam todos ao reativar, com o atraso que tiverem.
- Remover `agents/<slug>.md` não muda o `status`. O import lista os agentes `active` ou `disabled` do banco que ficaram sem arquivo e só avisa; arquivar é sempre um comando explícito.
- A diferença entre `disabled` e `archived` é a intenção e o import: `disabled` espera voltar e mantém o arquivo; `archived` saiu do catálogo, não gera o aviso de "sem arquivo" e bloqueia a reutilização do slug por engano.
- O ponteiro para a versão ativa fica em `agent_active_versions`, e não como coluna aqui, para não criar FK circular entre `agents` e `agent_versions`.

## agent_versions

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| agent_id | uuid FK agents | |
| version | int | sequencial por agente, a partir de 1 |
| instructions | text | prompt base |
| description | text | ficha do agente: 1 a 2 frases sobre o que ele faz e quando chamá-lo. Lida pelo roteamento e pela delegação |
| model | text | alias `fast` / `strong`, resolvido por run a partir de `OPENAI_MODEL_FAST` e `OPENAI_MODEL_STRONG` |
| tool_names | text[] | subconjunto do `ToolRegistry` global |
| tool_config | jsonb | configuração por tool: um objeto por nome de tool, no formato do schema `config` da própria tool (ex.: `{ "webhook_post": { "webhooks": ["releases"] } }`). Lida a cada run e validada no seed, na subida da app e na montagem do agente; trecho inválido ou para tool não selecionada falha a run como erro de configuração. Detalhes em `tools.md` |
| limits | jsonb default '{}' | limites da run por versão (fatia 8). Chave ausente = padrão do env. Formato abaixo |
| created_at | timestamptz | |

- `UNIQUE (agent_id, version)`. Linhas **imutáveis**: mudar a ficha, as instruções, o modelo ou as tools cria uma versão nova e move o ponteiro.
- `description` fica na versão, e não em `agents`, porque muda o comportamento (quem é escolhido pelo roteamento): precisa de histórico, de rollback pelo ponteiro e do portão de eval da fatia 9b. `display_name` e `avatar_url` são aparência e continuam em `agents`.
- Migration: `description text not null default ''`, e o default é removido na mesma migration. As versões que já existem ficam com a ficha vazia (linhas imutáveis, sem backfill de texto); o primeiro `npm run seed` com `description` no arquivo cria a versão seguinte. Ficha vazia só existe em versão legada: o frontmatter exige de 1 a 400 caracteres.
- Import e export em Markdown com frontmatter (`agents/<slug>.md`): o frontmatter traz `slug`, `display_name`, `description`, `model`, `tools` e `tool_config`, e o corpo do arquivo é o `instructions`. O arquivo é a fonte de autoria; o banco continua sendo a única fonte da verdade em runtime. Detalhes em `agents.md`.
- O agente do SDK é montado por run a partir da versão ativa (`buildAgentSpec`).

### Limites da versão (`limits`)

Campo opcional `limits` no frontmatter de `agents/<slug>.md`, validado pelo `AgentImportService` com schema zod (`strict`: chave desconhecida falha o seed). `buildAgentSpec` entrega os limites já resolvidos (valor da versão ou padrão do env). Mudar um limite cria versão nova.

| chave | padrão (env) | guarda |
|---|---|---|
| `max_turns` | `AGENT_MAX_TURNS` | teto de turnos (6c) |
| `max_duration_ms` | `RUN_MAX_DURATION_MS` | teto de duração (7); a rotina ainda pode declarar o dela, que vence |
| `run_budget_usd` | `RUN_BUDGET_USD` | teto por resposta (6c) |
| `run_budget_auto_releases` | `RUN_BUDGET_AUTO_RELEASES` | liberações automáticas (6c) |
| `repeated_call_limit` | constante atual do anti-loop | chamadas idênticas seguidas (6c) |
| `tool_error_limit` | constante atual do anti-loop | erros de tool seguidos (6c) |
| `tool_output_bytes` | `TOOL_OUTPUT_MAX_BYTES` (40 KB) | corte do resultado de tool na janela |
| `compaction_tokens` | `COMPACTION_TOKENS` (24000) | tamanho estimado da janela que dispara a compactação |
| `window_recent_items` | `WINDOW_RECENT_ITEMS` (20) | itens mantidos depois do resumo ao compactar |
| `stale_tool_result_turns` | `STALE_TOOL_RESULT_TURNS` (3) | idade, em turnos, a partir da qual um resultado de tool vira marcador |
| `injected_max_lines` | `INJECTED_MAX_LINES` (200) | teto de linhas do contexto injetado (soma dos escopos) |
| `injected_max_bytes` | `INJECTED_MAX_BYTES` (16 KB) | teto de bytes do contexto injetado |

O orçamento mensal (`MONTHLY_BUDGET_USD`) continua por env: é teto de gasto do agente, não suposição sobre o modelo.

## agent_active_versions

| coluna | tipo | nota |
|---|---|---|
| agent_id | uuid PK FK agents | |
| agent_version_id | uuid FK agent_versions | versão em uso |
| updated_at | timestamptz | |

- Trocar a versão ativa é um `UPDATE` de uma linha. As versões em si nunca mudam.

## events (inbox)

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| agent_id | uuid | dono da inbox, junto com a conversa |
| conversation_id | uuid | onde o evento aconteceu |
| person_id | uuid null | quem originou, quando foi uma pessoa |
| source | text | `discord`, `timer`, `approval`, ... |
| source_id | text | ID da origem; dedupe |
| kind | text | tipo do evento (`message.received`, `timer.due`, `approval.decided`, `outbox.failed`) |
| schema_version | int default 1 | versão do contrato do `payload` |
| payload | jsonb | |
| status | text | `pending` → `processing` → `done` / `failed` / `cancelled` |
| control_intent | text null | intenção de controle classificada (`none`, `stop`, `continue`, `pause_all`, `resume_all`, `pause_agent`, `resume_agent`, `read_only_on`, `read_only_off`) |
| classified_at | timestamptz null | quando o classificador de controle decidiu; só `message.received` de pessoa passa por ele |
| attempts | int default 0 | |
| run_id | uuid null | run que consumiu o evento |
| created_at | timestamptz | |
| processed_at | timestamptz null | |

- `UNIQUE (agent_id, source, source_id)`. A mesma mensagem do Discord pode virar um evento para cada agente escolhido pelo roteamento, na mesma transação.
- `INDEX (agent_id, conversation_id, status, created_at)`.
- Ao claim, `pending` vira `processing` em lote, por `(agent_id, conversation_id)`. O worker segura `pg_try_advisory_lock(<bigint>)` (nível de sessão) durante toda a run, com a chave derivada do par por `hashtextextended`.
- `processing` órfão (crash) volta para `pending` via sweep, que só age se conseguir o lock daquele par (nenhuma run ativa).
- A run é atômica: itens da sessão, linhas da outbox e `done` dos eventos são gravados numa única transação no fim da run.
- `schema_version`: os handlers aceitam a versão atual e a anterior, com fixture por versão nos testes.
- Classificação de controle: `message.received` de pessoa entra `pending` com `classified_at` nulo, e o claim da run ignora esses eventos. Um job próprio (fila `control`) aplica regras em código e, se elas não decidem, o modelo `fast` com saída por schema (intenção, agente-alvo, confiança). Comando aplicado vira `done` sem run; `none` e `continue` recebem `classified_at` e disparam a run. O sweep redispara a classificação de eventos parados sem `classified_at`.
- `cancelled`: eventos da run interrompida por "pare". Não voltam para `pending` e não têm retry.
- `outbox.failed`: `source='outbox'`, `source_id` = id da linha da outbox, na conversa e no agente da linha, gravado na transação do `markFailed`. Payload `{ outboxId, channel, address, text, reason }`.

## timers

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| agent_id | uuid | |
| conversation_id | uuid | herdada da conversa em que o timer foi criado |
| person_id | uuid null | quem pediu |
| routine_id | uuid null FK routines | preenchido só no timer de uma rotina |
| kind | text | `followup` / `schedule` |
| due_at | timestamptz | próximo disparo |
| rrule | text null | recorrência (só `schedule`) |
| timezone | text null | nulo = fuso da pessoa (`profile.md`), com fallback no `DEFAULT_TIMEZONE`, resolvido a cada disparo |
| payload | jsonb | |
| status | text | `active` → `done` / `cancelled` |
| created_at | timestamptz | |

- `INDEX (status, due_at)`.
- No disparo, insere em `events` com `source='timer'` e `source_id = timer.id || ':' || due_at`, o que torna o disparo idempotente, agora dentro do `agent_id` e da `conversation_id` do timer.
- Depois: follow-up vira `done`; schedule tem o `due_at` avançado (ocorrências perdidas durante downtime são puladas).
- `rrule`: RFC 5545 sem `DTSTART`/`TZID` (FREQ=DAILY, WEEKLY ou MONTHLY). A âncora é `created_at`, e o horário é local em `timezone`.
- `payload`: `{ note, replyTo }`. O evento `timer.due` leva `{ timerId, timerKind, dueAt, note, replyTo, routineId? }`.
- `UNIQUE (routine_id) WHERE routine_id IS NOT NULL`: um timer de schedule por rotina, criado ou atualizado pelo import.
- Criação e cancelamento entram na transação da run. Um job atrasado `tick-<id>-<dueMs>` dispara na hora, e o tick periódico (15 s) cobre perdas.

## routines

Rotina agendada de um agente, declarada em `routines/<slug>.md` (frontmatter + mensagem inicial no corpo) e importada pelo `npm run seed`, que cria ou atualiza a linha e o timer de schedule dela. Aprovar a rotina (o PR que muda o arquivo) é aprovar o escopo declarado nela.

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid FK orgs | |
| agent_id | uuid FK agents | |
| slug | text | |
| conversation_id | uuid | conversa `home` do agente, salvo se a rotina declarar outra |
| owner_person_id | uuid | dono: recebe alertas e é a pessoa da run (escopo `person` da memória e fuso) |
| rrule | text | mesmo formato dos timers |
| timezone | text null | nulo = fuso do dono |
| initial_message | text | corpo do arquivo; vira o texto do evento `timer.due` |
| reply_to | jsonb | `{ channel, address }` onde a rotina posta |
| alert_to | jsonb null | `{ channel, address }` dos alertas; nulo = `DEFAULT_REPLY_TARGET` |
| budget_usd | numeric(14,8) null | teto de gasto fixo; nulo = calibrado (4 × mediana das últimas 10 runs, piso `ROUTINE_BUDGET_FLOOR_USD`) |
| max_duration_ms | int null | teto de duração; nulo = `RUN_MAX_DURATION_MS` |
| memory_access | jsonb | `{ org, agent, person }`, cada um `none` / `read_only` / `read_write` |
| required_files | jsonb | `[{ scope, path }]`; arquivo ausente ou ilegível para a run antes do modelo |
| allowed_tools | text[] | tools de escrita liberadas sem nova aprovação na run da rotina |
| allowed_destinations | text[] | destinos liberados (`discord:<id>`, `webhook:<nome>`) |
| status | text | `active` / `disabled` |
| event_kind | text default 'timer.due' | tipo do evento que a ocorrência grava na inbox: `timer.due` ou `memory.dream` (fatia 8) |
| source_hash | text | hash do arquivo; o import só atualiza se mudou |
| created_at / updated_at | timestamptz | |

- `UNIQUE (org_id, slug)`.
- `memory_write` num escopo `read_only` ou `none` devolve erro ao modelo; a leitura num escopo `none` também.
- Na run da rotina, uma tool de escrita fora de `allowed_tools`, ou com destino fora de `allowed_destinations`, pede aprovação, mesmo que normalmente não pedisse. A decisão é função pura.

## routine_alerts

| coluna | tipo | nota |
|---|---|---|
| routine_id | uuid FK routines | |
| occurrence_due_at | timestamptz | ocorrência vencida sem run registrada no prazo |
| alerted_at | timestamptz | |

- `PRIMARY KEY (routine_id, occurrence_due_at)`: o heartbeat (sweep) alerta uma vez por ocorrência, na mesma transação da linha da outbox do alerta.
- Prazo: 15 min depois do `due_at` (`ROUTINE_HEARTBEAT_MS`).

## stop_requests

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| conversation_id | uuid null | nulo = qualquer conversa do agente ("<agente> pare" para a run de uma rotina) |
| agent_id | uuid null | nulo = todos os agentes da conversa |
| event_id | uuid | mensagem "pare" que originou o pedido |
| requested_at | timestamptz | |
| consumed_at | timestamptz null | |

- `CHECK (conversation_id is not null or agent_id is not null)`.
- A run em andamento confere o pedido a cada segundo e uma última vez antes do commit; ao achar, aborta (`AbortSignal` do `run()`), descarta os efeitos em buffer e marca os eventos `cancelled` numa transação. Um pedido sem run em andamento é consumido na transação do controle, sem efeito.

## sessions

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| agent_id | uuid | |
| conversation_id | uuid | |
| status | text | `active` / `awaiting_approval` / `paused` / `closed` |
| pending_state | text null | JSON `{ state, callIds, replyTo, agentVersionId }`; `state` = `RunState.toString()` quando aguarda aprovação |
| pause_reason | text null | `response` (teto por resposta depois das liberações automáticas) / `monthly` (orçamento mensal do agente) / `turns` (teto de turnos) / `duration` (teto de duração) / `routine_budget` (teto de gasto da rotina); preenchido só com `status = 'paused'` |
| pending_version | int default 0 | consumo atômico da aprovação |
| created_at / updated_at | timestamptz | |

- Uma sessão aberta (`active`, `awaiting_approval` ou `paused`) por par: `UNIQUE (agent_id, conversation_id) WHERE status <> 'closed'`.
- Um agente tem um transcript por conversa, não um global. O transcript canônico da conversa (`conversation_messages`) entra na fase 10.
- `agentVersionId` no `pending_state`: a retomada usa a versão gravada. Se ela não existir mais, a aprovação é rejeitada com mensagem clara, em vez de falhar.
- `paused`: a run anterior parou por orçamento, gravou uma nota de pausa na sessão e avisou no canal. Os eventos da conversa esperam, como em `awaiting_approval`, até chegar uma mensagem com o comando `continue` (sozinho ou depois do slug ou do nome do agente). Essa mensagem libera uma run, que recebe o lote inteiro e começa com o histórico da sessão, um teto por resposta novo e o orçamento mensal dispensado. Uma pausa `monthly` também sai sozinha no primeiro evento depois que o gasto do mês fica abaixo do teto (mês novo ou teto maior). Decisões de aprovação que chegam com a sessão pausada são descartadas. Só a conversa pausada espera.
- O estado final da sessão (`status`, `pending_state` e `pause_reason`) é decidido por função pura (`planSessionState`) e gravado num único `UPDATE` na transação da run.
- `CHECK ((pause_reason is null) = (status <> 'paused'))`.

## session_items

| coluna | tipo | nota |
|---|---|---|
| session_id | uuid FK | |
| seq | bigint | ordem |
| kind | text default 'item' | `item` (item do SDK) / `summary` (resumo da compactação) |
| item | jsonb | `AgentInputItem`; no `summary`, uma mensagem `user` com o texto do resumo |
| covers_through_seq | bigint null | só no `summary`: o resumo cobre os itens com `seq` até este valor |
| checkpoint | jsonb null | marca de checkpoint (abaixo); nulo = gravado no commit da run |
| search | tsvector | gerada: `jsonb_to_tsvector('simple', item, '["string"]')`, `stored` |
| created_at | timestamptz | |

- `PK (session_id, seq)`. Implementação da `Session` do Agents SDK.
- `CHECK ((kind = 'summary') = (covers_through_seq is not null))`.
- `INDEX USING gin (search)`, para `memory_search` no escopo da sessão.

### A sessão é um log; a janela é uma visão (fatia 8)

- Nenhum item é apagado nem reescrito. Desde a fatia 8 o `SessionRepository` não tem `delete` em `session_items`. O `popItem` e o `clearSession` do SDK só afetam o que a run ainda não gravou; o que já está no banco fica.
- A janela de cada run é montada por função pura (`buildWindow`) a partir dos itens da sessão:
  1. último `summary` (se houver) + itens com `seq > covers_through_seq`;
  2. a cada chamada ao modelo (`callModelInputFilter`, função pura `shapeWindow`), resultado de tool **do histórico** (runs anteriores) com mais de `stale_tool_result_turns` turnos vira um marcador com o `call_id` ("releia com `session_read`"). Resultados da run em andamento ficam inteiros na janela (salvo o corte de bytes), para a trava anti-loop continuar comparando saídas iguais;
  3. resultado acima de `tool_output_bytes` é cortado na janela, com o `call_id` e o deslocamento em bytes para buscar o resto com `session_read`. O `call_id` vale também para resultados da run em andamento, que ainda não têm `seq`.
- A sessão guarda o resultado inteiro da tool. O corte de 40 KB sai da factory e vai para a janela. A factory mantém um teto duro (`TOOL_OUTPUT_HARD_MAX_BYTES`, 1 MB) contra saída patológica, com o mesmo aviso de hoje.
- Ordem da janela, estável primeiro: instruções do agente e tools (prefixo do SDK) → resumo → itens da sessão → contexto injetado (memória) → bloco "tarefa ativa" → eventos da run. O contexto injetado entra como itens transitórios, nunca gravados na sessão, como o preâmbulo de hoje.
- Compactação: quando a estimativa de tokens da janela (função pura, caracteres ÷ 4) passa de `compaction_tokens`, a run, depois do commit, grava um evento `session.compact` na inbox da própria conversa (`source='system'`, `source_id = compact:<sessionId>:<último seq>`, dedupe). A checagem roda depois do commit de toda run que não é de compactação, e só pede compactação se houver itens fora dos recentes para cobrir; o corte nunca separa uma tool call do resultado dela. A run desse evento (iniciador `system`, modelo `fast`, sem tools, saída por schema `{ summary, facts }`) lê os itens desde o último resumo, acrescenta os fatos novos a `notes/fatos.md` do escopo `agent` (uma linha por fato, com evidência e status, e a linha do índice em `notes/index.md`), com a versão otimista, e grava um item `summary` que cobre tudo menos os últimos `window_recent_items` itens. O resumo traz, ao fim, `Origem: itens <primeiro>–<último>`.

### Checkpoint por turno (fatia 8)

- O SDK 0.22 só chama `Session.addItems` no fim da run (também quando ela falha), então o checkpoint não depende dele: antes de cada chamada ao modelo, o `callModelInputFilter` recebe a entrada inteira, e os itens novos da run desde a chamada anterior são gravados na hora, numa transação curta, com `checkpoint` preenchido, se só chamaram tools `read` (ou nenhuma) e nenhum turno anterior da run encenou efeito. O `addItems` do fim pula os itens que o checkpoint já gravou. A run retomada de uma aprovação não grava checkpoint. Do primeiro turno com tool `stage` ou `external` em diante, tudo fica em buffer até o commit final, como hoje.
- Formato: `{ "format": 1, "runId": "<uuid>", "eventIds": ["<uuid>", ...], "turn": <n> }`. Um `format` desconhecido faz a retomada ignorar o checkpoint e refazer a run do zero (seguro; só mais caro).
- Os itens de entrada da run (o texto dos eventos) entram no primeiro checkpoint, junto do primeiro turno.
- Retry depois de crash: o claim devolve os mesmos eventos. Se a sessão termina em itens com `checkpoint.eventIds` igual ao lote, a run chama o SDK com entrada vazia: a janela já traz os eventos e as leituras gravadas. Se o lote mudou (evento novo entrou), os eventos que já estão no checkpoint não são reenviados; só os novos entram como entrada.
- O commit final da run grava os itens restantes sem `checkpoint`. Os itens com checkpoint continuam marcados (histórico de que a run passou por ali).
- Run que falha de vez ou é parada por "pare" deixa os itens de checkpoint na sessão: são leituras, sem efeito. A run seguinte os vê como histórico.
- A aprovação diferida não muda: o `RunState` serializado continua sendo a fonte da retomada; turnos antes da interrupção podem ter checkpoint.

## memory

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| scope | text | `org` / `agent` / `person` |
| agent_id | uuid null | nulo só no escopo `org` |
| person_id | uuid null | preenchido só no escopo `person` |
| path | text | ex.: `instructions.md`, `notes/index.md`, `notes/<topic>.md`, `tasks/<id>.md`, `sent/recent.md` |
| content | text | |
| sources | jsonb default '[]' | origem: `[{ sessionId, seq }]` dos itens da sessão de onde veio (nota, página da wiki, resumo) |
| search | tsvector | gerada: `to_tsvector('simple', path \|\| ' ' \|\| content)`, `stored` |
| updated_at | timestamptz | versão otimista; conflito vira retry da run |

- `UNIQUE NULLS NOT DISTINCT (org_id, scope, agent_id, person_id, path)` (Postgres 15+; o projeto usa o 17).
- `INDEX USING gin (search)`.
- **Versão otimista (fatia 8):** a run registra o `updated_at` de todo arquivo do escopo de escrita que leu com `memory_read` (ausente = "não existia"). No commit, cada escrita é `UPDATE ... WHERE updated_at = <lido>` (ou `INSERT ... ON CONFLICT DO NOTHING` se não existia). Zero linhas = conflito: a transação inteira faz rollback e a run volta para retry, com o motivo `memoryConflict` em `cuts`. Escrita num arquivo que a run não leu usa o `updated_at` do início da run.
- O escopo `person` é o par **(pessoa, agente)**: são as preferências daquela pessoa com aquele agente, por isso as duas colunas estão preenchidas.
- `CHECK` por escopo: `org` exige `agent_id` e `person_id` nulos; `agent` exige `agent_id` e `person_id` nulo; `person` exige as duas.
- Carregados no início de toda run: `instructions.md` + `notes/index.md` de cada escopo que existir (o **contexto injetado**). A soma tem teto de linhas e de bytes (`injected_max_lines`, `injected_max_bytes`); acima do teto, o conteúdo é cortado do fim para o começo (pessoa por último, por ser a mais específica, é preservada primeiro) e o agente recebe o aviso para descer o detalhe para uma nota ou página com link. Se `wiki/index.md` do agente existir, o contexto injetado traz só o link `wiki/index.md`, não o conteúdo.
- Formato de nota (`notes/<tema>.md`), pedido no prompt base: regra, evidência (`Evidência: itens <seq>, <seq>`) e `Status: confirmado` ou `Status: não confirmado`. No escopo `person`, `memory_write` recusa por função pura uma nota sem linha de evidência; `instructions.md`, `profile.md` e `notes/index.md` ficam de fora. Notas no escopo `agent` (o trabalho do próprio agente) não têm a exigência.
- **Wiki (fatia 8):** `wiki/*.md` no escopo `agent`, sem tabela nova. Escrita só pela run de dreaming.
  - Página: frontmatter `title`, `updated` (data) e `sources` (lista de caminhos de nota e de `session:<sessionId>#<seq>`), corpo em Markdown com links `[[<slug>]]` para `wiki/<slug>.md`.
  - `wiki/index.md`: uma linha por página, `- [[<slug>]]: <resumo curto>`.
  - Lint por função pura (`lintWiki`): link para página inexistente e página sem link de entrada (fora o índice) viram tarefas da passada seguinte. O lint roda no início de cada passada sobre a wiki que a anterior deixou, e as tarefas entram no bloco da passada (sem arquivo próprio).
  - Teto de tamanho: se os bytes da wiki passarem de `DREAM_WIKI_MAX_RATIO` (0,5) × bytes das notas e dos resumos do agente, a passada recebe a ordem de fundir e resumir em vez de criar.
- `tasks/<nome>.md`: estado de uma tarefa, com frontmatter `status` e a seção `## Progresso` (uma linha `- ` por entrada). Um follow-up pode apontar para a tarefa (`timer_followup` com `task`); a run do retorno recebe o bloco "tarefa ativa" com o status e a última entrada.
- `profile.md` no escopo `person`: frontmatter com dados da pessoa que o shell lê sem passar pelo modelo. Hoje só `timezone` (IANA, ex.: `America/Sao_Paulo`), com fallback no `DEFAULT_TIMEZONE`. Usado no cabeçalho dos eventos e na expansão da RRULE.
- Ordem no prompt: **org → agente → pessoa**, a mais específica por último. Conflito explícito: pessoa vence agente, que vence org.
- A escrita em escopo `org` exige aprovação (hoje vale a regra de `instructions.md`; papel de admin entra na fase 14). Desde 2026-11-22, o `instructions.md` do escopo `person` não pede aprovação; os do `agent` e da `org` pedem.

## outbox

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| org_id | uuid | |
| agent_id | uuid | identidade de saída (nome e avatar do webhook) |
| conversation_id | uuid | |
| channel | text | `discord`, `discord-agent`, `webhook` |
| kind | text | `message` / `approval_request` |
| body | jsonb | `{ address, text, approvalId? }` mais `identity` (`{ name, avatarUrl }`), o retrato da identidade do agente no momento da run |
| status | text | `pending` → `sent` / `failed` |
| attempts | int default 0 | |
| run_id | uuid | |
| created_at / sent_at | timestamptz | |
| locked_until | timestamptz null | lease do dispatcher (45 s); outra entrega só depois que vencer |
| notify_on_failure | bool default true | falso nas respostas a um `outbox.failed`, para uma falha não gerar outra em cadeia |
| carries_effects | bool default true | falso nos avisos do sistema (pausa, orçamento, anti-loop, controle); só as linhas com `true` liberam as escritas `after_delivery` da run |

- `INDEX (status, created_at)`.
- O dispatcher envia e marca. Uma linha por envio; nunca reenviar `sent`.
- `markSent`/`markFailed` só valem para quem tem o lease atual (`attempts` igual ao do claim).
- `discord`: `nonce` = 25 primeiros caracteres do id, com `enforce_nonce`. O Discord só dedupe por alguns minutos, por isso o lease fica em 45 s.
- `discord-agent`: webhook por canal, criado e reaproveitado pelo bot (exige `Manage Webhooks`), com `username` e `avatar_url` do agente. Em DM, thread e qualquer canal que não aceite webhook, cai para o canal `discord`, com a identidade do bot e o nome do agente no início do texto.
- `discord-agent` é **at-least-once**: a rota de webhook do Discord não aceita `nonce`/`enforce_nonce`, então um crash entre o POST e o `markSent` repete a mensagem. Só o canal `discord` tem entrega exatamente-uma-vez.
- A identidade sai do `body`, e não do `agent_id`, para a mensagem já entregue não mudar de nome quando o agente for renomeado.
- `webhook`: at-least-once (risco aceito). Um crash entre o POST e o `markSent` repete o post.
- Falha definitiva (`markFailed` com o teto de tentativas): na mesma transação, descarta as escritas pendentes da run e, se `notify_on_failure`, grava o evento `outbox.failed`.

## pending_memory_writes

Escritas de memória que só valem se a entrega da run der certo (`memory_write` com `after_delivery: true`).

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| run_id | uuid | run que pediu a escrita |
| org_id | uuid | |
| scope | text | `org` / `agent` / `person` |
| agent_id | uuid null | |
| person_id | uuid null | |
| path | text | |
| content | text | |
| status | text | `pending` → `applied` / `discarded` |
| created_at / decided_at | timestamptz | |

- Gravadas na transação da run, junto das linhas da outbox dela.
- O dispatcher aplica as escritas da run na mesma transação do `markSent` da última linha da run ainda não enviada (só contam as linhas com `carries_effects`), respeitando o fencing do lease. Uma falha definitiva de qualquer linha da run descarta todas, e os paths descartados vão no payload do `outbox.failed`.
- Uma escrita não sobrescreve o arquivo se ele foi gravado depois que ela ficou pendente: nesse caso ela fica `discarded`.
- Fatia 8: a linha guarda também `expected_updated_at timestamptz null` (versão lida pela run). A aplicação no `markSent` usa a mesma regra otimista: versão diferente vira `discarded`, sem retry (a entrega já aconteceu), com log e o path no recibo.
- Se a run não enfileira nenhuma mensagem do agente, as escritas marcadas são aplicadas direto no commit da run. Numa run `paused` ou `stopped`, elas são descartadas; numa run `deferred`, elas vão no `pending_state` e voltam para a run retomada.

## run_usage

Registro de cada run: uso, custo, desfecho, cortes e iniciador. Um por run, gravado na mesma transação dos efeitos da run (ou sozinho, quando a run volta para retry). A fatia 7 estende a tabela da 6c em vez de criar outra.

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| run_id | uuid | |
| org_id | uuid | |
| agent_id | uuid | |
| agent_version_id | uuid | versão que rodou |
| conversation_id | uuid | |
| origin_event_id | uuid null | primeiro evento do lote, na ordem da run; nulo se a run não consumiu evento |
| model | text | nome resolvido do modelo (`gpt-6-luna`), não o alias |
| model_calls | int | chamadas ao modelo na run |
| input_tokens | int | entrada total, incluindo a lida do cache |
| cached_input_tokens | int | parte da entrada lida do cache |
| output_tokens | int | saída, incluindo raciocínio |
| duration_ms | int | |
| cost_usd | numeric(14,8) | custo pela tabela de preço do modelo: entrada sem cache, entrada do cache e saída com preços próprios |
| outcome | text | `sent` (enfileirou mensagem) / `silent` (terminou sem mensagem) / `deferred` / `paused` / `stopped` (trava anti-loop ou "pare") / `retry` / `failed` |
| cuts | jsonb default '[]' | o que foi cortado ou bateu teto: `[{ kind, detail }]`, `kind` em `responseBudget`, `monthlyBudget`, `routineBudget`, `turns`, `duration`, `repeatedCall`, `toolErrors`, `toolOutput`, `requiredMemory`, `stop`, `memoryConflict`, `injectedContext` |
| initiator_kind | text | `person` / `routine` / `handoff` / `system` |
| initiator_id | uuid null | pessoa ou rotina que iniciou |
| routine_id | uuid null | rotina da run, se houver |
| occurrence_due_at | timestamptz null | ocorrência da rotina que gerou a run; o heartbeat procura por ela |
| first_reply_ms | int null | tempo até a primeira resposta: do `created_at` do evento mais antigo do lote até o `sent_at` da primeira linha da outbox da run com `carries_effects`. Gravado pelo dispatcher no `markSent`, uma vez (`where first_reply_ms is null`) |
| created_at | timestamptz | |

- `npm run stats:latency -- [--agent=<slug>] [--days=7]` imprime p50 e p95 de `first_reply_ms` por agente (`percentile_cont`).
- `UNIQUE (run_id)`: um recibo por run; a gravação usa `on conflict do nothing`, para um retry depois do commit não contar o custo duas vezes.
- `INDEX (agent_id, created_at)`: soma do mês corrente (UTC) para o orçamento mensal.
- `INDEX (routine_id, created_at)`: mediana das últimas runs da rotina e heartbeat.
- Migration: `completed` vira `sent` quando a run tem linha na outbox, senão `silent`; as linhas antigas ganham `initiator_kind = 'person'` (ou `routine`/`system` pelo tipo do evento de origem).
- Uma run morta no meio (`kill -9`) não deixa recibo: os tokens já gastos nela ficam fora da soma do mês.
- A tabela de preço fica no core (`model-pricing.core.ts`), por modelo e em US$ por milhão de tokens. Um modelo sem preço na tabela impede a app de subir.
- A gravação de cache (`cache write`) e o preço de contexto longo (acima de 272 mil tokens de entrada) não entram no cálculo: o uso do SDK não separa esses tokens.

## approvals

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| session_id | uuid FK | |
| org_id | uuid | |
| agent_id | uuid | |
| conversation_id | uuid | |
| person_id | uuid null | quem pediu a ação |
| call_id | text | `callId` da tool call interrompida; liga a decisão ao RunState |
| tool_name | text | |
| arguments | jsonb | |
| status | text | `pending` → `approved` / `rejected` / `expired` |
| decided_by | text null | |
| decided_at | timestamptz null | |
| created_at | timestamptz | |
| expires_at | timestamptz | 24 h; o sweep marca `expired`, tratado como rejeição |

- A decisão é consumida via `UPDATE ... WHERE id=$1 AND status='pending' RETURNING`.
- Se 0 linhas forem afetadas, a decisão é ignorada (replay).
- Enquanto a sessão de **uma conversa** está `awaiting_approval`, a run daquela conversa só consome eventos `approval.decided`. Os outros eventos dela esperam a retomada; as outras conversas do mesmo agente seguem normalmente.
- O pedido sai pela outbox com `kind='approval_request'` e `body = { address, text, approvalId }`. O clique gera `approval.decided` com `source_id = interaction:<id>`.
- `required_role` e `decided_by_person_id` entram na fase 14.

## Eventos de sistema da fatia 8

| kind | origem | conversa | run |
|---|---|---|---|
| `session.compact` | a run que passou do limite | a mesma | iniciador `system`; sem `send`; grava o `summary` e fatos na memória |
| `memory.dream` | rotina de dreaming do agente (`event_kind = 'memory.dream'`) | conversa própria `uuidv5('dream:<agentId>')` | iniciador `routine`; tools restritas (abaixo); teto de gasto da rotina |
| `memory.extract` | o commit de uma run com mensagem de pessoa (desde 2026-11-22) | a mesma, com a pessoa | iniciador `system`; modelo `fast`, sem tools, saída por schema; grava no escopo `person` |

- A rotina declara `event: memory.dream` no frontmatter; o import usa a conversa `uuidv5('dream:<agentId>')` e cria o timer sem pessoa, então a run escreve no escopo `agent`. A run usa o modelo `strong`, até 30 turnos (`DREAM_MAX_TURNS`), e recebe o bloco "Passada de dreaming" (regras, notas mudadas e sessões com itens novos desde a última run da rotina, tamanho da wiki, ordem de fundir quando passa do teto, tarefas do lint). `memory_search` busca nas sessões das outras conversas do agente e `session_read` aceita `session_id`, só nessa run.
- A run de `memory.dream` monta o agente com a interseção entre a lista `tools` da versão e o conjunto do dreaming (as tools `read`, `memory_search`, `session_read`, `memory_write`). `memory_write` nessa run só aceita `wiki/*` e `notes/*` do escopo `agent` (função pura). Nunca `instructions.md`, `notes/index.md` do contexto injetado de outros escopos nem `profile.md`.
- Só agente `active` dispara a rotina (regra da fatia 7).
- `memory.extract` (2026-11-22): `source='system'`, `source_id = extract:<id da primeira mensagem do lote>` (dedupe), `payload = { messages: [{ text, at }] }` com as mensagens comuns da pessoa (sem comando de controle), até 20. Entra na mesma transação do commit da run, só quando a run terminou (`sent`, `silent` ou `deferred`), o agente tem `memory_write`, o modo só leitura está desligado, a run não é de dreaming, o escopo de escrita é `person` e `MEMORY_EXTRACT` está ligado. A run lê `instructions.md` e `notes/index.md` da pessoa, pede ao modelo `{ instructions, notes }` (cada item com `rule`, `replaces` e o número da mensagem) e aplica por função pura (`planExtraction`): uma linha por regra em `instructions.md`, substituindo a linha contradita e sem repetir; nota `notes/<tema>.md` com evidência (data e hora da mensagem) e `Status: confirmado`, mais a linha do índice. A escrita usa a versão otimista.
- Compactação e extração são tarefas de manutenção: num lote com evento de pessoa, saem do lote e esperam a volta seguinte da drenagem; sem pessoa, roda uma tarefa por vez (um tipo, uma pessoa).
- Decisões de 2026-11-21: resumo com o modelo `fast`, dreaming com o `strong`; rotina de dreaming diária às 3h no fuso do dono, teto fixo de US$ 0,20; `session_read` e `memory_search` nos agentes `ferro` e `arquivista`.

## Origem e retenção

- Nota, página da wiki e resumo guardam em `sources` (ou em `covers_through_seq`, no resumo) os itens da sessão de onde vieram. O shell preenche `sources` a cada escrita por função pura (`sourcesOf`): os números de item das linhas `Evidência:` viram `{ sessionId, seq }` da sessão da run, e as entradas do campo `sources` do frontmatter (lista YAML) viram `{ path }` para caminhos de memória ou `{ sessionId, seq }` para `session:<id>#<seq>`. Numa passada de dreaming, o `sessionId` gravado é o da sessão do dreaming, mesmo quando a evidência cita item de outra conversa (limite conhecido).
- "Nunca apagar" vale dentro do prazo de retenção da tabela (política na fase 14).
- Excluir uma pessoa (fase 14) expurga as sessões das conversas dela e todo arquivo de memória cujo `sources` aponta para itens dessas sessões, junto do escopo `person` dela.
