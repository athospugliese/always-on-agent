Vamos implementar a fatia 8 do plano de AI coworkers: sessão e memória em camadas (branch feat/slice-8-session-memory, versão 0.10.0).

Pré-requisito: a fatia 7 mergeada na main. Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 6, 7.2, 8.11, 8.12 e 8.13), .claude/docs/references-review.md (seções 6, 7 e 8), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Objetivo:
- A sessão vira um log completo, e a janela de contexto passa a ser só uma visão dela. Nada é apagado.
- Uma run longa que morre no meio retoma do último checkpoint sem repetir efeitos.
- A memória ganha camadas: contexto injetado pequeno, notas com evidência, uma wiki por agente mantida por dreaming e busca em tudo.
- Escritas concorrentes de memória não perdem dados.
- Temos um eval de memória para o modelo em uso.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com o item de resumo na sessão (que posição ele cobre), a marca de checkpoint nos itens da sessão, a coluna do tempo até a primeira resposta no registro de run da fatia 7, o índice full-text para a busca e o formato das páginas `wiki/*.md`. A wiki mora na tabela `memory`, sem tabela nova. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Escrita de memória com versão otimista: a escrita só vale se o `updated_at` gravado for o mesmo que a run leu; senão, a run faz retry. Hoje o `upsert` de `src/core/memory/memory.repository.ts` faz last-write-wins. Teste de integração com duas runs concorrentes de conversas diferentes do mesmo agente escrevendo o mesmo arquivo.
4. Marca de tool só de leitura: cada tool do catálogo declara se é só de leitura. A marca é obrigatória no registro, e as tools atuais recebem o valor certo (`memory_read`, `memory_list`, `timer_list` são de leitura; `send`, `memory_write`, `timer_followup`, `timer_schedule`, `timer_cancel` e `webhook_post` são de escrita).
5. Janela montada por função pura: a run monta o contexto a partir da sessão (último resumo + itens depois dele), sem apagar nada. Resultados de tool com mais de N turnos entram como marcador com o ID do item ("relê com `session_read`"); isso vem antes de gerar resumo. O corte de 40 KB da 6c passa a trazer o ID do item e o deslocamento para buscar o resto. A ordem preserva o cache: conteúdo estável primeiro, volátil no fim. O contexto injetado (`instructions.md` e `notes/index.md` de cada escopo) tem teto de linhas e de bytes; acima do teto, ele é cortado e o agente recebe um aviso para descer o detalhe para uma nota ou página com link. Quando o evento retoma uma tarefa (follow-up ou resposta de delegação), a janela inclui um bloco "tarefa ativa" com o estado da tarefa e a última entrada de progresso.
6. Compactação reversível: acima de um limite de tokens, uma run de sistema grava um resumo como item novo da sessão e salva fatos importantes na memória. Os itens antigos continuam no banco. O limite fica na versão do agente. O prompt de resumo é ajustado primeiro por cobertura e depois por precisão, em traces reais longos: guarda decisões, pendências e tarefas abertas; descarta saídas repetidas.
7. Releitura e busca, as duas só de leitura:
   - `session_read` relê trechos da própria sessão, por posição.
   - `memory_search` busca por texto (full-text do Postgres) em notas, wiki e sessão, e devolve metadados (caminho, título, data, tamanho, trecho), não o conteúdo inteiro. Ela absorve o `memory_list`, para não haver duas tools com o mesmo papel.
   - As duas têm limite de tamanho no resultado.
