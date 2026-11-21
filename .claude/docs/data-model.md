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
| created_at | timestamptz | |

- `UNIQUE (agent_id, version)`. Linhas **imutáveis**: mudar a ficha, as instruções, o modelo ou as tools cria uma versão nova e move o ponteiro.
- `description` fica na versão, e não em `agents`, porque muda o comportamento (quem é escolhido pelo roteamento): precisa de histórico, de rollback pelo ponteiro e do portão de eval da fatia 9b. `display_name` e `avatar_url` são aparência e continuam em `agents`.
- Migration: `description text not null default ''`, e o default é removido na mesma migration. As versões que já existem ficam com a ficha vazia (linhas imutáveis, sem backfill de texto); o primeiro `npm run seed` com `description` no arquivo cria a versão seguinte. Ficha vazia só existe em versão legada: o frontmatter exige de 1 a 400 caracteres.
- Import e export em Markdown com frontmatter (`agents/<slug>.md`): o frontmatter traz `slug`, `display_name`, `description`, `model`, `tools` e `tool_config`, e o corpo do arquivo é o `instructions`. O arquivo é a fonte de autoria; o banco continua sendo a única fonte da verdade em runtime. Detalhes em `agents.md`.
- O agente do SDK é montado por run a partir da versão ativa (`buildAgentSpec`).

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
| item | jsonb | `AgentInputItem` |
| created_at | timestamptz | |

- `PK (session_id, seq)`. Implementação da `Session` do Agents SDK.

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
| updated_at | timestamptz | versão otimista; conflito vira retry da run |

- `UNIQUE NULLS NOT DISTINCT (org_id, scope, agent_id, person_id, path)` (Postgres 15+; o projeto usa o 17).
- O escopo `person` é o par **(pessoa, agente)**: são as preferências daquela pessoa com aquele agente, por isso as duas colunas estão preenchidas.
- `CHECK` por escopo: `org` exige `agent_id` e `person_id` nulos; `agent` exige `agent_id` e `person_id` nulo; `person` exige as duas.
- Carregados no início de toda run: `instructions.md` + `notes/index.md` de cada escopo que existir.
- `profile.md` no escopo `person`: frontmatter com dados da pessoa que o shell lê sem passar pelo modelo. Hoje só `timezone` (IANA, ex.: `America/Sao_Paulo`), com fallback no `DEFAULT_TIMEZONE`. Usado no cabeçalho dos eventos e na expansão da RRULE.
- Ordem no prompt: **org → agente → pessoa**, a mais específica por último. Conflito explícito: pessoa vence agente, que vence org.
- A escrita em escopo `org` exige aprovação (hoje vale a regra de `instructions.md`; papel de admin entra na fase 14).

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
| cuts | jsonb default '[]' | o que foi cortado ou bateu teto: `[{ kind, detail }]`, `kind` em `responseBudget`, `monthlyBudget`, `routineBudget`, `turns`, `duration`, `repeatedCall`, `toolErrors`, `toolOutput`, `requiredMemory`, `stop` |
| initiator_kind | text | `person` / `routine` / `handoff` / `system` |
| initiator_id | uuid null | pessoa ou rotina que iniciou |
| routine_id | uuid null | rotina da run, se houver |
| occurrence_due_at | timestamptz null | ocorrência da rotina que gerou a run; o heartbeat procura por ela |
| created_at | timestamptz | |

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
