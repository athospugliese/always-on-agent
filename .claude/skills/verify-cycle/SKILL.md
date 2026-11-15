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
   - Envie 3 eventos em menos de 1 s para o mesmo usuário.
   - Espere: **1 run** (log/trace) e **1 mensagem** na outbox.
4. **Worker único**
   - Dispare eventos para o mesmo usuário em paralelo.
   - Espere: nunca duas runs simultâneas daquele usuário (logs com timestamps ou advisory lock).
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

## Relatório

Tabela `check | PASS/FAIL/SKIP | evidência (query, log, id)`.
Em FAIL, cite o arquivo provável (`path:line`) sem editar.
Ao final, atualize o log em `.claude/memory.md` apenas se o usuário pedir.
