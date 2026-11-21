# Revisão de referências (2026-11-20)

Estudo de projetos e fontes parecidos com o nosso, para alimentar o plano em `coworkers-plan.md`.
As ideias adotadas foram levadas ao plano (§8). Aqui fica o que cada fonte faz e as conclusões, para consulta.

Fidelidade: os fatos vêm das páginas e do código lidos. Trechos que a ferramenta só devolveu resumidos ficaram marcados como "resumo" nas leituras originais e podem ter erros. Os valores de algumas constantes não foram vistos.

## 1. Tucano (eduwxyz/tucano)

App desktop (Electron, SQLite local), Apache-2.0, v0.2.43 (2026-11-19). Roda uma "equipe" de agentes sobre CLIs que o usuário já assina (Claude Code, Codex e outras), sem chave de API. Também tem modo servidor (Docker, multiusuário) e um "nó local" que liga o computador da pessoa ao servidor só por conexão de saída.

Lido: `docs/spec-mvp.md` (até a §17 na íntegra), `CHANGELOG.md`, `docs/server.md`, `docs/local-node.md`, `src/core/{db,runs,router,gateway,memory}.ts`.

### Como funciona

- **Run:** cada turno abre a CLI como processo novo. Ao pedir aprovação ou fazer uma pergunta, o turno termina, e a resposta vira um turno novo. Runs em `running` viram `interrupted` ao reabrir o app, com retomada até 12 h depois. São até 4 runs simultâneas, e até 6 quando a resposta é para uma pessoa.
- **Contexto:**
  - Blocos fixos para o cache, com a hora no cabeçalho de cada mensagem, não no topo (92% de cache medido).
  - Resultado de tool cortado em 40 KB, com aviso para estreitar a busca.
  - No máximo 3 imagens por resultado e 6 por turno.
- **Router:**
  - Modelo pequeno, sem tools, com timeout de 60 s.
  - Entrada:
    - um roster com handle, papel e conectores de cada agente;
    - as últimas 10 mensagens, cada uma cortada em início e fim de 800 caracteres;
    - um resumo de uma linha das outras threads.
  - Saída: JSON `{handles, todos, reason}`, com no máximo 2 handles. O parse é tolerante (texto livre, não schema).
  - O router não concede nada: só vê quais conectores cada agente tem.
- **Menções e passagem de vez:**
  - Uma `@` da pessoa aciona até 3 agentes, sem passar pelo router.
  - Quando um agente menciona outro, uma triagem decide se a passagem vale. Agradecimento e confirmação não passam. Agente ocupado só recebe se houver novidade.
  - Cadeia de agentes padrão: 3 (configurável de 1 a 10).
- **Delegação (`pedir`):**
  - Tabela `delegations`, com estado `open`, `done`, `failed` ou `cancelled`.
  - Prazos: cutucão aos 4 min, desistência aos 10 min, expiração aos 60 min.
  - As flags `told`, `late_told` e `parked_told` garantem que cada aviso sai uma vez só.
  - O trabalho acontece numa thread do executor; o resultado volta à origem.
- **Modo objetivo:**
  - Os agentes passam a vez até alguém chamar `concluir_objetivo`.
  - Para em 12 respostas, numa resposta repetida, numa resposta que não passa a vez nem conclui, ou numa falha.
  - O estado fica só em memória e se perde ao fechar o app.
- **Travas anti-loop por run:**
  - mesma chamada com o mesmo resultado: aviso na 3ª, parada na 5ª;
  - 8 erros de tool seguidos: parada;
  - 20 min sem sinal: parada.
- **Aprovação:**
  - Tools têm classe `read`, `write` ou `sensitive`.
  - Hash da chamada canônica (conector, tool, argumentos). Quem executa é o app, com a chamada guardada, nunca o modelo. Uma chamada diferente gera outro pedido.
  - Recusa aceita motivo. Alto risco exige segurar o botão 1,5 s.
  - "Aprovar e sempre permitir" nunca vale para alto risco.
  - Piso de classe vindo do servidor do conector (`cls_floor`), que a configuração local não afrouxa.
  - Tool nova de um conector entra desligada (`is_new`).
- **Memória:**
  - Itens curtos (até 500 caracteres) com escopo pessoa, agente ou projeto. Memória aprendida numa DM fica privada (`private_to`).
  - Estados: `active`, `pending`, `archived` e `forgotten`.
  - A extração só aceita o que a própria pessoa disse ou confirmou, com evidência por número de mensagem.
  - O que foi esquecido entra no prompt de extração e não volta.
  - Atualizar arquiva a versão anterior.
  - Busca por BM25.
- **Resumo de conversa:** consolida em lotes ao passar de N mensagens e mantém as últimas. Threads são resumidas quando ficam quietas por 10 min com pelo menos 3 mensagens novas. O resultado é descartado se a conversa mudou durante a chamada.
- **Custo:**
  - Um recibo por turno, com tokens, cache, ms, custo e o item de trabalho.
  - Orçamento mensal de tokens por agente, em que o cache lido conta 10%.
  - Teto por resposta, com pausa e "Continuar" (até 2 automáticos). Aviso a 80%.
