# Always-on Agent

PoC de um agente "always-on" baseado no artigo da Anthropic [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents).

O agente não roda continuamente. Ele dorme e acorda para **runs** curtas: recebe eventos, trabalha numa sessão persistida, grava o estado e volta a dormir. A interface com o usuário é um bot do Discord.

## Como funciona

```
Discord / timers ──▶ inbox (Postgres) ──▶ trigger (BullMQ) ──▶ worker ──▶ agente (OpenAI Agents SDK)
                                                                  │
                                         Discord ◀── dispatcher ◀─┴── outbox (Postgres)
```

- **Inbox:** toda fonte grava eventos no Postgres, com dedupe pelo ID de origem. Nenhuma fonte chama o agente direto.
- **Worker:** um por usuário, protegido por advisory lock. Processa os eventos pendentes em lote numa única run.
- **Sessão:** o transcript fica no Postgres. A run é atômica: sessão, outbox, memória, timers e status dos eventos são gravados numa só transação.
- **Memória:** instruções e notas do usuário entram no início de toda run.
- **Timers:** follow-ups únicos e schedules recorrentes (RRULE + timezone). Quando vencem, viram eventos na inbox.
- **Aprovações:** ações sensíveis pausam a run e pedem aprovação por botões no Discord. A decisão volta como evento e retoma a run.
- **Outbox:** toda saída passa por uma tabela e um dispatcher, com retry e entrega idempotente.

O Postgres é a fonte da verdade. O Redis/BullMQ serve só como gatilho.

## Stack

NestJS (Fastify) · TypeScript · OpenAI Agents SDK · Postgres + Drizzle · BullMQ + Redis · discord.js · Vitest

## Rodando localmente

Requisitos: Node 26 e Docker.

```bash
npm install
cp .env.example .env
docker compose up -d
npx drizzle-kit migrate
npm run build && npm start
```

Preencha no `.env` pelo menos:
- `OPENAI_API_KEY`;
- `DISCORD_BOT_TOKEN`;
- `DISCORD_OWNER_ID`: o único usuário cujas mensagens viram eventos.

O bot responde a DMs e menções.

Para testar sem o Discord, injete um evento direto na inbox:

```bash
npm run inject -- --owner=<discordUserId> --channel=<channelId> --text="oi"
```

## Testes

```bash
npm test                  # unitários (pure core)
npm run test:integration  # ponta a ponta com modelo roteirizado; requer Postgres e Redis
```

## Estrutura

```
src/core/       inbox, worker, sessão, memória, scheduler, aprovações, outbox
src/features/   chat, discord, memory, timers, webhooks
```

O código segue functional core, imperative shell: decisões em funções puras (`*.core.ts`) e efeitos nas classes do Nest.

Mudanças: [CHANGELOG.md](CHANGELOG.md).
