# Modelo de dados

Fonte da verdade do schema. O código (Drizzle, em `src/core/db/schema.ts`) deve bater com este documento.
Mudou aqui → gerar migration (`npx drizzle-kit generate`). Mudou no código → atualizar aqui.

Convenções:
- `id uuid` (gerado pelo shell, nunca no core);
- `timestamptz` em UTC;
- `jsonb` para payloads;
- `status` como `text` + `CHECK`.

## events (inbox)

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | dono da inbox |
| source | text | `discord`, `timer`, `approval`, ... |
| source_id | text | ID da origem; dedupe |
| kind | text | tipo do evento (`message.received`, `timer.due`, `approval.decided`) |
| payload | jsonb | |
| status | text | `pending` → `processing` → `done` / `failed` |
| attempts | int default 0 | |
| run_id | uuid null | run que consumiu o evento |
| created_at | timestamptz | |
| processed_at | timestamptz null | |

- `UNIQUE (source, source_id)`.
- `INDEX (user_id, status, created_at)`.
- Ao claim, `pending` vira `processing` em lote. O worker segura `pg_try_advisory_lock(hashtext(user_id))` (nível de sessão) durante toda a run.
- `processing` órfão (crash) volta para `pending` via sweep, que só age se conseguir o lock do usuário (nenhuma run ativa).
- A run é atômica: itens da sessão, linhas da outbox e `done` dos eventos são gravados numa única transação no fim da run.

## timers

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| kind | text | `followup` / `schedule` |
| due_at | timestamptz | próximo disparo |
| rrule | text null | recorrência (só `schedule`) |
| timezone | text null | |
| payload | jsonb | |
| status | text | `active` → `done` / `cancelled` |
| created_at | timestamptz | |

- `INDEX (status, due_at)`.
- No disparo, insere em `events` com `source='timer'` e `source_id = timer.id || ':' || due_at`, o que torna o disparo idempotente.
- Depois: follow-up vira `done`; schedule tem o `due_at` avançado (ocorrências perdidas durante downtime são puladas).
- `rrule`: RFC 5545 sem `DTSTART`/`TZID` (FREQ=DAILY, WEEKLY ou MONTHLY). A âncora é `created_at`, e o horário é local em `timezone`.
- `payload`: `{ note, replyTo }`. O evento `timer.due` leva `{ timerId, timerKind, dueAt, note, replyTo }`.
- Criação e cancelamento entram na transação da run. Um job atrasado `tick-<id>-<dueMs>` dispara na hora, e o tick periódico (15 s) cobre perdas.

## sessions

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| status | text | `active` / `awaiting_approval` / `closed` |
| pending_state | text null | JSON `{ state, callIds, replyTo }`; `state` = `RunState.toString()` quando aguarda aprovação |
| pending_version | int default 0 | consumo atômico da aprovação |
| created_at / updated_at | timestamptz | |

- Uma sessão `active` ou `awaiting_approval` por usuário: `UNIQUE (user_id) WHERE status <> 'closed'`.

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
| user_id | uuid | |
| path | text | ex.: `instructions.md`, `notes/index.md`, `notes/<topic>.md`, `tasks/<id>.md`, `sent/recent.md` |
| content | text | |
| updated_at | timestamptz | |

- `PK (user_id, path)`.
- Carregados no início de toda run: `instructions.md` + `notes/index.md`.

## outbox

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| channel | text | |
| kind | text | `message` / `approval_request` |
| body | jsonb | |
| status | text | `pending` → `sent` / `failed` |
| attempts | int default 0 | |
| run_id | uuid | |
| created_at / sent_at | timestamptz | |
| locked_until | timestamptz null | lease do dispatcher (45 s); outra entrega só depois que vencer |

- `INDEX (status, created_at)`.
- O dispatcher envia e marca. Uma linha por envio; nunca reenviar `sent`.
- `markSent`/`markFailed` só valem para quem tem o lease atual (`attempts` igual ao do claim).
- Discord: `nonce` = 25 primeiros caracteres do id, com `enforce_nonce`. O Discord só dedupe por alguns minutos, por isso o lease fica em 45 s.
- Webhook: at-least-once (risco aceito). Um crash entre o POST e o `markSent` repete o post.

## approvals

| coluna | tipo | nota |
|---|---|---|
| id | uuid PK | |
| session_id | uuid FK | |
| user_id | uuid | |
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
- Enquanto a sessão está `awaiting_approval`, a run só consome eventos `approval.decided`. Os outros eventos esperam a retomada.
- O pedido sai pela outbox com `kind='approval_request'` e `body = { address, text, approvalId }`. O clique gera `approval.decided` com `source_id = interaction:<id>`.