- **Rotinas:** checagem a cada 30 s. Uma rotina perdida roda uma vez só se for de menos de 12 h; nunca acumula; é pulada se a anterior ainda roda. "Pausar tudo" para respostas, rotinas e repasses.
- **Servidor e multiusuário:**
  - Papéis `owner`, `admin` e `member`. Convite com expiração. Chave de dispositivo guardada por hash.
  - Código de pareamento de 10 min.
  - Bloqueio após 20 tokens errados em 10 min.
  - Segredos com AES-256-GCM.
  - Container `read_only` e `cap_drop ALL`.
  - Dados de quem sai da equipe são apagados após 30 dias.
- **Testes:** motor falso (`TUCANO_FAKE_ENGINES=1`), saídas reais de CLI gravadas como fixtures e teste `e2e-kill-restart`.

### Conclusões

O ponto mais maduro do Tucano é a governança: aprovação da chamada exata, classes e pisos de tool, memória com evidência, orçamento e travas anti-loop.

A arquitetura de processo não se aplica ao nosso stack com API: CLI por turno, sessões `--resume` e SQLite local.

A spec está desatualizada em relação ao código: as tabelas `runs` e `steps` não existem, e o router não usa schema.

## 2. OpenBot (CopilotKit/OpenBot)

Workspace self-hosted de "AI coworkers" (MIT): servidor Bun + Hono + Postgres, agentes de qualquer framework via AG-UI, canais Slack, Teams e web. Memória e threads ficam no CopilotKit Intelligence, que tem licença paga para produção.

Lido: `docs/{how-openbot-works,approvals,routines,coworkers,automatic-learning,configuration,architecture}.md`.

### Como funciona

- **Aprovações:**
  - São um gate de política com cartões, não uma fila durável. Não há estados, expiração nem serialização documentados.
  - Tipos que sempre perguntam: apagar, enviar a outras pessoas, compartilhar, publicar, pagar, trocar senha.
  - Ordem de decisão: tipo de ação → regras (a mais restritiva vence) → auto-review → modo vigilante.
  - Respostas possíveis:
    - permitir uma vez;
    - permitir nesta conversa: mesmo bot, tool, destino e conta, só naquela conversa;
    - sempre aqui: vira regra;
    - negar.
  - O tipo é reconhecido pelo nome da ação, nunca pelo conteúdo.
  - O admin pode fechar um tipo para todos.
- **Rotinas:**
  - Formulário com opções fixas, sem RRULE.
  - Intervalo mínimo de 15 min e no máximo 20 rotinas ativas por pessoa.
  - Regra de fadiga: avisa na primeira falha depois de um sucesso e desliga após 10 falhas seguidas.
  - Janelas perdidas são puladas.
  - O líder do sweep é eleito por advisory lock. O disparo é reivindicado em `work_items` com uma chave do minuto devido.
  - A rotina roda como a pessoa que a criou.
- **Bots:**
  - O role é só prompt. Tools vêm de `plugin_grants`.
  - Visibilidade privada ou pública; a publicação para o time é revogável.
  - Chaves são de escrita única.
  - Não há versionamento de bot.
- **Handoff (`message_bot`):**
  - Os parâmetros são tipados: tarefa, restrições e critério de boa resposta.
  - Destino, origem e profundidade são decididos pelo servidor, a partir de uma asserção de execução assinada.
  - Concessão direcional: "Bots it can ask".
  - Profundidade máxima padrão 1, e 3 handoffs por run. Os dois recusam em vez de truncar.
  - A resposta entra na conversa literalmente, com atribuição ao bot, sem novo passe do modelo.
  - Cada hop é uma linha em `work_items`, com lease renovado durante a execução.
  - `ask_person` está sempre disponível.
- **Conversa em grupo:** uma thread por bot e uma transcrição compartilhada.
- **Aprendizado:**
  - Propõe skills a partir de conversas concluídas.
  - Na edição team, exige revisão. Aprovações e rejeições vão para a auditoria.
  - Guidance aprendido nunca concede tools.
- **Auditoria:**
  - Toda linha tem `initiator_kind` (`person`, `routine`, `handoff`, `memory` ...) e `initiator_id`, com o filtro "nobody watching".
  - Export CSV com teto de linhas e proteção contra fórmula.
- **Operação:**
  - Evento `agent.stream_stalled` quando a execução fica 60 s sem sinal.
  - `LISTEN/NOTIFY` no Postgres funciona só como dica: o ouvinte relê a linha.
  - Escritas na API exigem `Idempotency-Key`.
- **Identidade:**
  - Better Auth com OIDC/SAML e SCIM.
  - Admins iniciais definidos por variável de ambiente.
  - Organização inexistente e organização da qual a pessoa não é membro recebem a mesma resposta.
