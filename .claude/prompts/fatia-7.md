Vamos implementar a fatia 7 do plano de AI coworkers: automações confiáveis (branch feat/slice-7-reliable-automations, versão 0.9.0).

Pré-requisito: as fatias 6a, 6b e 6c mergeadas na main. Se a 6c não estiver na main, pare e me avise.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 6, 7, 8.9, 8.10 e 8.13), .claude/docs/references-review.md (seções 5 e 8), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Objetivo: toda rotina agendada roda no fuso da pessoa, com tetos de turnos, tempo e gasto que avisam em vez de silenciar. Uma entrega que falha não avança a memória que dependia dela e volta ao agente como evento. Uma rotina que não rodou gera alerta. Esta fatia não inclui o digest nem fontes externas: ela prepara a base que o digest (fase 12) vai usar.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Etapas

1. Criar a branch a partir da main atualizada.
2. Desenho primeiro: atualizar o data-model.md com a rotina (agente, conversa `home`, RRULE, fuso, mensagem inicial, teto de gasto, acesso a cada escopo de memória e arquivos de memória exigidos, escopo de tools e destinos permitidos), a ligação entre rotina e timer, o registro de cada run (desfecho `sent`, `silent`, `deferred`, `paused` ou `failed`, e o que foi cortado) e as escritas de memória pendentes na outbox. Avalie estender o `run_usage` da 6c em vez de criar tabela nova. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Rotina declarada em arquivo, no mesmo formato da definição de agente da 6b (Markdown com frontmatter), com import idempotente para o banco. O import cria ou atualiza o timer de schedule da rotina. O evento `timer.due` leva o ID da rotina, e a run usa a mensagem inicial, o teto e o acesso à memória declarados nela. O acesso é aplicado no shell: `memory_write` num escopo `read_only` devolve erro ao modelo.
4. Fuso da pessoa: lido da memória da pessoa, com fallback no `DEFAULT_TIMEZONE`. O cabeçalho do evento e a expansão da RRULE usam esse fuso. Isso resolve o risco "Timezone vem de DEFAULT_TIMEZONE" do memory.md.
5. Tetos e pausa visível:
   - Teto de duração por run (env com override por rotina). Confira na doc do SDK como abortar uma run em andamento.
   - Uma run que bate o teto de turnos, de tempo ou de gasto termina `paused` e avisa no canal. A decisão fica numa função pura.
   - Teto de gasto padrão da rotina: múltiplo da mediana de custo das últimas N runs dela em `run_usage`, calculado por função pura, com piso por env enquanto não houver N runs.
6. Efeito só depois da entrega: `memory_write` aceita marcar a escrita como dependente da entrega. A escrita marcada vai junto das linhas da outbox da mesma run, e o dispatcher a aplica na mesma transação do `markSent`, respeitando o fencing. Na falha definitiva, ela é descartada. Se a run não envia nada, a escrita marcada é aplicada no commit da run.
7. Falha de entrega volta ao agente: a falha definitiva da outbox grava o evento `outbox.failed` na inbox da conversa de origem, na mesma transação do `markFailed`. Uma falha ao entregar a resposta a um `outbox.failed` não gera outro evento.
8. Registro de cada run: desfecho (`sent`, `silent`, `deferred`, `paused`, `failed`), cortes e iniciador (`initiator_kind`: `person`, `routine`, `handoff` ou `system`) gravados na transação da run.
9. Heartbeat: um sweep confere se cada ocorrência de rotina vencida gerou uma run registrada dentro do prazo. Se não gerou, manda um alerta ao dono pela outbox, idempotente por ocorrência.
10. Memória exigida ilegível: se um arquivo exigido pela rotina não existir ou não puder ser lido, a run termina sem chamar o modelo e avisa o dono.
11. Interromper e pausar:
    - "Pare" da pessoa numa conversa aborta a run em andamento daquela conversa. Os efeitos em buffer são descartados, e os eventos daquela run ficam cancelados, sem retry.
    - Pausar tudo: flag global consultada pelo worker e pelo scheduler, ligada e desligada por comando do dono. Ao retomar, as ocorrências perdidas seguem a política atual (pular).
    - Pausa por agente e modo só leitura: pausar um agente sem parar os outros, e desligar de uma vez todas as tools de escrita de um agente ou de todos.
12. Escopo da rotina como âncora da autorização: numa run de rotina, só as tools e destinos declarados na rotina rodam sem nova aprovação; qualquer outra escrita pede aprovação. Aprovar a rotina é aprovar esse escopo. A decisão fica numa função pura.
13. Acrescentar ao verify-cycle os checks 14 (rotina dispara no fuso da pessoa), 15 (entrega com falha não avança a memória dependente e gera `outbox.failed`), 16 (rotina que não rodou gera alerta), 17 (teto de tempo avisa no canal), 18 ("pare" interrompe a run sem aplicar efeitos), 19 (pausar tudo segura worker e scheduler; modo só leitura recusa escrita) e 20 (rotina que tenta escrita fora do escopo pede aprovação). Rodar o verify-cycle (todos os checks) e o architecture-reviewer, e corrigir o que apontarem.
14. Fechar: mover as entradas para [0.9.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial: onde fica o fuso na memória da pessoa, o múltiplo e o N da calibração do teto, o prazo do heartbeat, o nome do comando de import das rotinas e como a pessoa diz "pare" e "pausar tudo" (palavra, comando ou botão).
- Não abra PR nem faça merge sem eu pedir.
- Fora do escopo: digest, fontes externas, marca de conteúdo externo e conversas (fase 10).
