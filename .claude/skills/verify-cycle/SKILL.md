---
name: verify-cycle
description: Verifica de ponta a ponta o ciclo do agente always-on (inbox → worker → sessão → outbox), dedupe, timers e recuperação após crash. Usar após mudanças em src/core, ao fechar uma fatia do roadmap, ou quando pedirem "verificar ciclo", "testar PoC", "critério de sucesso".
---

# Verify cycle

Prova os critérios de sucesso da PoC (`.claude/memory.md`). Não corrige nada: só reporta o que passou e o que falhou, com evidência.
Pule os checks de fatias ainda não implementadas e marque-os como `SKIP`.

## Pré-requisitos

```bash
docker compose up -d
docker compose ps                       # postgres e redis "running"
npm run build && npx tsc --noEmit
```

Suba a app em background (`npm run start:dev`) e espere o health/log de pronto.
Use `psql postgresql://agent:agent@localhost:5432/agent` para as consultas.
Os nomes de tabela e de endpoint abaixo seguem o `CLAUDE.md`. Ajuste se o código divergir e reporte a divergência.

## Checks

1. **Ciclo básico**
   - Envie um evento de mensagem pelo endpoint de webhook (veja a rota no código).
   - Espere: `events.status = 'done'`, uma sessão atualizada e 1 linha na `outbox`.
2. **Dedupe**
   - Reenvie o mesmo `source_id`.
   - Espere: nenhuma linha nova em `events` e nenhuma run nova.
3. **Lote**
   - Envie 3 eventos em menos de 1 s para o mesmo agente e a mesma conversa.
   - Espere: **1 run** (log/trace) e **1 mensagem** na outbox.
4. **Worker único**
   - Dispare eventos para o mesmo agente e a mesma conversa em paralelo.
   - Espere: nunca duas runs simultâneas daquele par (logs com timestamps ou advisory lock).
5. **Crash recovery**
   - Envie um evento e mate o processo durante a run (`kill -9`). Suba de novo.
   - Espere: o evento é reprocessado até `done`, sem resposta duplicada.
6. **Timer**
   - Peça um follow-up curto (ex.: 1 min) ou insira em `timers`.
   - Espere: no vencimento, um evento na inbox e depois uma run. O timer fica `done` (follow-up) ou com `due_at` avançado (schedule).
7. **Memória**
   - Ensine uma preferência e reinicie a app (nova sessão).
   - Espere: a preferência é respeitada.
8. **Approval**
   - Acione uma tool com `needsApproval`.
   - Espere: a run termina, o RunState fica salvo e o pedido vai para a outbox.
   - Aprove (evento de resposta). Espere: a run retoma e a tool executa **1 vez**.
   - Reenvie a mesma aprovação. Espere: ela é ignorada.
9. **Redis**
   - `docker compose exec redis redis-cli CONFIG GET maxmemory-policy` deve retornar `noeviction`.
   - `CONFIG GET appendonly` deve retornar `yes`.
10. **Dois agentes no mesmo canal**
    - No mesmo canal, mande uma mensagem citando um agente e outra citando o outro (`npm run inject -- --agent=<slug>` serve para o teste sem Discord).
    - Espere: duas sessões abertas para a mesma `conversation_id`, uma por `agent_id`; a resposta de cada um sai com o nome dele; e a memória escrita por um não aparece no prompt do outro
      (`select agent_id, scope, path from memory where org_id = '<org>'`).
11. **Aprovação não trava o outro canal**
    - Acione uma tool com `needsApproval` no canal A e, sem decidir, mande uma mensagem no canal B para o mesmo agente.
    - Espere: a sessão de A fica `awaiting_approval` e a de B responde normalmente. Depois, decida em A e veja a run de A retomar.
12. **Orçamento pausa e `continue` libera**
    - Suba a app com um orçamento mensal minúsculo (ex.: `MONTHLY_BUDGET_USD=0.000001 npm run start:dev`) e mande uma mensagem.
    - Espere: o modelo não é chamado; a sessão fica `paused` com `pause_reason = 'monthly'`; um aviso de orçamento vai para a outbox; o recibo em `run_usage` tem `outcome = 'paused'` e `model_calls = 0`.
    - Isso exige algum gasto no mês. Num mês sem recibos para o agente, a 1ª run chama o modelo, e a pausa só vale a partir da seguinte.
    - Mande outra mensagem qualquer. Espere: ela fica `pending` e nenhuma run nova chama o modelo.
    - Mande `continue`. Espere: uma run com as duas mensagens no lote, resposta na outbox, sessão `active` e recibo `completed` com custo maior que zero.
    - O teto por resposta e as 2 liberações automáticas estão no teste de integração `pauses a response after two automatic releases and waits for continue`.