- **Custo:** não há teto de custo, só limites de contagem.

### Conclusões

O OpenBot é forte em produto, identidade e auditoria. Quatro pontos se destacam: procedência do iniciador, fadiga de rotina, escopo das permissões de aprovação e handoff tipado com resposta literal.

Ele não tem aprovação durável nem limite de custo. Nisso, nossa PoC já vai além.

## 3. Outras fontes

| Fonte | O que aproveitar | URL |
|---|---|---|
| MCP `ToolAnnotations` | `readOnlyHint`, `destructiveHint` (true por padrão), `idempotentHint` e `openWorldHint` como base das classes de tool. São hints e não valem quando vêm de servidor não confiável. | https://modelcontextprotocol.io/specification/2025-06-18/schema |
| A2A | Estados da task: `submitted`, `working`, `input-required`, `auth-required`, `completed`, `failed`, `canceled` e `rejected`. `contextId` agrupa tasks. Agent Card com skills e esquemas de segurança. Notificação não é entrega confiável. | https://a2a-protocol.org/latest/specification/ |
| CaMeL / Dual LLM | O modelo com privilégios não lê conteúdo não confiável. Dados com origem marcada. Política determinística antes da ação. | https://simonwillison.net/2025/Apr/11/camel/ |
| Letta memory blocks | Bloco com `label`, `description`, `limit` e `read_only`. Bloco compartilhado é last-write-wins, por isso o recomendado é read-only. | https://docs.letta.com/guides/agents/memory-blocks |
| Letta sleep-time | Consolidação de memória em segundo plano, com memória versionada. | https://docs.letta.com/guides/agents/architectures/sleeptime |
| LangGraph interrupts | Ao retomar, o código antes do interrupt roda de novo. Confirma o nosso desenho de efeitos em buffer com commit único. | https://docs.langchain.com/oss/javascript/langgraph/interrupts |
| DBOS | ID do workflow como chave de idempotência; sleep durável no banco. | https://docs.dbos.dev/typescript/tutorials/workflow-tutorial |
| Inngest AgentKit | Router híbrido: regras por código primeiro, modelo só para o resto, com `callCount` no estado. | https://agentkit.inngest.com/concepts/routers |
| Graphiti (Zep) | Fato com validade temporal: uma contradição invalida o fato antigo sem apagar. | https://help.getzep.com/graphiti/getting-started/overview |
| mem0 | Escrita sem dedupe gera duplicatas. Normalizar e deduplicar sempre. | https://docs.mem0.ai/core-concepts/memory-operations/add |

Ficaram sem verificação: Temporal, Restate, AutoGen, CrewAI, Mastra, OpenHands, Agno, AG-UI e MCP authorization.

## 4. Não adotar

- **Segundo motor de durabilidade** (Temporal, DBOS, Restate) e o **grafo/checkpointer do LangGraph**. Duplicam a fonte da verdade, e o Postgres com inbox e transação única já cobre isso.
- **Grafo de conhecimento completo e banco vetorial.** Infra pesada, contra o princípio de guardar ponteiros e não conteúdo. Validade temporal e BM25 bastam por agora. A wiki em Markdown com links entre páginas (§7) foi adotada: ela mora no store de memória e não exige grafo nem vetores.
- **CaMeL completo** (interpretador restrito). Basta marcar a origem dos dados com uma política pura.
- **Classificador de LLM como única defesa contra prompt injection.** Pode ser uma camada extra, nunca a barreira principal.
- **Router 100% LLM ou chat em grupo livre** (estilo AutoGen). Usar router híbrido com limites.
- **Confiar em annotations de MCP de terceiros** para liberar escrita.
- **Memória compartilhada gravável por vários agentes.**
- **Notificação ou push como entrega.** A entrega continua sendo outbox → inbox.
- **Arquitetura de processo do Tucano** (CLI por turno, `--resume`) e **aprovação sem estado do OpenBot**.

## 5. Building effective agent automations (claude.dev, 08/10/2026)

Artigo de Lance Martin e CJ Avilla: https://claude.dev/blog/building-effective-agent-automations/

Um agente no Claude Managed Agents roda por cron, lê Slack e GitHub, guarda o que mudou desde a última run e posta um resumo no Slack. O código de referência está em `anthropics/claude-quickstarts`, em `managed-agents/daily-brief`.

### Como funciona

