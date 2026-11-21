Vamos implementar a fatia 9b do plano de AI coworkers: evals (branch feat/slice-9b-evals, versão 0.12.0).

Pré-requisito: a fatia 9a mergeada na main. Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 6 e 8.13, tabela "Evals"), .claude/docs/references-review.md (seção 8), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Objetivo:
- Ter um eval que mede se o agente acerta entre enviar, ficar em silêncio, pedir aprovação e perguntar.
- Bloquear a promoção de uma versão de agente ou a troca de modelo quando a regressão piora.
- Calibrar o juiz com os rótulos do dono.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com os casos e resultados de eval (no repositório ou no banco, proponha) e os rótulos da revisão semanal. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Runner de eval: `npm run eval` reaproveita a infra dos testes de integração (inject, worker real, leitura do banco), com o modelo real e fora do CI.
    - Casos versionados no repositório: eventos de entrada, desfecho esperado (`sent`, `silent`, `deferred`, `asked`) e checagens de estado no banco (timers, aprovações, outbox, memória).
    - Juiz com modelo só onde código não alcança: uma chamada com rubrica, nota de 0 a 1, aprovado ou reprovado e "Unknown". Critérios explícitos com limite por critério (um abaixo reprova o todo) e exemplos-âncora com a nota detalhada. Os critérios do juiz não entram no prompt do agente.
    - Cada tentativa começa num schema limpo, com envio para um canal falso.
    - Duas suítes: capacidade e regressão. A regressão usa pass^3.
    - O `npm run eval:memory` da fatia 8 passa a ser uma suíte deste runner.
    - Concordância juiz × rótulos do dono medida a cada versão do prompt do juiz.
    - Ao trocar de modelo, rodar o eval desligando uma guarda por vez antes de remover qualquer uma.
4. Primeiro conjunto: 20 a 50 casos tirados de falhas reais (o log em .claude/memory.md e o histórico do Discord), equilibrados entre agir, ficar em silêncio, pedir aprovação e perguntar. Aprovações rejeitadas viram casos. Me mostre a lista antes de gravar.
5. Portão de promoção: trocar a versão ativa de um agente ou o `OPENAI_MODEL_*` exige rodar a regressão; se ela piorar, a troca é recusada com o relatório.
6. Revisão semanal: comando que sorteia N runs para o dono ler pela linha do tempo e rotular. Os rótulos ficam guardados e servem para calibrar o juiz.
7. Atualizar a skill vertical-slice: toda fatia nova acrescenta casos de eval para o comportamento que cria.
8. Atualizar o CLAUDE.md: tirar "evals de volume" do fora de escopo.
9. Acrescentar ao verify-cycle:
    - check 40: uma versão de agente que piora a regressão não é promovida;
    - check 41: a concordância do juiz com os rótulos do dono aparece no relatório do eval.
    Rodar o verify-cycle (todos os checks), o `npm run eval` e o architecture-reviewer, e corrigir o que apontarem.
10. Fechar: mover as entradas para [0.12.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial:
  - o N da revisão semanal;
  - o modelo do juiz;
  - quantas tentativas por caso na suíte de capacidade;
  - onde ficam os resultados de eval.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: evals de delegação (fase 11), juiz automático de aprovação, simulação de pessoa com modelo.
