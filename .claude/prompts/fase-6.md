Vamos implementar a fase 6 do plano de AI coworkers: 6a (base de engenharia), 6b (agentes como entidade) e 6c (guardas de run). Cada parte é uma fatia, com branch, versão e fechamento próprios.

Antes de qualquer código, leia: .claude/CLAUDE.md, .claude/memory.md, .claude/docs/coworkers-plan.md (seções 1, 3, 6, 7 e 8.9), .claude/docs/data-model.md, .claude/docs/openai-agents-sdk.md, .claude/docs/glossary.md e as skills vertical-slice, git-workflow e verify-cycle. Siga tudo o que está lá: Nest + Fastify, Drizzle, BullMQ só como trigger, functional core / imperative shell, Result, nenhum comentário no código.

Cada etapa termina com tsc + lint + testes passando, um commit e uma entrada no CHANGELOG.md no mesmo commit.

## Fatia 6a: base de engenharia (branch feat/slice-6a-engineering-base, versão 0.6.0)

Objetivo: o PR roda o CI completo, e os testes de integração rodam com a app no ar.

1. Criar a branch a partir da main atualizada.
2. Banco de teste: um banco `agent_test` no mesmo Postgres do docker compose, criado na subida do container. Os testes de integração usam só esse banco, com migrations aplicadas antes da suíte. Manter o QUEUE_PREFIX próprio.
3. Seeds: um script `npm run seed` idempotente para o ambiente local. Por enquanto ele só garante o usuário dono; a 6b acrescenta org, pessoa e agentes.
4. CI no GitHub Actions: Node pelo `.nvmrc`, `npm ci`, lint, tsc, testes unitários e testes de integração com Postgres 17 e Redis 7.4 como services, e `npm run build`. Nenhum segredo real: o teste de integração usa o ScriptedModel e não chama a OpenAI.
5. Provar: rodar `npm run test:integration` com `npm run start:dev` no ar, sem falha. Rodar o architecture-reviewer.
6. Fechar: mover as entradas para [0.6.0] com a data, atualizar o roadmap e o log em .claude/memory.md, commit final e push da branch. Pare e me peça para abrir o PR.

## Fatia 6b: agentes como entidade (branch feat/slice-6b-agents, versão 0.7.0)

Objetivo: dois agentes no mesmo Discord, cada um com instruções e tools próprias, sem misturar sessão e memória, e uma aprovação pendente num canal não trava o outro canal.

1. Criar a branch a partir da main com a 6a mergeada.
2. Desenho do schema primeiro: atualizar o data-model.md com `orgs`, `people` e `person_identities` (uma linha cada por enquanto), `agents`, `agent_versions` e as colunas `org_id`, `agent_id`, `person_id` e `conversation_id` nas tabelas atuais, conforme §3 e §7 do plano. Me mostre o diff do data-model.md e espere meu ok antes da migration.
3. Migration em três passos (§7.2): colunas nulas → backfill (org padrão, o dono vira pessoa, o agente atual vira o agente padrão, `conversation_id` derivado do canal) → `NOT NULL` e troca de índices. Dedupe passa a `UNIQUE (agent_id, source, source_id)`. Cada passo é um commit e precisa funcionar com o código da etapa anterior.
4. Core: inbox, claim, lock e trigger por `(agent_id, conversation_id)`. Chave do advisory lock em bigint (`hashtextextended`), jobId sem `:`. `awaiting_approval` passa a valer só para a conversa. Timers e aprovações herdam a conversa em que foram criados. `schema_version` nos eventos, com handlers aceitando a versão atual e a anterior.
5. Agentes: definição no banco (`agents` + `agent_versions` imutáveis, versão ativa por ponteiro), import e export em YAML. O ToolRegistry continua global; cada versão de agente escolhe um subconjunto de tools. O agente do SDK é montado por run a partir da versão ativa. O RunState pendente grava a `agent_version_id`. Se a versão mudou, a retomada usa a versão gravada; se ela não existir mais, a aprovação é rejeitada com mensagem clara.
6. Memória por agente. Ordem no prompt e precedência conforme §7.2, só com os escopos que existem nesta fatia.
7. Discord: o roteamento escolhe o agente por função pura, nesta ordem: nome do agente no texto → agente padrão do canal → ignorar. A saída usa o canal `discord-agent`: webhook por canal com `username` e `avatar_url` do agente, criado e reaproveitado pelo bot (decisão em §7 do plano). Em DM, sai com a identidade do bot e o nome do agente no início do texto. `npm run inject` aceita `--agent`. O seed cria dois agentes de exemplo.
8. Atualizar o CLAUDE.md: a regra "uma inbox por usuário" e o exemplo de jobId passam a ser por agente e conversa.
9. Acrescentar ao verify-cycle os checks 10 (dois agentes, sessão e memória separadas) e 11 (aprovação pendente num canal, outro canal responde). Rodar o verify-cycle (todos os checks) e o architecture-reviewer, e corrigir o que apontarem.
10. Fechar: [0.7.0], roadmap e log no memory.md, commit final e push. Pare e me peça para abrir o PR.

## Fatia 6c: guardas de run (branch feat/slice-6c-run-guards, versão 0.8.0)

Objetivo: toda run tem custo registrado, uma run que estoura o orçamento fica `paused`, e um loop forçado de tool é cortado.

1. Criar a branch a partir da main com a 6b mergeada.
2. `run_usage` gravado na transação da run: modelo, tokens de entrada, saída e cache, duração, custo e evento de origem. Custo pela tabela de preço de cada modelo, não por percentual fixo (§8.9).
3. Orçamento: teto por resposta e mensal por agente. Ao estourar, a run fica `paused`, avisa no canal, e o comando `continue` libera (até 2 liberações automáticas). Aviso a 80% do mensal.
4. Travas anti-loop: mesma chamada com o mesmo resultado avisa na 3ª e para na 5ª; oito erros de tool seguidos param a run. As decisões ficam em funções puras.
5. Resultado de tool acima de 40 KB é truncado com aviso para estreitar a busca.
6. A hora vai no cabeçalho de cada evento, não no topo do prompt.
7. Prioridade: eventos de pessoa e `approval.decided` passam à frente de timers e rotinas no BullMQ.
8. Acrescentar ao verify-cycle os checks 12 (orçamento pausa e `continue` libera) e 13 (loop cortado). Rodar o verify-cycle e o architecture-reviewer, e corrigir o que apontarem.
9. Fechar: [0.8.0], roadmap e log no memory.md, commit final e push. Pare e me peça para abrir o PR.

## Regras

- Não leia nem exiba o .env nem o .env.example.
- Se faltar alguma variável no .env, teste com `npm run inject` e me avise.
- Nada de Co-Authored-By nos commits.
- Ao fim de cada etapa, me mande 1 a 3 linhas com o que foi feito, o commit e o que vem a seguir.
- Se uma decisão não estiver nos docs, pergunte antes de inventar. Em especial: valores padrão de orçamento, nome e avatar dos agentes de exemplo e formato do YAML.
- Não abra PR nem faça merge sem eu pedir.
- O digest (hn-source e discord-source) fica fora desta fase.
