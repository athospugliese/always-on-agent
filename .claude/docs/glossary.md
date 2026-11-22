# Glossário

Um termo por conceito. Use exatamente estes nomes no código, nas tabelas e nos logs.

| Termo | Significado | Não chamar de |
|---|---|---|
| **event** | Algo que aconteceu e precisa de atenção; linha em `events` | message, job, task |
| **inbox** | Conjunto de events `pending` de um par agente e conversa | queue |
| **trigger** | Job BullMQ `run-<agentId>-<conversationId>` que só acorda o worker | event, task |
| **run** | Uma execução do agente que consome um lote de events | job, execution, turn |
| **run usage** | Recibo de tokens, duração e custo de uma run (`run_usage`), calculado pela tabela de preço do modelo | billing, cost log |
| **turn** | Uma chamada ao modelo dentro de uma run (`maxTurns`) | step, run |
| **session** | Transcript persistido (`session_items`) de um agente numa conversa | conversation, thread, context |
| **memory** | Arquivos duráveis por escopo (`memory`) | state, notes (genérico) |
| **preferences** | Seção `## Preferências` no fim do prompt de sistema, com o `instructions.md` de org, agente e pessoa; vence o corpo do agente, as regras de todo agente e as tools | user prompt, overrides |
| **memory preamble** | Mensagem `user` do início da run com o índice das notas, o link da wiki e os blocos de tarefa ativa e de dreaming; nunca gravada na sessão | context, system memory |
| **compaction** | Run de sistema (`session.compact`) que grava um item `summary` cobrindo os itens antigos da sessão, sem apagar nada | truncation, pruning |
| **extraction** | Run de sistema (`memory.extract`) que grava no escopo da pessoa as preferências permanentes das mensagens dela | learning, long-term memory (genérico) |
| **dreaming** | Passada diária de curadoria offline da memória do agente (`memory.dream`): corrige notas, mantém a wiki e registra propostas | consolidation, cleanup |
| **proposal** | Preferência vista pelo dreaming no transcript e ainda não gravada, em `notes/propostas.md` com `Status: não confirmado`; nunca vira instrução sozinha | suggestion, draft instruction |
| **org** | Tenant; dona dos agentes, das pessoas e de toda consulta (`orgs`) | tenant, workspace (no código) |
| **person** | Ser humano da org (`people`); identidades externas em `person_identities` | user, owner |
| **agent** | Agente que executa runs (`agents`); identidade de entrada e de saída | bot, assistant |
| **agent version** | Ficha, instruções, modelo e tools de um agente num instante (`agent_versions`, imutável) | config, profile |
| **agent directory** | Fachada de leitura dos agentes (`AgentDirectory`): `resolve`, `resolveVersion`, `listActive`, `findBySlug`. Sempre lê o Postgres; não existe cache nem registry de agentes em memória | agent registry, agent cache |
| **agent card** | Ficha do agente: slug, nome e `description` (o que ele faz e quando chamá-lo), lida da versão ativa (`AgentCard`). É o que o roteamento e a delegação veem | profile, bio, agent spec (que é a montagem da run) |
| **agent spec** | Resultado puro de `buildAgentSpec` para uma run: instruções montadas, tools selecionadas, modelo e config por tool | agent config, agent card |
| **archived agent** | Agente aposentado (`agents.status = 'archived'`): não roteia, não dispara timer, não roda e o import recusa o slug. Nunca é apagado. `disabled` é o desligado que espera voltar | deleted, removed, paused (que é controle de operação) |
| **conversation** | Onde o trabalho acontece: canal, thread ou DM; `conversation_id` nos events | channel (que é o meio), room |
| **scope** | Alcance de um arquivo de memória: `org`, `agent` ou `person` | level, tier |
| **routing** | Escolha do agente que recebe uma mensagem, por função pura | dispatch (que é a outbox) |
| **routine** | Rotina agendada de um agente, declarada em `routines/<slug>.md` (`routines`), com schedule, fuso, mensagem inicial, tetos e escopo | job, cron, automation |
| **initiator** | Quem originou a run: `person`, `routine`, `handoff` ou `system` (`run_usage.initiator_kind`) | author, trigger |
| **control intent** | Intenção de controle de uma mensagem de pessoa (`stop`, `continue`, `pause_all`, ...), decidida por regras em código e, se elas não decidem, pelo modelo `fast` (`events.control_intent`) | command (genérico) |
| **stop request** | Pedido de "pare" para a run em andamento de uma conversa (`stop_requests`) | cancel, kill |
| **read-only mode** | Modo só leitura da org ou do agente: a run monta o agente sem as tools de escrita, exceto `send` | safe mode |
| **timer** | Disparo futuro: `followup` (uma vez) ou `schedule` (recorrente) | cron, reminder |
| **scheduler** | Processo que transforma timers vencidos em events | cron |
| **approval** | Pedido diferido de autorização para uma tool | confirmation |
| **deferred** | Run encerrada aguardando approval | blocked, paused (que é outro estado) |
| **paused** | Sessão parada por orçamento (`sessions.status = 'paused'`), aguardando o comando `continue` | deferred, blocked, suspended |
| **budget** | Tetos de custo: por resposta (com liberações automáticas) e mensal por agente | quota, limit (genérico) |
| **outbox** | Mensagens a entregar (`outbox`) | notifications |
| **dispatcher** | Processo que entrega a outbox no canal | sender |
| **channel** | Meio de entrada e saída com o usuário (Discord etc.) | provider |
| **tool** | Função exposta ao modelo; sempre nasce de `defineTool` | action, function |
| **tool definition** | O que `defineTool` devolve e o `ToolRegistry` guarda: a tool do SDK pronta mais os metadados (classe, aprovação, destino, config) | tool config, tool spec (que é a entrada da factory) |
| **tool class** | Onde o efeito da tool cai: `read` (só lê), `stage` (dentro do sistema, aplicado no commit da run) ou `external` (sai do sistema) | tool type, permission level |
| **built-in tool** | Tool que serve um primitivo do core (`send`, `memory_read`, `memory_search`, `memory_write`, `session_read`); mora em `src/core/tools/builtin/` e continua declarada no agente | core tool, default tool |
| **tool config** | Trecho de `agent_versions.tool_config` de uma tool, validado pelo schema dela (ex.: os webhooks que o agente pode usar) | settings, options |
| **branded ID** | ID de entidade com tipo próprio (`AgentId`, `ConversationId`...), criado só pelos construtores de `src/core/shared/ids.ts` | typed id, opaque id |
| **slice** | Feature em `src/features/<nome>` | module (genérico) |
| **core** | Infra compartilhada em `src/core` | shared, common |
| **pure core** | Funções puras em `*.core.ts` | utils, helpers |
| **effect** | Dado devolvido pelo pure core e executado pelo shell | side effect (no código) |