- **Arquivos:** `agent.md` (modelo, tools, instruções), `deployment.md` (schedule, fuso, orçamento, mensagem inicial, memórias montadas com `read_only` ou `read_write`), `environment.yaml` (hosts permitidos), dois stores de memória e `vault.yaml`. O comando `ant apply` cria os recursos.
- **Fontes:** só leitura, por MCP ou HTTPS. O sandbox vê um placeholder (`$SLACK_BOT_TOKEN`), e a plataforma troca pela credencial do cofre na saída da rede, só para hosts permitidos.
- **Marcadores:** um por fonte, em `bookmarks.json`. "A common mistake is asking the agent to read a fixed window like 'the last 24 hours.'"
- **Leitura que falha:** se um servidor MCP cai, a run começa sem as tools dele e o agente pode dizer "nada novo". A correção é manter o marcador, escrever com as outras fontes e citar a fonte que falhou no fim.
- **Destino:** antes de postar, confere se o resumo de hoje já está no canal. Só conta como enviado com `"ok": true` e o ID da mensagem. Marcador e registro só avançam depois disso. Na dúvida, a run fica "maybe posted" e nada mais muda.
- **Agente:** passo de decisão ("When unsure, leave it out") e passo de verificação, que recheca cada item na fonte antes de postar.
- **Memória:** `preferences` é escrita pela pessoa e só lida pelo agente. `state` é do agente: marcadores, registro do que foi reportado, um registro por run, propostas de mudança nas preferências e notas sobre cada fonte. As preferências são relidas a cada run; se não puderem ser lidas, o agente para.
- **Guardrails:** tokens só de leitura, hosts permitidos, teto de gasto por run de 3 a 5 vezes o custo normal (a run pausa com `budget_reached`). Os diagramas acrescentam tetos de turnos e de tempo e um "heartbeat that someone watches".
- **Fuso:** o agente pode chamar hoje de "ontem" se calcular no fuso do servidor. O fuso da pessoa vai também na mensagem inicial.

### Conclusões

Confirma o marcador por fonte, a memória guardando ponteiros e a entrega idempotente. A outbox com `nonce` e fencing já cobre o "Already posted?".

O que falta para nós entra na fase 7 (automações confiáveis) e na fase 12 (digest), conforme `coworkers-plan.md` §8.10.

Não adotar: `permission_policy: always_allow` para tools de MCP. Lá isso existe porque ninguém está presente para aprovar; aqui a aprovação diferida resolve.

## 6. Scaling Managed Agents (anthropic.com, 08/04/2026)

Artigo de Lance Martin, Gabe Cemaj e Michael Cohen: https://www.anthropic.com/research/managed-agents

### Como funciona

- **Três peças com interfaces estáveis:** sessão (log append-only de tudo o que aconteceu), harness (o loop que chama o modelo e roteia as tool calls) e sandbox (onde o código roda). Cada uma pode falhar ou ser trocada sem afetar as outras.
- **Interfaces** (tabela do artigo):
  - Session: `getSession(id)`, `getEvents(id)` (pendentes) e `emitEvent(id, event)`. Qualquer log append-only consumível a partir de qualquer ponto e com append idempotente, como Postgres ou SQLite.
  - Orchestration: `wake(session_id)`. Qualquer agendador que chama com um ID e faz retry, como cron ou consumidor de fila.
  - Harness: loop que faz `yield Effect<T>` e grava o progresso na sessão.
  - Sandbox: `provision({resources})` e `execute(name, input) -> String`.
  - Resources: `[{source_ref, mount_path}]`. Tools: `{name, description, input_schema}`.
- **Primeiro desenho, num container só:** o container virou um "pet". Se caía, a sessão se perdia, e depurar exigia shell num ambiente com dados do usuário.
- **Desacoplado:** o sandbox vira tool e é descartável. O harness também: um novo chama `wake`, lê a sessão e retoma do último evento.
- **Credenciais:** no desenho acoplado, uma injeção de prompt só precisava fazer o modelo ler o próprio ambiente. O artigo considera insuficiente restringir o escopo do token. A correção estrutural é o token nunca ser alcançável de onde o código gerado roda: a credencial entra ao montar o recurso (clone do git) ou fica num cofre atrás de um proxy de MCP, com token ligado à sessão.
- **A sessão não é a janela de contexto:** compactar e cortar tomam decisões irreversíveis. A sessão guarda tudo, e `getEvents` permite reler por posição. A transformação do que entra na janela (cache, engenharia de contexto) fica no harness.
- **Escala:** sandbox montado só quando uma tool precisa. O tempo até o primeiro token caiu cerca de 60% no p50 e mais de 90% no p95.
- **Suposições envelhecem:** o reset de contexto que um modelo precisava virou peso morto no seguinte.

### Conclusões

Valida o nosso desenho: log no Postgres, trigger com retry, worker sem estado e tools como interface. O artigo não trata de aprovação humana, timers, memória, outbox, idempotência de efeitos nem protocolo entre agentes; nisso o plano já vai além.

O que falta para nós entra na fatia 8 (sessão como log), conforme `coworkers-plan.md` §8.11.

## 7. The components of agent memory (anthropic.com, 06/11/2026)

Artigo de Lance Martin: https://www.anthropic.com/research/components-of-agent-memory

### Como funciona

