Vamos implementar a fatia 8 do plano de AI coworkers: sessão como log (branch feat/slice-8-session-log, versão 0.10.0).

Pré-requisito: a fatia 7 mergeada na main. Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 6, 7.2 e 8.11), .claude/docs/references-review.md (seção 6), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Objetivo: a sessão vira um log completo, e a janela de contexto passa a ser só uma visão dela. Uma sessão grande é resumida sem perder nada, e o agente consegue reler o passado. Uma run longa que morre no meio retoma do último checkpoint sem repetir efeitos. Cada run registra o tempo até a primeira resposta.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com o item de resumo na sessão (que posição ele cobre), a marca de checkpoint nos itens da sessão e a coluna do tempo até a primeira resposta no registro de run da fatia 7. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Marca de tool só de leitura: cada tool do catálogo declara se é só de leitura. A marca é obrigatória no registro, e as tools atuais recebem o valor certo (`memory_read`, `memory_list`, `timer_list` são de leitura; `send`, `memory_write`, `timer_followup`, `timer_schedule`, `timer_cancel` e `webhook_post` são de escrita).
4. Janela montada por função pura: a run monta o contexto a partir da sessão (último resumo + itens depois dele), sem apagar nada. A ordem preserva o cache: conteúdo estável primeiro, volátil no fim.
5. Compactação reversível: acima de um limite de tokens, uma run de sistema grava um resumo como item novo da sessão e salva fatos importantes na memória. Os itens antigos continuam no banco. O limite fica na versão do agente.
6. Releitura: tool só de leitura `session_read` para o agente reler trechos antigos da própria sessão, por posição ou por texto, com limite de tamanho no resultado.
7. Checkpoint por turno: numa run, cada turno que só usou tools de leitura é gravado na sessão, numa transação curta, com a marca de checkpoint. Efeitos de escrita continuam em buffer até o commit final da run. No retry, a run parte do último checkpoint sem reenviar a entrada nem refazer as leituras já gravadas. Confira na doc do SDK como retomar uma run a partir da sessão; se o desenho não couber, pare e me mostre as opções. A aprovação diferida continua funcionando como hoje.
8. Tempo até a primeira resposta: do evento gravado até a primeira linha da outbox enviada, gravado por run. Um comando ou consulta mostra p50 e p95 por agente.
9. Limites na versão do agente: os limites das guardas da 6c (anti-loop, corte de resultado, tetos) e o limite de compactação passam a ser lidos da versão do agente, com padrão por env. Se a 6c já fez isso, só confira.
10. Acrescentar ao verify-cycle os checks 18 (sessão acima do limite gera resumo, nenhum item apagado, e o agente relê um trecho antigo com `session_read`), 19 (`kill -9` no meio de uma run longa: o retry parte do checkpoint, sem repetir leitura gravada nem efeito) e 20 (tempo até a primeira resposta registrado e consultável). Rodar o verify-cycle (todos os checks) e o architecture-reviewer, e corrigir o que apontarem.
11. Fechar: mover as entradas para [0.10.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial: o limite de tokens da compactação, quantos itens recentes entram na janela, o modelo da run de resumo e o formato da consulta de p50 e p95.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: conversas e `conversation_messages` (fase 9), classes completas de tool e políticas (fases 11 e 16), sandbox.
