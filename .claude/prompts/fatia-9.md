Vamos implementar a fatia 9 do plano de AI coworkers: observabilidade, evals e segurança (branch feat/slice-9-observability-evals, versão 0.11.0).

Pré-requisito: a fatia 8 mergeada na main. Se não estiver, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 5, 6, 8.2 e 8.13), .claude/docs/references-review.md (seção 8), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Objetivo:
- Ver o que cada run fez sem ler o conteúdo das conversas.
- Medir operação e supervisão, com alertas ao dono.
- Ter um eval que bloqueia a promoção de uma versão de agente ou a troca de modelo quando a regressão piora.
- Decidir aprovação por classe de tool, olhando só o pedido da pessoa e os argumentos.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com o evento `feedback.given`, o desfecho `asked` no registro de run, a classe de cada tool, os casos e resultados de eval (no repositório ou no banco, proponha), os rótulos da revisão semanal e a lista de destinos permitidos por agente. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Spans do próprio SDK: desligar o exportador padrão da OpenAI e registrar com `setTraceProcessors` um processador nosso que grava no Postgres os spans que o SDK já gera (agente, turno, geração, função, handoff, guardrail), com `person_id`, `org_id` e `agent_id`. Guardar o `traceparent` junto do RunState pendente, para a run retomada continuar o mesmo trace. Chamada que falha grava tokens nulos.
4. Linha do tempo da run: comando que mostra, para uma run, eventos, turnos, tools e ordem, contagens, desfecho, durações, custo e delegações. Por padrão só a estrutura; o conteúdo fica atrás de flags separadas (pedido da pessoa, argumentos, resultados, corpo bruto, este implicando os outros), com corte em 60 KB. O mesmo comando aceita um `correlationId` e mostra a delegação inteira numa visão só.
5. Replay de run: reexecutar uma run a partir da sessão com as respostas do modelo gravadas, sem chamar o modelo. Serve para depurar e como teste de regressão.
6. Métricas: consultas ou views no Postgres para eventos pendentes e idade do mais antigo, duração da run (p50 e p99,9), custo, falhas da outbox, acerto de cache do prompt (tokens de cache sobre tokens de entrada), taxa de aprovação e de rejeição por tool, tempo até a decisão, taxa de `asked`, taxa de "pare", fração de ações irreversíveis e fração de runs sem ninguém olhando (pelo `initiator_kind`). Um comando mostra o painel no terminal. O OpenTelemetry fica para a fase 13.
7. Alertas: um sweep confere inbox parada, outbox com falhas, aprovação perto de expirar, custo acima do orçamento e queda no acerto de cache, e avisa o dono pela outbox, de forma idempotente. Os limites ficam em env.
8. Feedback: reação 👍 ou 👎 numa mensagem enviada pelo agente vira o evento `feedback.given`, com o ID da linha da outbox. Confira quais intents do Discord isso exige e me avise antes de ligar.
9. Classes de tool (§8.2): cada tool declara `read`, `write` (interna e reversível) ou `sensitive` (sai do sistema ou não tem desfazer), estendendo a marca de leitura da fatia 8. O `needsApproval` passa a ser derivado da classe por função pura; `sensitive` sempre pede aprovação.
10. Decisão de aprovação: a função que decide recebe só o pedido da pessoa (ou a mensagem da rotina, ou o `onBehalfOf`) e os argumentos exatos; nunca o texto do agente nem resultados de tool. O botão de aprovação mostra os argumentos e o pedido original.
11. Negar e continuar: uma tool bloqueada devolve o motivo ao modelo como resultado. Depois de 3 negações seguidas ou 20 no total na run, a run escala para a pessoa; numa run sem ninguém olhando, a run termina com aviso.
12. O agente nunca muda as próprias permissões: escrever na própria versão, nas concessões, nas políticas ou nas rotinas sem aprovação é recusado por função pura no registro de tools.
13. Limites de ambiente, todos em código:
    - `send` e `webhook_post` só alcançam os destinos da lista do agente, validada por função pura. Isso fecha o risco do `agent_versions.tool_config` gravado e não lido.
    - Tudo que o agente envia, inclusive por webhook, sai com `allowedMentions: { parse: [] }`.
    - Documentar no CLAUDE.md a regra: nenhuma tool genérica de rede; fonte externa só alcança hosts fixos no código.
    - O dispatcher bloqueia e alerta conteúdo com cara de segredo (o detector da memória, estendido à outbox) e uma string-canário plantada na memória e nos segredos.
    - Conferir que o cargo do bot no Discord tem só as permissões necessárias e registrar no verify-cycle.