- **Definição:** memória é o que o agente aprende com a experiência e guarda entre sessões como contexto legível. Não inclui ajuste de pesos, aprendizado dentro de uma conversa nem compactação.
- **Hierarquia entre sessões**, da base ao topo: transcripts (log pesquisável), notas (observações relevantes escritas pelo modelo), representações (ex.: wikis, páginas ligadas por links) e contexto injetado (carregado em toda sessão).
- **Dreaming:** passada offline que corrige notas comparando com os transcripts, monta representações e decide o que sobe para o contexto injetado. A analogia é a consolidação durante o sono.
- **Memória como previsão:** escrever uma regra é apostar que ela vai valer depois. Uma nota errada desde o início, ou que envelhece, é lida e seguida em sessões futuras.
- **CL-Bench (banco de dados, 30 perguntas, sessão nova por pergunta, gabarito depois de cada resposta):** com memória, Opus 5.5 0,655 → 0,838; Opus 5 0,564 → 0,828; Opus 4.7 0,383 → 0,700; Sonnet 5 0,306 → 0,610; Sonnet 4.6 0,330 → 0,364. Modelos melhores fecham o ciclo: regra + como sabem que vale + respostas anteriores + avisos.
- **Regras fixas de escrita:** "record only failures" reduziu o ganho da memória (Opus 5 −0,234 e Opus 4.7 −0,150 em 3 runs; Sonnet 4.6 −0,020 em 1 run). O modelo mais fraco só ganhou com instrução explícita para ler a memória antes e testar hipóteses (0,364 → 0,641, 3 runs, desvio padrão alto).
- **Relevância (Pokémon):** Sonnet 3.7 escreveu 413 arquivos e ganhou 1 insígnia; Fable 5 escreveu 10 arquivos, com um painel `global.md` (objetivo atual, plano, regras de uso da memória), e ganhou 4. Estado legível na tela não precisa ser guardado; estratégia e plano, sim.
- **Dreaming corrige (Mt. Moon):** uma nota com a direção errada foi corrigida pelo transcript, e o agente avançou; sem a correção, voltou atrás e não passou da montanha.
- **Wiki (documentos da Stainless, 25 perguntas, até 128 passadas):** wiki sozinha foi de 13% a 48%; busca sozinha, 53%; wiki com busca, de 54% a 61%, economizando cerca de 20 mil tokens por pergunta. A wiki foi de 103 páginas e 766 links para 222 páginas e 12.893 links.
- **Wiki (Harvey LAB):** ajudou em perguntas que cruzam documentos (87% contra 73% da busca) e não ajudou em busca dentro de um documento. Numa tarefa, a wiki ficou 1,77 vez maior que o corpus, sem abstrair nada.
- **Escritores concorrentes:** vários agentes num `provisions.md` compartilhado salvaram 41 de 57 fatos; com um dono por página, 57 de 57. Uma segunda passada consertou links para páginas inexistentes.
- **Contexto injetado pequeno:** instrução longa reduz a aderência, e uma nota errada no topo contamina toda sessão. O Claude Code carrega só as primeiras 200 linhas ou 25 KB do `MEMORY.md`, que funciona como índice.
- **Perguntas em aberto do próprio artigo:** quando escrever (na tarefa, perdendo foco, ou no dreaming, com atraso) e como manter a memória atual sem checar tudo. Sugestão não testada: focar no que muda e ajustar a cadência pela frequência de leitura.

### Limites da evidência

- Só modelos Claude. O nosso modelo rápido (`gpt-6-luna`) se parece mais com o modelo mais fraco do teste, que precisou de instrução explícita.
- Poucas runs: Pokémon e Mt. Moon com 1 run por condição; "record only failures" com 1 a 3 runs; CL-Bench com uma tarefa só e gabarito, que o nosso assistente não tem.
- No gráfico da wiki, o eixo é orçamento de dreaming (1M tokens por passada), não gasto medido. O ganho sobre a busca sozinha foi de 8 pontos.
- Nada sobre segurança: os cenários são benignos e com uma pessoa só.

### Conclusões

Confirma guardar ponteiros, a sessão nunca apagada (fatia 8) e o contexto injetado pequeno com aprovação para subir. Adotamos a wiki com dreaming, com tetos de custo e de tamanho, lint de links e escrita só em `wiki/*` e `notes/*`. Regras de segurança da escrita (evidência para fatos sobre a pessoa, marca herdada, aprovação no contexto injetado) continuam, porque o artigo não trata de ataques. Detalhes em `coworkers-plan.md` §8.12.

## 8. Observabilidade, evals e segurança (artigos da Anthropic)

### Demystifying evals for AI agents (09/01/2026)

https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents

