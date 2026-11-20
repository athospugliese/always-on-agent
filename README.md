# Always-on Agent

PoC de um agente "always-on" baseado no artigo da Anthropic [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents).

O agente não roda continuamente. Ele dorme e acorda para **runs** curtas: recebe eventos, trabalha numa sessão persistida, grava o estado e volta a dormir. A interface com o usuário é um bot do Discord.

## Como funciona

```
Discord / timers ──▶ inbox (Postgres) ──▶ trigger (BullMQ) ──▶ worker ──▶ agente (OpenAI Agents SDK)
                                                                  │
                                         Discord ◀── dispatcher ◀─┴── outbox (Postgres)
```

- **Inbox:** toda fonte grava eventos no Postgres, com dedupe por agente e ID de origem. Nenhuma fonte chama o agente direto.
- **Worker:** uma run por agente e conversa, protegida por advisory lock. Processa os eventos pendentes daquele par em lote numa única run.
- **Agentes:** definidos no banco, com versões imutáveis. Cada versão tem instruções, modelo e um subconjunto das tools. Os arquivos em [agents/](agents/) são a definição revisável em PR, importada pelo `npm run seed`.
- **Sessão:** o transcript fica no Postgres. A run é atômica: sessão, outbox, memória, timers e status dos eventos são gravados numa só transação.
- **Memória:** instruções e notas entram no início de toda run, nos escopos organização, agente e pessoa, do mais geral para o mais específico.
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
npm run build
npm run seed
npm start
```

Preencha no `.env` pelo menos:
- `OPENAI_API_KEY`;
- `DISCORD_BOT_TOKEN`;
- `DISCORD_OWNER_ID`: o único usuário cujas mensagens viram eventos.

O bot responde a DMs e menções.

`npm run seed` é idempotente: ele garante a organização, o dono, os agentes de [agents/](agents/) e a memória base (`instructions.md` e `notes/index.md`) sem sobrescrever o que já estiver gravado. Quando um arquivo de agente muda, ele cria uma versão nova e a ativa; as versões antigas ficam no histórico.

Os agentes respondem em canais de servidor por um webhook por canal, com o nome e o avatar de cada um. Para isso o bot precisa da permissão `Manage Webhooks`. Em DM a resposta sai com a identidade do bot e o nome do agente no início do texto.

Para testar sem o Discord, injete um evento direto na inbox:

```bash
npm run inject -- --owner=<discordUserId> --channel=<channelId> --text="oi"
npm run inject -- --agent=arquivista --channel=<channelId> --text="anota isso"
```

Sem `--agent`, o evento vai para o agente `ferro`. No Discord, o agente é escolhido pelo nome dele no texto e, se nenhum for citado, pelo agente padrão do canal (`DISCORD_DEFAULT_AGENT`, que começa em `ferro`).

## Testes

```bash
npm test                  # unitários (pure core)
npm run test:integration  # ponta a ponta com modelo roteirizado; requer Postgres e Redis
```

Os testes de integração usam o banco `agent_test` e um `QUEUE_PREFIX` próprio, então podem rodar com a app no ar.
O banco é criado na primeira subida do container do Postgres e, se já existir volume, pela preparação da suíte, que também aplica as migrations.
Para apontar para outro banco, use `TEST_DATABASE_URL` — a suíte recusa qualquer banco cujo nome não termine em `_test`.

O mesmo conjunto roda no CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)), com Postgres e Redis como services e sem nenhum segredo.

## Estrutura

```
src/core/       inbox, worker, sessão, memória, agentes, org, scheduler, aprovações, outbox
src/features/   chat, discord, memory, timers, webhooks
```

O código segue functional core, imperative shell: decisões em funções puras (`*.core.ts`) e efeitos nas classes do Nest.

Mudanças: [CHANGELOG.md](CHANGELOG.md).