8. Checkpoint por turno: numa run, cada turno que só usou tools de leitura é gravado na sessão, numa transação curta, com a marca de checkpoint. Efeitos de escrita continuam em buffer até o commit final da run. O formato do checkpoint tem versão, para um deploy não quebrar a retomada. No retry, a run parte do último checkpoint sem reenviar a entrada nem refazer as leituras já gravadas. Confira na doc do SDK como retomar uma run a partir da sessão; se o desenho não couber, pare e me mostre as opções. A aprovação diferida continua funcionando como hoje.
9. Tempo até a primeira resposta: do evento gravado até a primeira linha da outbox enviada, gravado por run. Um comando ou consulta mostra p50 e p95 por agente.
10. Limites na versão do agente: os limites das guardas da 6c (anti-loop, corte de resultado, tetos), o limite de compactação e o teto do contexto injetado são lidos da versão do agente, com padrão por env. Se a 6c já fez parte disso, só confira.
11. Notas com evidência e instrução de leitura:
    - O prompt base de todo agente passa a mandar ler o índice e as notas relevantes antes de agir.
    - O prompt também manda escrever nota como regra + como o agente sabe que vale (IDs dos itens da sessão) + status `confirmado` ou `não confirmado`.
    - `memory_write` no escopo da pessoa recusa fato sem evidência, por função pura. Notas sobre o próprio trabalho do agente não têm essa exigência.
12. Wiki por agente mantida por dreaming:
    - Uma rotina da fatia 7 por agente gera o evento `memory.dream`, numa conversa própria.
    - A run de dreaming usa só tools de leitura, `memory_search` e escrita em `wiki/*` e `notes/*`. Ela nunca escreve no contexto injetado.
    - A run corrige notas pelo transcript, cria e liga páginas com `[[página]]`, mantém `wiki/index.md`, junta duplicadas e consolida o que mudou desde a última passada.
    - Lint por função pura: links para páginas inexistentes e páginas sem link de entrada viram tarefa da passada seguinte.
    - Teto de tamanho: se a wiki passar de uma fração configurável do material de origem, a passada funde e resume em vez de criar.
    - Teto de gasto próprio (fatia 7) e custo em `run_usage`.
    - `wiki/index.md` entra no índice do contexto injetado como link, não como conteúdo.
13. Origem e retenção: notas, páginas da wiki e resumos guardam os IDs dos itens da sessão de onde vieram. Documentar no data-model.md a regra: "nunca apagar" vale dentro do prazo de retenção, e excluir uma pessoa (fase 14) expurga a sessão e o que derivou dela.
14. Eval de memória: comando `npm run eval:memory` que roda fora do CI, com o modelo real. Inclui casos que conferem se fatos marcados sobrevivem ao resumo. Cada caso é uma sessão nova, e a memória é carregada de um caso para o outro. O relatório mostra a nota por caso, a taxa de leitura da memória e o ganho com e sem memória. Os casos ficam versionados no repositório.
15. Acrescentar ao verify-cycle:
    - check 21: sessão acima do limite gera resumo, nenhum item apagado, e o agente relê um trecho antigo com `session_read`;
    - check 22: `kill -9` no meio de uma run longa; o retry parte do checkpoint, sem repetir leitura gravada nem efeito;
    - check 23: tempo até a primeira resposta registrado e consultável;
    - check 24: duas escritas concorrentes no mesmo arquivo de memória não perdem dados;
    - check 25: uma nota errada é corrigida pelo dreaming a partir do transcript, e a wiki responde uma pergunta que cruza duas notas;
    - check 26: contexto injetado acima do teto é cortado e avisa o agente;
    - check 27: fatos marcados numa sessão longa sobrevivem ao resumo.
    Rodar o verify-cycle (todos os checks) e o architecture-reviewer, e corrigir o que apontarem.
16. Fechar: mover as entradas para [0.10.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial:
  - o limite de tokens da compactação e quantos itens recentes entram na janela;
  - o modelo da run de resumo e o modelo do dreaming;
  - o teto de linhas e de bytes do contexto injetado;
  - a cadência e o teto de gasto do dreaming e a fração de tamanho da wiki;
  - o formato da consulta de p50 e p95;
  - quantos casos o eval de memória tem e de onde eles vêm.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: conversas e `conversation_messages` (fase 10), classes completas de tool (fase 9) e políticas (fase 17), marca de conteúdo externo (fase 12), dreaming sobre memória de várias pessoas (fase 14), sandbox.