- **Vocabulário:** tarefa (entrada + critério de sucesso), tentativa, corretor, transcript, resultado (o estado final, não a fala do agente), harness de eval, suíte.
- **Corretores:** por código (rápido, barato, objetivo, frágil a variações válidas), com modelo (flexível, precisa de calibração com pessoas) e humano (padrão-ouro, caro). Preferir código; juiz com modelo com opção "Unknown" e isolado por dimensão.
- **Capacidade e regressão:** a de capacidade começa baixa; a de regressão fica perto de 100%; casos se formam de uma para a outra.
- **Não determinismo:** pass@k (ao menos um acerto em k) e pass^k (acertar as k). Com 75% por tentativa, pass^3 ≈ 42%.
- **Roteiro:** começar com 20 a 50 casos de falhas reais; tarefas sem ambiguidade e com solução de referência; casos equilibrados entre agir e não agir (o exemplo é a busca web do Claude.ai); tentativas isoladas; avaliar o resultado, não o caminho; ler os transcripts ("0% pass@100" quase sempre é caso quebrado); revisar o eval saturado.
- **Camadas:** evals automáticos, monitoramento em produção, A/B, feedback (raro e enviesado), revisão manual e estudos com pessoas.
- **Limites:** guia prático sem experimento controlado; nada sobre agente que decide sozinho se fala; não diz quantas tentativas nem quanto custa.

### How we built Claude Code auto mode (25/03/2026)

https://www.anthropic.com/engineering/claude-code-auto-mode

- **Problema:** as pessoas aceitam 93% dos pedidos de aprovação.
- **Duas camadas:** um detector de injeção nos resultados das tools antes de entrarem no contexto (acrescenta um aviso, não descarta; desenho não publicado) e um classificador que julga cada ação antes de executar.
- **O que o classificador vê:** só as mensagens da pessoa e as tool calls. O texto do agente e os resultados das tools são removidos; na ablação, incluí-los piorou. Custo: perde a origem dos dados (um ID veio de consulta ou foi inventado?).
- **Níveis:** leitura passa; escrita dentro do projeto passa (revisável pelo git); o resto vai ao classificador, em dois estágios (filtro rápido, depois raciocínio só se acusar).
- **Regras:** escolha do agente não é pedido da pessoa; mais de 20 regras de bloqueio (destruir ou vazar, enfraquecer a segurança incluindo mudar as próprias permissões, cruzar a fronteira de confiança, pular revisão).
- **Negar e continuar:** o bloqueio volta ao modelo com o motivo; depois de 3 negações seguidas ou 20 no total, escala para a pessoa; sem interface, encerra.
- **Delegação:** checagem na ida (pode negar) e na volta (só avisa).
- **Resultados:** 0,4% de alarme falso em 10.000 ações reais; 17% de ações exageradas reais passaram (amostra de 52); 5,7% de vazamentos sintéticos passaram (1.000). Números extraídos do texto, não conferidos nas figuras.
- **Limites:** agente de código, com muitas aprovações por sessão; o próprio artigo diz que não substitui revisão humana cuidadosa em infraestrutura crítica.

### Measuring AI agent autonomy in practice (18/02/2026)

https://www.anthropic.com/research/measuring-agent-autonomy

- **Dados:** cerca de 1 milhão de tool calls da API pública e 500 mil sessões do Claude Code, analisados com ferramenta que preserva a privacidade.
- **Achados:** a run longa do Claude Code (p99,9) foi de menos de 25 min para mais de 45 min em três meses; aprovação automática sobe de cerca de 20% para mais de 40% das sessões com a experiência, e as interrupções sobem de 5% para 9% dos turnos; o agente para para perguntar mais do que as pessoas o interrompem; 80% das tool calls têm alguma proteção, 73% têm humano no loop, 0,8% são irreversíveis.
- **Tese:** supervisão eficaz é estar em posição de intervir quando importa, não aprovar cada ação. Exigir aprovação para tudo cria atrito sem garantir segurança.
- **Recomendação:** monitoramento depois do deploy, visibilidade das ações e mecanismos simples de intervenção.
- **Limites:** quase tudo é engenharia de software, fácil de conferir; correlação, não causa; classificações feitas pelo próprio Claude, que superestima o envolvimento humano.

### How we built our multi-agent research system (13/06/2025)

https://www.anthropic.com/engineering/multi-agent-research-system

- **Desenho:** orquestrador que planeja, cria subagentes em paralelo e consolida; salva o plano na memória antes, porque o contexto pode ser cortado; um agente de citação no fim.
- **Custo:** agente gasta cerca de 4 vezes os tokens de um chat; vários agentes, cerca de 15 vezes. Vale para trabalho paralelizável; não vale quando todos precisam do mesmo contexto.
- **Delegação:** objetivo, formato, orientação de tools e fontes, limites e orçamento de esforço. Regras de escala explícitas no prompt (1 agente com 3 a 10 calls; 2 a 4 com 10 a 15; mais de 10 para pesquisa complexa).
- **Produção:** retomar do ponto da falha; rainbow deployment para runs em andamento; tracing completo monitorando padrões de decisão e estrutura, sem o conteúdo das conversas.
- **Evals:** começar com cerca de 20 consultas reais; uma única chamada de juiz com rubrica, nota de 0 a 1 e aprovado/reprovado foi a mais consistente; revisão humana achou o viés por fazendas de SEO.
- **Apêndice:** avaliar o estado final; resultado de subagente gravado fora, com referência.
- **Limites:** artigo de 2025, da época dos modelos Claude 4; ganhos medidos em eval interno de tamanho não informado; o desenho deles é síncrono.