13. **Loop cortado**
    - Um loop de verdade não se força com o modelo real; a prova é o teste de integração `warns on a repeated tool call and cuts the run on the fifth repeat` (`npm run test:integration`).
    - Espere: o aviso entra na 4ª chamada ao modelo, a run para antes da 6ª, o recibo fica `stopped`, a sessão continua `active` e a outbox recebe o motivo.
    - Com a app no ar, confira que toda run deixa recibo: `select outcome, model_calls, cost_usd from run_usage order by created_at desc limit 5`.

14. **Rotina dispara no fuso da pessoa**
    - Grave `profile.md` no escopo `person` com `timezone: Asia/Tokyo` e importe uma rotina sem `timezone` (`npm run seed`).
    - Espere: o `due_at` do timer da rotina é o horário da RRULE em Tóquio; ao vencer, o `timer.due` leva o `routineId`, o cabeçalho do evento mostra `Asia/Tokyo` e o recibo tem `initiator_kind = 'routine'`.
    - Teste de integração: `uses the timezone of the person profile in event headers and routine schedules`.
15. **Entrega com falha não avança a memória dependente e gera `outbox.failed`**
    - Faça a run gravar com `memory_write` e `after_delivery: true` e mandar a mensagem para um canal que recusa.
    - Espere: `pending_memory_writes` fica `discarded`, a memória não muda, um evento `outbox.failed` entra na inbox e a resposta a ele sai com `notify_on_failure = false`.
    - Testes de integração: `applies a delivery-dependent write only after the message is sent` e `discards a delivery-dependent write and reports the failure to the agent once`.
16. **Rotina que não rodou gera alerta**
    - Com a app parada no horário de uma rotina (ou a rotina pausada e depois retomada), deixe passar 15 min do `due_at`.
    - Espere: uma linha em `routine_alerts` e um alerta na outbox para o `alert_to`, uma vez só por ocorrência.
    - Teste de integração: `alerts the owner once for a routine occurrence that never ran, counting only since the last control change`.
17. **Teto de tempo avisa no canal**
    - Importe uma rotina com `max_duration_ms: 1` e faça-a vencer.
    - Espere: sessão `paused` com `pause_reason = 'duration'`, aviso "não é um dia sem novidade" na outbox e recibo `paused` com o corte `duration`.
18. **"Pare" interrompe a run sem aplicar efeitos**
    - Durante uma run longa, mande "pare" na mesma conversa.
    - Espere: o evento "pare" fica `done` com `control_intent = 'stop'`; os eventos da run ficam `cancelled`; nada do que ela fez foi gravado; recibo `stopped` com o corte `stop`; aviso "Parei a run como você pediu" no canal.
19. **Pausar tudo segura worker e scheduler; modo só leitura recusa escrita**
    - Mande "pausar tudo": uma mensagem nova fica `pending` e um timer vencido não dispara. Mande "retomar tudo": a mensagem é respondida.
    - Mande uma frase parafraseada (ex.: "segura todos os agentes por enquanto") e confira que o classificador com modelo entende `pause_all`.
    - Mande "modo leitura": a próxima run é montada sem `memory_write` e sem os timers, só com leitura e `send`. Mande "modo escrita" para voltar.
20. **Rotina que tenta escrita fora do escopo pede aprovação**
    - Rotina com `allowed_tools: [send]` que chama `timer_followup`.
    - Espere: a sessão fica `awaiting_approval` com o pedido para `timer_followup`; aprovado, o timer é criado.
21. **Sessão acima do limite gera resumo sem apagar nada, e o agente relê um trecho antigo**
    - Numa conversa, grave uma sessão acima de `COMPACTION_TOKENS` (ex.: suba a app com `COMPACTION_TOKENS=3000` e mande mensagens longas, ou insira itens em `session_items`) e mande uma mensagem.
    - Espere: um evento `session.compact` `done`, um item `kind = 'summary'` com `covers_through_seq` e `Origem: itens a–b`, a contagem de itens `kind = 'item'` igual à de antes e um recibo com `initiator_kind = 'system'`.
    - Pergunte algo que só está num item coberto. Espere: o agente chama `session_read` (ou `memory_search`) e responde certo.
    - Testes de integração: `compacts a session above the limit into a summary item without deleting anything, and saves the facts` e `searches notes and the session with Postgres full-text and rereads an old item by position`.