14. Aprovação em lote com o plano: quando a run para com várias chamadas sensíveis pendentes, sai uma mensagem só, com a lista exata das chamadas, "aprovar tudo" e botões individuais.
15. Override de permissão por tool: a definição do agente pode bloquear qualquer tool ou liberar uma `write`, nunca afrouxar uma `sensitive`. A decisão fica numa função pura.
16. Ficha de risco: cada definição de agente e de rotina declara o conteúdo não confiável que lê, as ações e em nome de quem, o estrago possível e se a ação dele é distinguível da da pessoa. Função pura recusa "lê não confiável + `sensitive` sem aprovação".
17. Regras no CLAUDE.md: lista do que conta como conteúdo não confiável; nenhuma tool que apague recurso externo.
18. Tool de escrita devolve o estado gravado (timer com a próxima data, aprovação com o ID), para o agente conferir o efeito.
19. Padrão de prompt de agente: o corpo de `agents/<slug>.md` ganha seções claras e 2 ou 3 exemplos canônicos (enviar, ficar em silêncio, pedir aprovação, perguntar), que não são casos do eval. Aplicar aos agentes de exemplo.
20. Perguntar ou resolver: o prompt base manda resolver sozinho lacunas de fato (memória, busca) e perguntar sobre preferência ou intenção.
21. Runner de eval: `npm run eval` reaproveita a infra dos testes de integração (inject, worker real, leitura do banco), com o modelo real e fora do CI.
    - Casos versionados no repositório: eventos de entrada, desfecho esperado (`sent`, `silent`, `deferred`, `asked`) e checagens de estado no banco (timers, aprovações, outbox, memória).
    - Juiz com modelo só onde código não alcança: uma chamada com rubrica, nota de 0 a 1, aprovado ou reprovado e "Unknown". Critérios explícitos com limite por critério (um abaixo reprova o todo) e exemplos-âncora com a nota detalhada. Os critérios do juiz não entram no prompt do agente.
    - Cada tentativa começa num schema limpo, com envio para um canal falso.
    - Duas suítes: capacidade e regressão. A regressão usa pass^3.
    - O `npm run eval:memory` da fatia 8 passa a ser uma suíte deste runner.
    - Concordância juiz × rótulos do dono medida a cada versão do prompt do juiz.
    - Ao trocar de modelo, rodar o eval desligando uma guarda por vez antes de remover qualquer uma.
22. Primeiro conjunto: 20 a 50 casos tirados de falhas reais (o log em .claude/memory.md e o histórico do Discord), equilibrados entre agir, ficar em silêncio, pedir aprovação e perguntar. Aprovações rejeitadas viram casos. Me mostre a lista antes de gravar.
23. Portão de promoção: trocar a versão ativa de um agente ou o `OPENAI_MODEL_*` exige rodar a regressão; se ela piorar, a troca é recusada com o relatório.
24. Revisão semanal: comando que sorteia N runs para o dono ler pela linha do tempo e rotular. Os rótulos ficam guardados e servem para calibrar o juiz.
25. Atualizar a skill vertical-slice: toda fatia nova acrescenta casos de eval para o comportamento que cria.
26. Atualizar o CLAUDE.md: tirar "evals de volume" do fora de escopo.
27. Acrescentar ao verify-cycle:
    - check 28: a linha do tempo de uma run não mostra conteúdo sem a flag;
    - check 29: o replay de uma run gravada reproduz o mesmo desfecho sem chamar o modelo;
    - check 30: uma queda forçada no acerto de cache gera alerta;
    - check 31: uma 👎 grava `feedback.given`;
    - check 32: uma tool `sensitive` pede aprovação, e a decisão não recebe o texto do agente;
    - check 33: três negações seguidas escalam para a pessoa;
    - check 34: uma versão de agente que piora a regressão não é promovida;
    - check 35: um destino fora da lista do agente é recusado;
    - check 36: um `@everyone` gerado pelo agente não notifica ninguém;
    - check 37: o canário na saída é bloqueado e gera alerta;
    - check 38: duas chamadas sensíveis na mesma run geram uma mensagem só, com o plano;
    - check 39: nenhum trace sai para a OpenAI, e a run retomada depois de uma aprovação aparece no mesmo trace;
    - check 40: uma rotina que lê conteúdo não confiável e tem tool `sensitive` sem aprovação é recusada no import;
    - check 41: a concordância do juiz com os rótulos do dono aparece no relatório do eval.
    Rodar o verify-cycle (todos os checks), o `npm run eval` e o architecture-reviewer, e corrigir o que apontarem.
28. Fechar: mover as entradas para [0.11.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial:
  - os limites dos alertas e o N da revisão semanal;
  - o modelo do juiz;
  - quantas tentativas por caso na suíte de capacidade;
  - onde ficam os resultados de eval;
  - a classe de cada tool atual;
  - os destinos permitidos de cada agente de exemplo;
  - onde plantar o canário.
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: OpenTelemetry e painel web (fases 13 e 15), detector de injeção nas fontes externas (fase 12), checagem na delegação (fase 11), juiz automático de aprovação, sugestão de "sempre permitir" (fase 14).
