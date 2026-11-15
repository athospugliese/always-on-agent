# Glossário

Um termo por conceito. Use exatamente estes nomes no código, nas tabelas e nos logs.

| Termo | Significado | Não chamar de |
|---|---|---|
| **event** | Algo que aconteceu e precisa de atenção; linha em `events` | message, job, task |
| **inbox** | Conjunto de events `pending` de um usuário | queue |
| **trigger** | Job BullMQ `run:<userId>` que só acorda o worker | event, task |
| **run** | Uma execução do agente que consome um lote de events | job, execution, turn |
| **turn** | Uma chamada ao modelo dentro de uma run (`maxTurns`) | step, run |
| **session** | Transcript persistido (`session_items`) entre runs | conversation, thread, context |
| **memory** | Arquivos duráveis por usuário (`memory`) | state, notes (genérico) |
| **timer** | Disparo futuro: `followup` (uma vez) ou `schedule` (recorrente) | cron, reminder |
| **scheduler** | Processo que transforma timers vencidos em events | cron |
| **approval** | Pedido diferido de autorização para uma tool | confirmation |
| **deferred** | Run encerrada aguardando approval | paused, blocked |
| **outbox** | Mensagens a entregar (`outbox`) | notifications |
| **dispatcher** | Processo que entrega a outbox no canal | sender |
| **channel** | Meio de entrada e saída com o usuário (Telegram etc.) | provider |
| **tool** | Função exposta ao modelo via `tool()` do SDK | action, function |
| **slice** | Feature em `src/features/<nome>` | module (genérico) |
| **core** | Infra compartilhada em `src/core` | shared, common |
| **pure core** | Funções puras em `*.core.ts` | utils, helpers |
| **effect** | Dado devolvido pelo pure core e executado pelo shell | side effect (no código) |