22. **`kill -9` no meio de uma run longa retoma do checkpoint**
    - Mande uma mensagem que faça o agente ler a memória antes de responder e mate a app (`kill -9`) depois do primeiro `memory_read` e antes da resposta. Suba de novo.
    - Espere: itens com `checkpoint` (`format: 1`) gravados antes do crash; a run do retry não regrava o texto do evento nem refaz o `memory_read` gravado; 1 resposta na outbox.
    - Teste de integração: `resumes a crashed run from the checkpoint of its read-only turns without resending the input or redoing the reads`.
23. **Tempo até a primeira resposta**
    - Depois de uma resposta entregue, `select first_reply_ms from run_usage order by created_at desc limit 1` não é nulo.
    - `npm run stats:latency -- --agent=<slug> --days=1` mostra p50 e p95.
    - Teste de integração: `records the time from the event to the first reply sent and reports p50 and p95`.
24. **Escritas concorrentes no mesmo arquivo não perdem dados**
    - Duas runs de conversas diferentes do mesmo agente gravam o mesmo arquivo.
    - Espere: uma vale, a outra volta para retry com o corte `memoryConflict` e regrava a partir do conteúdo novo.
    - Teste de integração: `retries the second of two concurrent runs writing the same memory file instead of losing the first write`.
25. **Dreaming corrige nota pelo transcript e a wiki cruza duas notas**
    - Grave uma nota errada no escopo `agent`, deixe numa conversa do agente a mensagem que a contradiz e uma segunda nota relacionada, e faça a rotina `<agente>-dreaming` vencer (`update timers set due_at = now() where routine_id = ...`).
    - Espere: a run de `memory.dream` na conversa de dreaming, sem `send` nem timers nas tools, a nota corrigida com evidência, uma página `wiki/*.md` citando as duas notas em `sources`, `wiki/index.md` com o link e o recibo com o modelo `strong` e `initiator_kind = 'routine'`. Depois pergunte ao agente algo que cruza as duas notas.
    - Teste de integração: `runs a dreaming pass in its own conversation that fixes a note from the transcript and links a wiki page`.
26. **Contexto injetado acima do teto é cortado e avisa o agente**
    - Grave um `notes/index.md` com mais de `INJECTED_MAX_LINES` linhas e mande uma mensagem.
    - Espere: o recibo com o corte `injectedContext` e o aviso "a memória carregada passou do teto" na entrada da run.
27. **Fatos marcados sobrevivem ao resumo**
    - `npm run eval:memory` (modelo real, banco de teste).
    - Espere: "Fatos marcados que sobreviveram ao resumo: 100%" no relatório (`evals/memory/report.md`).
29. **Preferência dita uma vez vale na conversa seguinte**
    - Com `MEMORY_EXTRACT` ligado (padrão), mande "a partir de agora responda sempre em inglês" e, numa conversa nova com a mesma pessoa, uma pergunta qualquer.
    - Espere: um evento `memory.extract` `done` na primeira conversa, recibo com iniciador `system`, `instructions.md` da pessoa com a linha nova e nenhum pedido de aprovação; a resposta da segunda conversa sai em inglês, e o prompt de sistema dela termina com `## Preferências`.
    - Teste de integração: `extracts a lasting preference from a person message after the run and loads it as a preference in the next one`. Eval: caso `idioma-depois` do `npm run eval:memory`.
28. **Agente novo só com arquivo; arquivado some do roteamento**
    - Crie `agents/<slug>.md` com a ficha e rode `npm run build && npm run seed`, sem mudar código.
    - Espere: `agent <slug>: created with version 1`; uma mensagem que cita o nome dele gera a run e a resposta com a identidade dele.
    - Rode `npm run agent:status -- --agent=<slug> --status=archived` e mande outra mensagem citando o nome.
    - Espere: o roteamento não escolhe o agente (cai no padrão ou é ignorada), nenhuma run dele começa e `npm run seed` recusa o arquivo.
    - Testes de integração: `imports an agent file idempotently and versions only what changes the behaviour` e `keeps an archived agent out of routing, timers and runs until it is activated again`.

## Relatório

Tabela `check | PASS/FAIL/SKIP | evidência (query, log, id)`.
Em FAIL, cite o arquivo provável (`path:line`) sem editar.
Ao final, atualize o log em `.claude/memory.md` apenas se o usuário pedir.