### How we contain Claude across products (25/05/2026)

https://www.anthropic.com/engineering/how-we-contain-claude

- **Tese:** risco é probabilidade vezes estrago; "the engineering question becomes how to cap the blast radius". Confinar no ambiente primeiro, depois orientar o modelo.
- **Três riscos:** mau uso pela pessoa, comportamento indevido do modelo (escapar do sandbox para terminar a tarefa) e atacante externo (injeção por tools, arquivos ou rede).
- **Três componentes a defender:** ambiente ("if credentials never enter the sandbox, they can't be exfiltrated"), modelo (molda o que o agente tende a fazer, não o que pode) e conteúdo externo ("an audited connector isn't the same as audited data").
- **Padrões por produto:** container efêmero com gVisor (claude.ai); sandbox do sistema operacional no Claude Code, que cortou 84% dos pedidos de aprovação; VM local no Cowork, com o loop do agente no host e a execução na VM.
- **Falhas reais:** config do projeto executada antes do diálogo de confiança; phishing colado pela pessoa vazou credenciais em 24 de 25 tentativas, e só egress e limites de arquivo seguraram; vazamento por um domínio permitido usando a chave do atacante, resolvido por proxy que confere o token da sessão ("every function reachable through any domain on an allowlist is now an attack surface").
- **Em aberto:** memória envenenada que persiste, escalada de confiança entre agentes, identidade própria do agente.
- **Princípios:** confinamento no ambiente antes do modelo; isolamento proporcional à capacidade de supervisão da pessoa; desconfiar de componentes feitos em casa (o proxy e a allowlist próprios foram o que falhou).
- **Limites:** números internos sem amostra nem método; os de robustez são só do Opus 4.7; quase tudo trata de execução de código, que não temos.

### Trustworthy agents in practice (09/04/2026)

https://www.anthropic.com/research/trustworthy-agents

- **Quatro pontos de supervisão:** modelo, harness, tools e ambiente. A discussão foca demais no modelo; um bom modelo ainda é explorado por harness mal configurado, tool permissiva ou ambiente exposto.
- **Controle:** permissão por ação (sempre permitir, pedir aprovação, bloquear); para tarefas longas, mostrar o plano antes (Plan Mode) e aprovar o todo, com intervenção durante a execução.
- **Perguntar ou seguir:** resolver sozinho a lacuna de fato; perguntar sobre preferência ou intenção. "An agent that stops at every possible question will give up most of the autonomy that makes it useful."
- **Segurança:** defesa em camadas, sem garantia; quanto mais aberto o ambiente e mais tools, mais entradas e mais estrago.
- **Ecossistema:** faltam benchmarks independentes de resistência a injeção e de quando o agente expõe incerteza.
- **Limites:** texto de princípios, sem dados novos; privacidade só como princípio; visibilidade de subagentes admitida como não resolvida.

### Zero risk isn't the job: a CISO's guide to agentic AI (17/07/2026)

https://claude.com/resources/articles/ciso-guide-to-agentic-ai

- **Tese:** tornar o risco "legible and bounded", não zerar. Dizer "não" leva a uso escondido, sem telemetria nem botão de desligar.
- **Quatro perguntas por caso de uso:** que conteúdo não confiável lê; que ações faz e em nome de quem; estrago se sair do controle (alcance vezes gravidade); se dá para distinguir a ação do agente da ação da pessoa.
- **Identidade:** entre conta de serviço e credencial da pessoa; o meio (agente com a identidade da pessoa em sistemas que ela não olha) é onde "accountability gets ambiguous".
- **Caso real:** ao trocar de modelo sem mudar tools nem prompt, o agente de incidentes pediu a outro agente que escrevesse a correção; só a revisão humana do PR segurou. Limitar pelo que as tools permitem, não pelo que achamos que o modelo faz.
- **Sete controles:** identidade do IdP; allowlist de conectores; aprovação por tool e por ação ("remove the delete verb"); execução sem credencial que valha roubar, com proxy injetando; allowlist de saída ("a defesa mais forte contra injeção"); telemetria por tool call (tool, servidor, parâmetros, sucesso, duração, identidade, sessão), decidindo antes sobre o conteúdo; desligar em camadas (grupo, escrita do conector, global).
- **Governança:** liberar aos poucos; registro de riscos vivo, com uma pessoa aceitando cada risco; desenhar para o modelo de daqui a seis meses, porque controle em prompt some.
- **Limites:** texto de fornecedor; o dado de 67 dias para conter incidente é de funcionário, não de agente; o caso de incidentes é uma história só.

### Agent observability on the Claude Platform (14/10/2026) e Observability with OpenTelemetry

https://claude.com/resources/articles/agent-observability-on-the-claude-platform e https://code.claude.com/docs/en/agent-sdk/observability

- **Anúncio:** traces OpenTelemetry de Managed Agents, Messages API e SDKs, seguindo as convenções GenAI; beta.
- **Hierarquia do Claude Code:** `interaction` (raiz por prompt) → `llm_request` (modelo, tokens com cache, `ttft_ms`, tentativa, motivo de parada) e `tool` → `tool.blocked_on_user` (decisão `accept`, `reject`, `cancelled`) e `tool.execution` (sucesso, classe do erro). Subagente aninhado na tool que o chamou, com `agent_id`, `parent_agent_id` e `workflow.run_id`. Tool call adiada volta ao trace original.
- **Privacidade:** "telemetry is structural by default". Flags separadas para prompt, detalhes de tool, conteúdo de tool e corpo bruto (este implica os outros); corte em 60 KB com `_truncated` e `_original_length`; identidade do usuário final via `enduser.id` e `tenant.id`.
- **Limites:** nomes `claude_code.*` que "may change between releases"; export falha em silêncio; processo morto perde spans em buffer; chamada que falha não tem tokens.
- **Achado no nosso código:** o `@openai/agents` instala por padrão o exportador de traces da OpenAI, com `traceIncludeSensitiveData ?? true`. O tracing só desliga em `NODE_ENV=test` ou com `OPENAI_AGENTS_DISABLE_TRACING=1`.

### Effective harnesses for long-running agents (26/11/2025)

https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents

- **Problema:** cada sessão começa sem memória. Falhas: fazer tudo de uma vez e acabar o contexto no meio; declarar vitória cedo; marcar como pronto sem testar de ponta a ponta.
- **Solução:** sessão inicial que monta o ambiente (`init.sh`, `claude-progress.txt`, commit inicial) e uma lista de mais de 200 itens em JSON, todos `passes: false`; sessões seguintes fazem um item por vez, terminam com commit e progresso, e começam se situando (`pwd`, progresso, `git log`, lista, teste básico).
- **Proteção da lista:** só por prompt ("unacceptable to remove or edit tests"); JSON porque o modelo sobrescreve menos que Markdown.
- **Verificação:** testar como uma pessoa, com automação de navegador; teste unitário e `curl` não bastaram.
- **Limites:** evidência anedótica, sem taxa de sucesso; específico de código (git, navegador).

### Harness design for long-running apps (24/03/2026)

https://www.anthropic.com/engineering/harness-design-long-running-apps

- **Desenho:** planejador, gerador e avaliador em sessões de horas. O avaliador interage com o app rodando (Playwright) e reprova o sprint se um critério ficar abaixo do limite.
- **Autoavaliação:** "reliably skew[s] positive"; o juiz separado continua generoso, e "out of the box, Claude is a poor QA agent". O que funcionou: critérios explícitos e ponderados, exemplos-âncora com a nota detalhada, ajuste do prompt do juiz comparando o log dele com o julgamento do autor.
- **Contrato antes do trabalho:** gerador e avaliador combinam o que é pronto e como verificar antes de escrever código.
- **Custo:** game maker com um agente em 20 min e $9 contra 6 h e $200 com o harness; estação de áudio em 3 h 50 min e $124,70.
- **Modelos:** reset de contexto saiu no Opus 4.5; sprints e avaliação por sprint no Opus 4.6. "Every component in a harness encodes an assumption about what the model can't do on its own." Tirar um componente por vez.
- **Limites:** um autor, poucos prompts, uma run por exemplo, sem taxa de sucesso nem medida de concordância do juiz.

### Effective context engineering for AI agents (29/09/2025)

https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents

- **Tese:** contexto é recurso finito, com "attention budget"; a recuperação cai aos poucos com mais tokens ("context rot"). Buscar o "smallest possible set of high-signal tokens".
- **Prompt:** nem if-else frágil, nem vago; seções claras; poucos exemplos canônicos em vez de lista de casos extremos.
- **Tools:** mínimas e sem sobreposição; "if a human engineer can't definitively say which tool should be used", o agente também não saberá.
- **Recuperação:** identificadores leves e carga sob demanda, com metadados (caminho, nome, data) como sinal; híbrido com o que é pequeno e sempre relevante carregado antes.
- **Tarefas longas:** compactação (ajustar primeiro por cobertura, depois por precisão; limpar resultados antigos de tool é a forma mais leve), notas estruturadas fora da janela, subagentes que devolvem um resumo de "often 1,000-2,000 tokens".
- **Limites:** de 2025, centrado em Claude; os números de tamanho são observação, não regra.

### Conclusões

Os onze levam à fatia 9 e a ajustes nas fatias 7, 8, 11, 12 e 14, conforme `coworkers-plan.md` §8.13. Os de 2026 sobre aprovação, autonomia e confiança contestam aprovar cada ação; mantemos a pessoa no nível `sensitive`, porque o nosso domínio (mensagens a pessoas, postagens externas) é mais difícil de conferir que código.
