# Plano de longo prazo: espaço de AI coworkers

Evolução da PoC (fatias 1 a 5) para um espaço onde pessoas e vários agentes trabalham juntos.
Este documento é o plano técnico. As decisões que ele exige estão em "Decisões em aberto" e devem ir para `memory.md` quando forem tomadas.

## 1. O que não muda

Os primitivos provados na PoC continuam valendo e são a base de tudo:

- Toda entrada vira evento numa inbox durável no Postgres. Nenhuma fonte chama um agente direto.
- Uma run por vez por inbox (advisory lock). Eventos pendentes entram em lote.
- A run é atômica: sessão, outbox, memória, timers, aprovações e status dos eventos numa transação.
- Timers e aprovações viram eventos. Toda saída passa pela outbox e pelo dispatcher, com entrega idempotente.
- O Postgres é a fonte da verdade. O BullMQ só dispara.
- Functional core, imperative shell; vertical slices; `Result`; sem comentários.

A mudança central é de escopo: hoje a inbox, a sessão e a memória são por usuário. No espaço de coworkers, elas passam a ser por **agente**, dentro de uma **organização**.

## 2. Arquitetura alvo

```
            ┌──────────── control plane (API + UI) ────────────┐
            │ orgs · pessoas · agentes · grants · políticas     │
            │ conversas · aprovações · auditoria · conectores   │
            └───────────────────────┬──────────────────────────┘
                                    │ Postgres
 canais (Discord, Slack, web) ──▶ gateway ──▶ inbox(agente, conversa) ──▶ trigger ──▶ worker
                                                  ▲                          │
                                                  │                    runtime do agente
                                                  │                 (Agents SDK + tools + políticas)
                                                  │                          │
                       agente → agente ◀── dispatcher ◀── outbox ◀──────────┘
                       canal ◀──────────────────┘
```

Processos separados, todos a partir do mesmo código (um entrypoint por papel):

| Processo | Papel | Réplicas |
|---|---|---|
| `api` | Control plane (REST + WebSocket para a UI), webhooks HTTP de canais | N |
| `gateway` | Conexões persistentes de canal (Gateway do Discord, Socket Mode do Slack) | 1 por bot ou shard |
| `worker` | Runs dos agentes (fila `runs`) | N (o lock garante 1 run por agente e conversa) |
| `scheduler` | Timers vencidos → eventos | N (`skip locked`) |
| `dispatcher` | Outbox → canais e outros agentes | N (lease + fencing) |

Hoje tudo roda num processo só. A separação vem por variável de ambiente (`ROLE=api|gateway|worker|...`), sem reescrever módulos.

## 3. Modelo de dados alvo

Tabelas novas:

| Tabela | Conteúdo |
|---|---|
| `orgs` | Organização (tenant). |
| `people` | Pessoa humana; identidades externas em `person_identities` (Discord ID, Slack ID, e-mail). |
| `memberships` | Pessoa ↔ org, com papel (`owner`, `admin`, `member`). |
| `agents` | Agente: `org_id`, nome, instruções base, modelo, tools habilitadas, status. |
| `agent_versions` | Histórico imutável das instruções e tools (auditoria e rollback). |
| `agent_grants` | Quem pode acionar quem: agente → agente e pessoa → agente, com escopo. |
| `conversations` | Conversa (canal, thread ou DM), com participantes humanos e agentes. |
| `conversation_participants` | Pessoas e agentes na conversa. |
| `conversation_messages` | Transcript canônico da conversa: o que cada pessoa e cada agente disse, com autor. É separado da sessão do agente. |
| `connectors` | Integração por org (Slack, GitHub, webhook), com referência a credencial. |
| `credentials` | Referência a segredo num cofre externo. Nunca o segredo em texto. |
| `policies` | Regras allow/deny por org, agente e tool. |
| `audit_log` | Append-only: quem fez o quê, por qual agente, em qual run, com qual aprovação. |

Tabelas que entram junto com a fase que as usa: `run_usage` (6), `agent_requests` e `objectives` (11), `memory_revisions` e `memory_tombstones` (14).

Mudanças nas tabelas atuais:

- `events`, `sessions`, `memory`, `timers`, `outbox` e `approvals` ganham `org_id` e `agent_id`. O `user_id` vira `person_id` quando houver pessoa envolvida.
- `events`, `timers` e `approvals` ganham `conversation_id`. Todo trabalho pertence a uma conversa (ver §7.1, "Trabalho sem conversa").
- A inbox e o lock passam a ser por `(agent_id, conversation_id)`. A chave do advisory lock é um `bigint` derivado do par (`hashtextextended`).
- A sessão passa a ser `(agent_id, conversation_id)`: um agente tem um transcript por conversa, não um global. A sessão guarda o raciocínio e as tool calls do agente; o que foi dito na conversa fica em `conversation_messages`.
- A memória ganha escopo: `org` (compartilhada), `agent` (do agente) e `person` (preferências de cada pessoa com aquele agente).
- `approvals` ganha `required_role` e `decided_by_person_id`.
- Isolamento por tenant: todas as consultas filtram `org_id`. Avaliar Row Level Security do Postgres para impedir vazamento entre orgs.

## 4. Conexão entre agentes

### Princípio

Um agente nunca chama outro diretamente. A mensagem vira um evento na inbox do destinatário, gravado na transação da run de quem enviou. É o mesmo caminho de qualquer outra entrada, com as mesmas garantias: dedupe, atomicidade, retry e uma run por vez.

Como os dois agentes estão no mesmo Postgres, não há passo de outbox nem de dispatcher. O evento de B é gravado no mesmo commit da run de A, e o trigger de B dispara depois do commit. Se o commit falha, o evento não existe. A outbox com `channel='agent'` fica só para agentes remotos (§9, interoperabilidade).

### Fluxo

1. O agente A chama a tool `message_agent({ to, kind, body })`. O `kind` é `request` (pede trabalho) ou `notify` (só informa).
2. A tool valida o pedido em função pura: o grant existe, os limites não estouraram e o destino está ativo. Se passar, entra no plano da run como evento para B.
3. No commit da run de A, o evento é inserido em `events` de B, com `source='agent'` e `source_id = <runId>:<índice da chamada>`. A conversa do evento é a conversa de delegação da tarefa (`delegation:<correlationId>`), para o pedido não travar nem poluir as conversas de B com pessoas.
4. B processa o evento `agent.message` na próxima run dele.
5. Se era `request`, B responde com `message_agent({ to: A, kind: 'reply', inReplyTo })`. A resposta chega a A como um novo evento.
6. A retoma o trabalho com a resposta. Quando precisa esperar, A deixa um follow-up de timeout (`timer_followup`) para não esperar para sempre.

### Envelope do evento

```json
{
  "kind": "agent.message",
  "from": { "agentId": "...", "runId": "..." },
  "to": { "agentId": "..." },
  "conversationId": "...",
  "correlationId": "...",
  "inReplyTo": null,
  "messageKind": "request",
  "depth": 1,
  "body": "texto ou JSON validado",
  "onBehalfOf": { "personId": "..." }
}
```

- `correlationId` liga todas as mensagens de uma mesma tarefa, para tracing.
- `depth` aumenta a cada salto.
- `onBehalfOf` carrega a pessoa que originou a tarefa. Permissões e aprovações usam essa pessoa, nunca o agente intermediário.

### Proteções

- **Grants.** A só envia para B se `agent_grants` permitir. Sem grant, a tool devolve um erro ao modelo e nada é enviado.
- **Limites.** Profundidade máxima (ex.: 3) e número máximo de mensagens por run e por `correlationId`. Ao estourar, a mensagem é recusada e o agente é avisado.
- **Loops.** Recusar mensagem cujo `correlationId` já passou pelo destino com o mesmo `inReplyTo`. Detectar ciclos A → B → A acima do limite.
- **Conteúdo de outro agente é dado, não instrução.** Ele entra na run de B marcado como mensagem de agente, e o prompt de B diz isso explicitamente. Tools sensíveis continuam exigindo aprovação humana, venha o pedido de quem vier.
- **Aprovação.** Quando B precisa de aprovação para cumprir um pedido de A, o pedido vai para a pessoa em `onBehalfOf`, ou para quem tem o papel exigido. B fica `awaiting_approval`; A segue livre.

### Padrões de colaboração

| Padrão | Como |
|---|---|
| Delegar | A envia `request` a B e espera a `reply` (assíncrono, com follow-up de timeout). |
| Orquestrar | Um agente coordenador divide a tarefa, envia `request` a vários agentes e consolida as respostas. Estado da tarefa em `memory` (`tasks/<correlationId>.md`). |
| Conversa em grupo | Vários agentes participam de uma `conversation`. Cada um recebe só as mensagens em que é mencionado ou que casam com uma regra de interesse, para evitar ruído e custo. |
| Especialista interno | Para subtarefas curtas e sem estado próprio, `agent.asTool()` do SDK dentro da mesma run, sem passar pela inbox. Mais barato, mas sem isolamento. O especialista só recebe tools `read`; tool de escrita dentro dele escaparia da aprovação e da auditoria do agente que o chama. |

## 5. Ambiente

### Local

- `docker compose` com Postgres, Redis e, opcionalmente, todos os processos da app.
- Banco de teste separado (`agent_test`) e `QUEUE_PREFIX` próprio. Hoje os testes compartilham o banco com a app.
- Seeds: uma org, uma pessoa e dois agentes de exemplo.
- `npm run inject` passa a aceitar `--agent`.

### Containers e deploy

- Um `Dockerfile` multi-stage (build com SWC, imagem final enxuta, usuário não root). O processo é escolhido por `ROLE`.
- Destinos: Railway para começar (um serviço por papel, Postgres e Redis gerenciados); Kubernetes com Helm quando houver vários clientes.
- Migrations rodam num job antes do deploy, nunca no boot da app.
- `gateway` com uma réplica por bot (ou sharding do Discord). Os outros papéis escalam horizontalmente.

### Segredos e credenciais

- Segredos da plataforma (banco, Redis, chaves de LLM) num gerenciador de segredos do provedor.
- Credenciais de conectores por org num cofre (Vault, AWS Secrets Manager ou equivalente). A tabela `credentials` guarda só a referência.
- O agente nunca vê segredo: as tools recebem um handle, e o shell resolve a credencial na hora da chamada (proxy de credenciais).

### CI/CD

- Pipeline: lint, `tsc`, testes unitários, testes de integração com Postgres e Redis como services, e build da imagem.
- Verificar se as migrations batem com `data-model.md`.
- Deploy automático para staging; produção por aprovação manual.
- Ambientes: `local`, `staging`, `production`, cada um com banco, Redis e chaves próprios.

### Observabilidade

- OpenTelemetry com spans por run, tool call, entrega e mensagem entre agentes, ligados por `runId` e `correlationId`.
- Métricas: eventos pendentes por inbox, idade do evento mais antigo, duração e custo de run (tokens), aprovações pendentes, falhas da outbox.
- Logs estruturados (JSON), sem conteúdo de mensagem por padrão.
- Bull Board (`@bull-board/fastify`) protegido no `api`.
- Alertas: inbox parada, outbox com falhas, aprovação perto de expirar, custo acima do orçamento.

### Custo e limites

- Orçamento de tokens por org e por agente, checado antes da run, com estado `paused` quando estourar.
- Rate limit por canal e por agente na outbox, aproveitando o dispatcher.

## 6. Fases

Cada fase é uma ou mais fatias ponta a ponta, com o mesmo processo de sempre: branch, commits verificados, changelog, verify-cycle e architecture-reviewer.

A fase 6 é dividida em três partes, porque concentra a migração de schema e tudo que as fases seguintes pressupõem.

| Fase | Entrega | Critério de saída |
|---|---|---|
| 6a. Base de engenharia | CI (lint, `tsc`, testes unitários e de integração com Postgres e Redis como services), banco de teste `agent_test` separado, seeds | PR roda o CI completo; `npm run test:integration` passa com a app no ar |
| 6b. Agentes como entidade | Migration em três passos (§7.2) com org, pessoa e agente padrão; `agents` + `agent_versions`; `conversation_id` derivado do canal, thread ou DM; lock por agente e conversa; tools por agente; `schema_version` nos eventos; versão do agente no RunState pendente | Dois agentes no mesmo Discord, cada um com instruções próprias, sem misturar sessão e memória |
| 6c. Guardas de run | `run_usage`, orçamento, travas anti-loop, corte de resultado de tool, hora no cabeçalho do evento, prioridade para pessoas (§8.9) | Run que estoura o orçamento fica `paused`; um loop forçado de tool é cortado |
| 7. Automações confiáveis | Rotina declarada em arquivo, fuso da pessoa, teto de duração da run, pausa sempre visível, teto calibrado pelo uso, efeitos aplicados só após a entrega, `outbox.failed` de volta ao agente, heartbeat de rotina, registro de cada run com desfecho e iniciador, falha ao ler preferências para a run (§8.10); pausar tudo, pausa por agente, modo só leitura, interromper uma run em andamento com "pare", escopo da rotina como âncora de autorização (§8.13) | Rotina roda no fuso da pessoa; "pare" interrompe a run sem aplicar efeitos; pausar tudo segura worker e scheduler; entrega que falha não avança a memória dependente e avisa o agente; rotina que não rodou dispara alerta; run que bate um teto avisa em vez de ficar em silêncio |
| 8. Sessão e memória em camadas | Compactação reversível (resumo como item novo, janela montada a cada run, nada apagado), tool de releitura do histórico, checkpoint por turno em runs longas com marca de tool só de leitura, tempo até a primeira resposta por run, limites das guardas na versão do agente, checkpoint com versão de formato (§8.11, §8.13); teto do contexto injetado com índice e links, formato de nota com evidência e status, instrução de ler a memória antes de agir, escrita de memória com versão otimista, busca em memória e transcripts, wiki por agente mantida por dreaming agendado (corrige notas pelo transcript, cria e liga páginas, conserta links quebrados, controla o tamanho), eval de memória (§8.12); origem em toda memória derivada e regra de retenção, bloco "tarefa ativa" na janela; limpeza de resultados antigos de tool na janela, resultado cortado com referência, prompt de compactação ajustado por cobertura e depois precisão, tools sem sobreposição, busca que devolve metadados (§8.13) | Sessão acima do limite é resumida sem apagar itens, e o agente relê um trecho antigo; run longa morta no meio retoma do checkpoint sem repetir efeito; p50 e p95 do tempo até a primeira resposta consultáveis; uma nota errada é corrigida pelo dreaming a partir do transcript; a wiki responde uma pergunta que cruza duas notas; duas escritas concorrentes no mesmo arquivo não perdem dados |
| 9. Observabilidade, evals e segurança (9a: observabilidade e segurança; 9b: evals) | Linha do tempo da run só com a estrutura, replay de run, métricas e alertas (inclui acerto de cache e supervisão), feedback da pessoa como evento; runner de eval próprio com casos versionados, estado final no banco, desfechos equilibrados (`sent`, `silent`, `deferred`, `asked`), juiz com modelo numa chamada, isolamento por tentativa, suítes de capacidade e regressão com pass^3, promoção de versão condicionada ao eval, revisão semanal de amostra; classes de tool `read`, `write` e `sensitive`, juiz de aprovação vendo só o pedido da pessoa e os argumentos, negar e continuar, o agente nunca muda as próprias permissões; destinos permitidos por agente, menções desligadas por padrão, nenhuma tool genérica de rede, bloqueio de segredos e canários na saída, menor privilégio do bot; aprovação em lote com o plano, regra de perguntar ou resolver, override de permissão por tool, linha do tempo por `correlationId`; spans do próprio SDK gravados no Postgres, trace que atravessa aprovação e delegação, conteúdo atrás de flags por tipo, ficha de risco por agente e rotina, lista de conteúdo não confiável, tool de escrita devolve o estado gravado; juiz com limite por critério, exemplos-âncora e concordância medida, troca de modelo com guardas desligadas uma por vez, padrão de prompt de agente com exemplos canônicos (§8.2, §8.13) | Uma mudança de prompt que piora a regressão bloqueia a promoção da versão; uma queda no acerto de cache gera alerta; uma 👎 vira caso de eval; uma tool bloqueada devolve o motivo ao agente e escala depois de 3 negações; um canário na saída é bloqueado e alerta; um `@everyone` gerado pelo agente não notifica ninguém |
| 10. Conversas | Tabela `conversations`, `conversation_messages`, roteamento em código + router com modelo barato (§8.1, §8.9), resumo de conversa sobre a compactação da fase 8 (§8.8) | Um agente mantém contextos separados em dois canais e vê o que outro agente disse na mesma conversa |
| 11. Agente ↔ agente | `message_agent`, `agent_grants`, envelope, conversa de delegação, limites de profundidade e quantidade, `correlationId`, modo objetivo (§8.5); ciclo A2A da delegação, handoff tipado com resposta literal, `ask_person`, Agent Card, triagem de passagem de vez (§8.9); teto de gasto por `correlationId`, orçamento de esforço no handoff, resultado grande como artefato com referência, checagem na ida e na volta da delegação, delegação não amplia capacidade; tarefa de objetivo como checklist em que o agente só muda o status, run inicial que monta o checklist, um passo por run com progresso obrigatório, critério de pronto por passo, verificação separada antes de concluir, retorno da delegação com teto de cerca de 2 mil tokens (§8.13) | A delega para B, B responde, A consolida; um loop forçado é cortado no limite |
| 12. Digest multiagente | Orquestrador como objetivo com teto de turnos + agentes de fonte (`discord-source`, `hn-source`), schedule com horário e timezone na memória; origem marcada no conteúdo externo, fadiga e limites de rotina, política de ocorrência perdida (§8.9); fonte ilegível nunca vira silêncio, rechecagem antes de postar, registro do que foi reportado com status, regra de concisão, marca herdada pela memória (§8.10); detector de injeção na entrada das fontes, regras de escala de esforço do orquestrador, qualidade de fonte, verificação do contexto injetado marcado no início da run (§8.13) | Digest diário entregue; sem repetir itens (`sent/recent.md`); tool de escrita pede aprovação numa run que leu fonte externa |
| 13. Ambiente de deploy | Dockerfile, `ROLE`, staging no Railway, OpenTelemetry, lock que não depende de conexão de sessão (§7.5), teste kill-restart automatizado (§8.9) | Deploy de staging pelo CI; trace de uma run de ponta a ponta |
| 14. Multiusuário | padrões mais restritos para quem não é técnico, identidade de serviço ou delegada em cada run, liberação gradual de agente e tool nova (§8.13), `memberships`, identidades externas, aprovação por papel, `audit_log` com a chamada exata aprovada (§8.3), memória com origem e esquecimento (§8.4); iniciador na auditoria, escopo de permissão, memória com evidência e metadados, validade temporal, código de vínculo (§8.9); dreaming sobre memória de pessoas, com evidência obrigatória (§8.12) | Duas pessoas na mesma org; só quem tem o papel aprova; tudo auditado |
| 15. Control plane e UI | API REST + WebSocket, UI web: agentes, conversas, aprovações, timers, auditoria; desfazer para ações internas (§8.7); `Idempotency-Key` na API, export de auditoria seguro (§8.9) | Criar e configurar um agente pela UI, sem mexer em `.env` |
| 16. Segundo canal | Slack (Socket Mode) usando o `ChannelRegistry` | Mesmo agente atende Discord e Slack, com identidade da pessoa unificada |
| 17. Políticas e credenciais | `policies` por org (deny antes de allow) sobre as classes da fase 9, cofre de credenciais, conectores por org, gateway MCP por agente (§8.6); ordem de decisão, piso de classe e tool nova desligada (§8.9); credencial trocada na saída da rede, só para hosts permitidos (§8.10); tool de conector que muda de descrição ou schema é desligada até revisão, conector novo testado com dados falsos, credencial por agente revogável (§8.13) | Tool bloqueada por política sem chegar a pedir aprovação; nenhuma credencial em `.env` de agente |
| 18. Multi-tenant em produção | RLS, orçamento por org, rate limits, backups, runbooks | Duas orgs isoladas em produção, com alertas e restauração testada |

A fase 7 vem antes das conversas porque prepara toda rotina agendada, e o digest (fase 12) depende dela. A fase 8 vem antes das conversas porque o resumo de conversa e as runs longas do orquestrador usam a sessão como log. A fase 9 vem antes das conversas porque toda fase seguinte acrescenta casos de eval e depende de ver o que as runs fazem.

Marco: as fases 6 a 12 entregam um espaço multiagente para uma pessoa, no Discord, ainda dentro do escopo da PoC. As fases 14 em diante só começam depois da decisão "a PoC vira produto?" (§9).

As tabelas `orgs` e `people` nascem na 6b com uma linha cada, para o `org_id` e o `person_id` existirem desde a primeira migration. A fase 14 acrescenta membros, papéis e vínculo de identidade, sem nova migração das tabelas antigas.

## 7. Lacunas a resolver antes de implementar

### Decididas (2026-11-20)

- **Lock e inbox por `(agent_id, conversation_id)`.**
  - Só aquela conversa espera por run ou por aprovação.
  - A memória de agente e de org usa versão otimista por arquivo (`updated_at`); o conflito vira retry da run.
- **Identidade de saída: um bot único.** Cada agente aparece com nome e avatar próprios via webhook do Discord.
  - O bot cria e reaproveita um webhook por canal. Precisa da permissão `Manage Webhooks`. O webhook guarda o `webhook_id`, e o token fica no cofre.
  - O envio usa `username` e `avatar_url` do agente. O dispatcher ganha o canal `discord-agent`.
  - Botões de aprovação funcionam porque o webhook pertence à aplicação do bot. Os cliques chegam pelo Gateway como hoje.
  - Em DM e em threads sem webhook, a mensagem sai com a identidade do bot e o nome do agente no início do texto.
  - Entrada: a menção é sempre ao bot. O agente é escolhido pelas regras de roteamento (nome do agente no texto, dono da thread, agente padrão do canal). Slash commands (`/ask <agente>`) ficam como evolução.

O desenho das seções 2 a 6 deixa perguntas que travam a implementação. Cada lacuna abaixo tem uma proposta e a fase que precisa resolvê-la.

### 7.1 Modelo de execução

| Lacuna | Por que trava | Proposta | Fase |
|---|---|---|---|
| **Granularidade do lock** (decidida) | Com lock por agente, uma run lenta numa conversa atrasa todas as outras desse agente. Com lock por conversa, o agente pode rodar em paralelo consigo mesmo e disputar memória e timers. | Inbox e lock por `(agent_id, conversation_id)`. A memória de agente e de org é gravada com merge por arquivo (`updated_at` como versão otimista), e o conflito vira retry da run. | 6–10 |
| **Aprovação pendente bloqueia tudo** | Hoje `awaiting_approval` segura a inbox inteira do usuário. Por agente, uma aprovação travaria o agente em todas as conversas. | O estado pendente fica na sessão `(agent, conversation)`. Só aquela conversa espera; as outras seguem. | 6 |
| **Fan-out de uma mensagem para vários agentes** | O dedupe atual é `UNIQUE (source, source_id)`. A mesma mensagem não consegue virar evento em duas inboxes. | O dedupe passa a ser `UNIQUE (agent_id, source, source_id)`. O gateway aplica as regras em código (função pura) e grava um evento por agente escolhido na mesma transação. Só a mensagem que as regras não resolvem vai para o roteador com modelo (§8.1). | 6 |
| **Roteamento de entrada** | Não está definido quem decide para qual agente vai uma mensagem sem menção. | Regras em ordem: nome do agente no texto → agente dono da thread → roteador com modelo barato (§8.1) → agente padrão do canal → ignorar. As regras ficam em `conversations` e são avaliadas por função pura. | 10 |
| **Trabalho sem conversa** | Com lock por `(agent, conversation)`, todo evento precisa de conversa. Timers, rotinas e pedidos de outro agente não têm uma. | `conversation_id` obrigatório em `events`, `timers` e `approvals`. O timer herda a conversa em que foi criado. Rotinas do agente (digest) rodam na conversa `home` do agente. Delegação usa a conversa `delegation:<correlationId>`. | 6–11 |
| **Contexto da conversa em grupo** | Cada agente só recebe as mensagens roteadas para ele, e a sessão guarda só o transcript dele. Num canal com A e B, A não sabe o que B respondeu. | `conversation_messages` guarda o que todos disseram. A run carrega as últimas N mensagens da conversa como contexto, marcadas por autor, além da sessão própria do agente. | 10 |
| **Espera por resposta de outro agente** | "A espera B" não tem estado definido. Sem isso, A não sabe o que já pediu, o que já recebeu e quando desistir. | Tabela `agent_requests (correlation_id, from, to, status, deadline)`. A resposta ou o timeout viram eventos. O estado da tarefa coordenada fica em `tasks/<correlationId>.md`. Cancelamento propaga um `notify` de cancelamento. | 11 |
| **RunState pendente durante deploy** | `RunState.fromString` exige o mesmo agente e as mesmas tools. Um deploy que muda instruções ou tools quebra a retomada de aprovações pendentes. | Gravar `agent_version_id` no estado pendente e retomar com aquela versão. Na incompatibilidade, rejeitar a aprovação com uma mensagem clara, em vez de falhar. Teste de contrato no CI que desserializa estados de versões anteriores. | 6 |

### 7.2 Dados

| Lacuna | Por que trava | Proposta | Fase |
|---|---|---|---|
| **Migração do schema atual** | Os dados existentes são por `user_id`. Não está definido como eles viram `org`, `agent`, `person` e `conversation`. | Migration em três passos: adicionar colunas nulas → backfill (uma org padrão, um agente padrão, o dono vira `person`) → tornar as colunas `NOT NULL` e trocar os índices. Cada passo é um deploy compatível com o anterior. | 6 |
| **Sessão cresce sem limite** | A sessão atual guarda tudo e carrega tudo a cada turno. O custo e a latência crescem até estourar o contexto. | Compactação reversível: acima de N tokens, gravar um resumo como item novo e salvar fatos importantes na memória. A run monta a janela com o resumo e os itens recentes; os antigos continuam na sessão e podem ser relidos (§8.11). Medir tokens por run para disparar a compactação. | 8 |
| **Run longa refeita do zero após crash** | A run é atômica: um crash no meio refaz tudo e chama o modelo de novo. É seguro, mas caro em runs longas (orquestrador, objetivos). | Checkpoint por turno: turnos que só usaram tools de leitura são gravados na sessão durante a run; efeitos continuam em buffer até o commit. A retomada parte do último checkpoint sem reenviar a entrada (§8.11). | 8 |
| **Precedência da memória** | Com escopos org, agente e pessoa, não está definido quem vence quando dois escopos falam do mesmo assunto, nem a ordem no prompt. | Ordem fixa no prompt: org → agente → pessoa, com a mais específica por último. Conflito explícito resolvido por "pessoa vence agente vence org". A escrita em escopo org exige aprovação de admin. | 6 |
| **Contratos de eventos** | Os payloads são validados com zod em cada slice, mas não têm versão. Um deploy pode receber eventos gravados pela versão anterior. | Campo `schema_version` no evento. Os handlers aceitam a versão atual e a anterior. Fixtures por versão nos testes. | 6 |
| **Retenção e privacidade** | Transcripts, memória e auditoria guardam dados pessoais sem prazo nem forma de apagar. | Política de retenção por tabela, rotina de expurgo e exclusão por pessoa (LGPD). O `audit_log` guarda referências, não conteúdo. | 14 |

### 7.3 Agentes e tools

| Lacuna | Por que trava | Proposta | Fase |
|---|---|---|---|
| **Formato de definição do agente** | Não está definido se agente é código, YAML ou registro no banco, nem como ele é versionado. | Registro no banco (`agents` + `agent_versions` imutáveis), com import e export em YAML para revisão em PR. A versão ativa é um ponteiro. | 6 |
| **Tools por agente** | O `ToolRegistry` atual é global: toda slice registra para o único agente. | O catálogo de tools continua sendo registrado pelas slices; cada agente escolhe um subconjunto e uma configuração (ex.: quais webhooks). O agente é montado por run a partir da versão ativa. | 6 |
| **Identidade de saída** (decidida) | Num canal com vários agentes, todos responderiam como o mesmo bot. | Bot único + webhook por canal com nome e avatar do agente (ver "Decididas"). | 6 |
| **Provedor de modelo** | Hoje só OpenAI. Agentes podem precisar de modelos diferentes, e o provedor pode cair. | Modelo por versão de agente. Fallback configurável para outro modelo do mesmo provedor. Outros provedores via endpoint compatível ou adaptador do SDK. | 13 |

### 7.4 Segurança

| Lacuna | Por que trava | Proposta | Fase |
|---|---|---|---|
| **Vínculo de identidade** | Hoje a pessoa é só um ID do Discord no `.env`. Não existe forma de provar que um ID de canal pertence a uma pessoa da org. | Fluxo de vínculo: a pessoa entra no control plane (OIDC), gera um código e confirma pelo canal. Só identidades vinculadas acionam agentes. | 14 |
| **Autenticação do control plane** | A API e a UI não têm auth definida. | OIDC para pessoas; tokens de API com escopo por org para integrações. | 14–15 |
| **Matriz de permissões** | Os papéis `owner`, `admin` e `member` existem no modelo, mas não há definição do que cada um pode fazer. | Tabela papel × ação (criar agente, editar instruções, aprovar tool X, ver auditoria), checada por função pura e coberta por testes. | 14 |
| **Injeção vinda de conteúdo externo** | Digest, conectores e outros agentes trazem texto não confiável para dentro da run. | Marcar a origem de cada trecho do input. Um classificador barato na entrada das fontes externas. Tools de escrita exigem aprovação quando a run contém conteúdo externo. | 12 |

### 7.5 Operação e qualidade

| Lacuna | Por que trava | Proposta | Fase |
|---|---|---|---|
| **Medição de uso** | O resultado da run tem `usage`, mas nada é gravado. Sem isso não há orçamento nem alerta de custo. | Tabela `run_usage (run_id, agent_id, org_id, model, input, output, cached)`, gravada na transação da run. | 6 |
| **Justiça entre tenants** | Uma fila única deixa uma org barulhenta atrasar as outras. | Concorrência por org (BullMQ groups ou uma fila por org), mais orçamento por org. | 18 |
| **Alta disponibilidade do gateway** | O gateway precisa ser único por bot. Se o processo cai, o canal fica mudo até alguém subir outro. | Eleição de líder com lease numa linha do Postgres: réplicas em espera assumem quando o lease vence. | 13 |
| **Advisory lock e pool de conexões** | O lock de sessão (`pg_advisory_lock`) vive na conexão. Com PgBouncer em modo transação, ou se a conexão cair no meio da run, o lock some ou fica com outra conexão. | Trocar por lease com fencing numa tabela `run_leases (agent_id, conversation_id, holder, expires_at, token)`, o mesmo padrão já provado na outbox. O commit da run confere o token. | 13 |
| **Eventos com falha** | Eventos `failed` ficam no banco sem nenhuma ferramenta para inspecionar ou reprocessar. | Tela e CLI de dead letter: ver o payload e o erro, reprocessar ou descartar, com auditoria. | 15 |
| **Testes multiagente** | O `ScriptedModel` cobre um agente por vez. | Harness com um `ScriptedModel` por agente, cenários de delegação, loop e timeout, e evals de comportamento (o agente delega quando deve?) num conjunto fixo de casos. | 11 |
| **Backup e recuperação** | Não há backup nem teste de restauração. | Backup gerenciado do Postgres com point-in-time recovery e restauração testada por runbook. O Redis é descartável por desenho: o sweep reconstrói os gatilhos. | 18 |

## 8. Referências incorporadas

Revisão completa das fontes: `.claude/docs/references-review.md`.

Ideias tiradas de projetos parecidos e adaptadas ao nosso modelo de servidor always-on:
- [Tucano](https://github.com/eduwxyz/tucano): app desktop, local-first, multiagente sobre CLIs.
- [OpenBot](https://github.com/CopilotKit/openbot): workspace self-hosted de AI coworkers.

Ficam de fora a premissa "sem servidor, CLI local por turno" do Tucano e o computador isolado por Bot do OpenBot (ver §9).

### 8.1 Roteador com modelo barato (fase 10)

Para uma mensagem sem nome de agente numa conversa com vários agentes, uma chamada ao `OPENAI_MODEL_FAST` escolhe de 0 a 2 agentes, com base no papel e na descrição de cada um.

- A saída é estruturada (`agentIds[]` + motivo) e validada por função pura. A função aplica o teto de destinatários e descarta agentes que não participam da conversa.
- Roda no worker, não no gateway. Quando as regras em código não resolvem, o gateway grava um evento `message.received` na inbox do agente de sistema `router` naquela conversa. A run do roteador grava os eventos dos agentes escolhidos na própria transação.
- O custo é registrado em `run_usage` como run de sistema.
- Menção explícita a agentes vai direto, até 3 destinatários, sem passar pelo roteador.

### 8.2 Classes de tool (fase 9; política por org na fase 17)

As classes entram na fase 9, junto com o juiz de aprovação (§8.13), e a fase 12 acrescenta a regra de conteúdo externo (`decideApproval(class, taint, policy)`). Até a fase 17, a política é fixa no código. A classe `write` cobre escrita interna e reversível (notas, wiki, follow-ups); `sensitive` cobre o que sai do sistema ou não tem desfazer.

Toda tool declara uma classe: `read`, `write` ou `sensitive`.

- `read`: executa sem aprovação.
- `write`: executa sem aprovação quando a política da org permite. Senão, pede aprovação.
- `sensitive`: sempre pede aprovação. Em alto risco (ex.: postar em canal público, apagar dados), a UI exige confirmação reforçada, como segurar o botão.

O `needsApproval` de cada tool passa a ser derivado da classe e da política por uma função pura, em vez de fixado tool a tool. A classe faz parte do catálogo de tools, e mudar a classe de uma tool exige nova versão do agente.

### 8.3 Aprovar a chamada exata (fases 14 e 17)

A aprovação guarda a tool e os argumentos exatos (já em `approvals.arguments`).

- A retomada executa exatamente o que foi aprovado. Se o modelo, ao retomar, produzir outra chamada, ela é tratada como nova e pede outra aprovação.
- O `audit_log` registra pedido, argumentos, quem decidiu, quando e o resultado da execução. Esse registro é o recibo da ação.
- Recusa aceita motivo, que vai ao modelo no lugar da mensagem padrão.

### 8.4 Memória com origem e esquecimento (fase 14)

Cada item de memória registra a origem: pessoa, agente, run e `correlationId`.

- "Esquecer" grava uma lápide (`memory_tombstones`) com o hash do conteúdo esquecido. `memory_write` recusa reintroduzir esse conteúdo, salvo se a pessoa pedir de novo explicitamente.
- A UI mostra de onde veio cada memória e permite esquecer.

### 8.5 Modo objetivo (fases 11 e 12)

Um objetivo é uma tarefa com dono, teto de turnos (ex.: 12) e uma tool de conclusão (`complete_objective`, com resumo e resultado).

- Estado em `objectives (id, owner_person_id, agent_id, correlation_id, max_turns, turns_used, status)`.
- Cada run do objetivo consome um turno, por função pura. Ao atingir o teto, o objetivo para e avisa o dono.
- Delegações entre agentes dentro do objetivo herdam o `correlationId` e contam para o teto.
- O orquestrador do digest é o primeiro objetivo recorrente: um schedule cria o objetivo diário.

### 8.6 Gateway MCP por agente (fase 17)

O catálogo de tools passa a ser exposto também por um servidor MCP interno.

- Cada run recebe um token efêmero que lista só as tools concedidas ao agente.
- A permissão é rechecada a cada chamada, no servidor e não no agente.
- As credenciais dos conectores são resolvidas no servidor MCP. O agente nunca as vê.
- Isso abre caminho para aceitar agentes de outros frameworks (decisão de interoperabilidade em §9): eles se conectam ao MCP com o token da run e herdam as mesmas permissões, aprovações e auditoria.

### 8.7 Desfazer em vez de aprovar (fase 15)

Ações internas e reversíveis (criar agente, editar rotina, criar conversa) executam na hora e ficam com "Desfazer" por 24 h.

- Implementação: um registro de compensação por ação, com o estado anterior, aplicado por uma função pura.
- O que sai do sistema (canais, conectores, webhooks) ou consome orçamento continua pedindo aprovação.

### 8.8 Resumo de conversa (fase 10)

Concretiza a compactação da §7.2. A cada N mensagens (ex.: 50) ou acima de um limite de tokens, uma run de sistema gera um resumo da conversa.

- O resumo é gravado como item novo, usando a compactação reversível da fase 8. Nada é apagado: os itens antigos continuam disponíveis para releitura.
- Fatos duráveis vão para a memória do agente ou da pessoa, com origem registrada (§8.4).

### 8.9 Backlog da revisão completa

A revisão completa de Tucano, OpenBot e outras fontes está em `references-review.md`. As ideias abaixo complementam as seções 8.1 a 8.8. Cada uma entra como item da fatia indicada.

| Ideia | Mecanismo | Origem | Fase |
|---|---|---|---|
| Medição de uso | Tabela de recibos por run: modelo, tokens de entrada, saída e cache, ms, custo e o item de trabalho | Tucano | 6 |
| Orçamento real | Custo pela tabela de preço de cada modelo, com o cache lido no preço de cache do provedor (o Tucano usa 10%, que é o da Anthropic). Teto por resposta: o run fica `paused`, e o comando `continue` libera (até 2 automáticos). Aviso a 80% do orçamento mensal | Tucano | 6 |
| Travas anti-loop | Mesma chamada com o mesmo resultado: aviso na 3ª, parada na 5ª. Oito erros de tool seguidos: parada. Run sem sinal por N min: evento `run.stalled` | Tucano, OpenBot | 6 |
| Corte de resultado de tool | Resultado acima de 40 KB é truncado com aviso para estreitar a busca | Tucano | 6 |
| Hora fora do topo do prompt | A hora vai no cabeçalho de cada evento, não no início da mensagem, para preservar o cache | Tucano | 6 |
| Prioridade para pessoas | Fila ou prioridade separada: resposta a pessoa e a aprovação passa à frente de rotinas e repasses | Tucano | 6 |
| Router híbrido | Regras em código primeiro (`approval.decided`, comando, nome do agente, dono da thread). O modelo barato fica só para o resto, com saída por schema e `callCount` no estado | Inngest AgentKit, Tucano | 10 |
| Triagem de passagem de vez | Agente que menciona outro passa por uma triagem: agradecimento e confirmação não passam, e agente ocupado só recebe se houver novidade | Tucano | 11 |
| Ciclo de vida da delegação | A tabela `agent_requests` usa estados no estilo A2A (`submitted`, `working`, `input_required`, `completed`, `failed`, `canceled`, `rejected`). Cutucão, desistência e expiração com prazos, e flags de aviso idempotente (`told`, `late_told`) | A2A, Tucano | 11 |
| Handoff tipado e resposta literal | `message_agent` recebe tarefa, restrições e critério de boa resposta. A resposta entra na conversa literalmente, com atribuição, sem novo passe do modelo | OpenBot | 11 |
| `ask_person` sempre disponível | Tool padrão para o agente perguntar a uma pessoa, independente de concessões | OpenBot | 11 |
| Agent Card | Cada agente tem `card` (descrição, skills, de quem aceita pedidos). Router e delegação usam só os cards, que formam um prefixo estável e cacheável | A2A | 11 |
| Origem marcada no conteúdo | A run fica marcada (`tainted`) quando lê fonte externa. Com a marca, tools `write`/`sensitive` exigem aprovação, decidido pela função pura `decideApproval(class, taint, policy)`. Conteúdo externo vai delimitado no prompt | CaMeL, Tucano | 12 |
| Fadiga de rotina | Aviso na primeira falha depois de um sucesso; desliga após 10 falhas seguidas; religar zera a contagem | OpenBot | 12 |
| Limites de rotina | Intervalo mínimo de 15 min e máximo de 20 rotinas ativas por pessoa, validados no servidor | OpenBot | 12 |
| Política de ocorrência perdida | Uma ocorrência perdida roda uma vez só se for de menos de 12 h; nunca acumula; é pulada se a anterior ainda roda. Hoje só pulamos | Tucano, OpenBot | 12 |
| Iniciador na auditoria | `initiator_kind` (`person`, `routine`, `handoff`, `memory`, `system`) e `initiator_id` em toda linha, com o filtro "ninguém olhando" | OpenBot | 14 |
| Escopo de permissão | "Permitir nesta conversa" vale só para o mesmo agente, tool, destino e conta. "Sempre permitir" nunca vale para alto risco | OpenBot, Tucano | 14, 17 |
| Ordem de decisão | Classe e tipo da ação → regras (a mais restritiva vence) → modo vigilante. O tipo vem do nome da tool, nunca do conteúdo | OpenBot | 17 |
| Memória com evidência | A extração automática só grava o que a pessoa disse ou confirmou, com os IDs das mensagens. Memória de DM é privada | Tucano | 14 |
| Metadados de memória | `description`, `char_limit` e `read_only` por arquivo; memória de org é read-only para agentes; versões em `memory_revisions` | Letta | 14 |
| Validade temporal de fatos | `valid_from` e `invalidated_at`: uma contradição invalida o fato, não apaga | Graphiti | 14 |
| Consolidação agendada | Um schedule ou o gatilho "N runs" gera o evento `memory.consolidate`, com modelo barato e tools só de memória. Threads quietas por 10 min | Letta, Tucano | 8 |
| Piso de classe e tool nova desligada | A classe declarada pelo conector (annotations MCP) é um piso que a configuração local não afrouxa. Tool nova de conector entra desligada até revisão | Tucano, MCP | 17 |
| Pausar tudo | Flag global consultada pelo worker e pelo scheduler. Ao retomar, as rotinas perdidas seguem a política de ocorrência perdida | Tucano | 7 |
| Idempotency-Key na API | Toda escrita no control plane exige a chave | OpenBot | 15 |
| Código de vínculo de canal | Uso único, válido por 10 min, recusado se for postado em canal compartilhado | OpenBot, Tucano | 14 |
| Teste kill-restart automatizado | Teste de integração que mata o worker no meio da run, com fixtures de respostas reais gravadas | Tucano | 13 |
| Export de auditoria seguro | Teto de linhas com aviso de corte e proteção contra fórmula em CSV | OpenBot | 15 |

### 8.10 Automações agendadas (artigo "Building effective agent automations")

Fonte: [claude.dev](https://claude.dev/blog/building-effective-agent-automations/), 08/10/2026. Um agente agendado lê fontes (Slack, GitHub) e posta um resumo diário. O desenho tem seis partes: schedule, fontes, agente, destino, memória e guardrails. Análise em `references-review.md` §5.

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Agente separado da rotina | A definição do agente (modelo, tools, instruções) é versionada à parte. A rotina declara schedule, fuso, mensagem inicial, teto de gasto e acesso a cada escopo de memória (`read_only` ou `read_write`), em arquivo com import para o banco | 7 |
| Fuso da pessoa | O cabeçalho do evento traz a hora no fuso da pessoa, lido da memória dela, com fallback no `DEFAULT_TIMEZONE`. Evita chamar hoje de "ontem" | 7 |
| Tetos de turnos, tempo e gasto | Além de `AGENT_MAX_TURNS` e do orçamento da 6c, um teto de duração por run | 7 |
| Pausa sempre visível | Run que bate qualquer teto avisa no canal. Um teto baixo demais não pode parecer um dia sem novidade | 7 |
| Teto calibrado pelo uso | Teto padrão da rotina entre 3 e 5 vezes a mediana de custo das últimas runs dela em `run_usage`, calculado por função pura, com piso por env | 7 |
| Efeito só depois da entrega | Uma linha da outbox pode levar escritas de memória pendentes (marcador, registro do que foi reportado). O dispatcher as aplica na mesma transação do `markSent`. Na falha definitiva, elas são descartadas | 7 |
| Falha de entrega volta ao agente | A falha definitiva da outbox grava o evento `outbox.failed` na inbox da conversa de origem | 7 |
| Heartbeat vigiado | Um sweep confere se cada ocorrência de rotina vencida gerou uma run registrada dentro do prazo. Se não gerou, manda um alerta ao dono | 7 |
| Registro de cada run | A run grava o desfecho (`sent`, `silent`, `deferred`, `paused`, `failed`) e o que foi cortado. O heartbeat e a auditoria leem esse registro | 7 |
| Preferências ilegíveis param a run | Se a memória exigida pela rotina não puder ser lida, a run para e avisa, em vez de rodar com valores padrão | 7 |
| Marcador por fonte | Cursor por fonte em vez de janela fixa. Já estava no `CLAUDE.md` | 12 |
| Fonte ilegível não é silêncio | A tool de fonte devolve erro como `Result`. O marcador daquela fonte não avança, o resumo sai com as outras fontes e termina citando a que falhou. Silêncio só vale se todas as fontes foram lidas | 12 |
| Rechecar antes de postar | Cada item é conferido na fonte logo antes do envio. Link copiado do campo da fonte, nunca montado. Status afirmado ou item cortado | 12 |
| Registro do que foi reportado | `sent/recent.md` vira registro com ID estável e último status. Item ainda aberto ganha uma linha "ainda esperando", sem repetir | 12 |
| Regra de concisão | Um item só entra se a pessoa agiria hoje. Na dúvida, fica de fora. Contagem não é item | 12 |
| Marca herdada pela memória | Memória escrita numa run marcada (conteúdo externo) carrega a marca. Uma run que lê essa memória também fica marcada | 12 |
| Credencial na saída da rede | O agente só vê um placeholder. O proxy troca pela credencial do cofre na saída da rede, só para hosts permitidos | 17 |

Não adotar: liberar tools com `always_allow` porque ninguém está presente. A aprovação diferida já resolve isso.

### 8.11 Sessão como log (artigo "Scaling Managed Agents")

Fonte: [anthropic.com/research/managed-agents](https://www.anthropic.com/research/managed-agents), 08/04/2026. O artigo separa o cérebro (modelo + harness) das mãos (sandbox e tools), com a sessão como log durável no meio. Análise em `references-review.md` §6.

O desenho já bate com o nosso: sessão = `events` + `session_items` (log append-only com append idempotente); orquestração = trigger do BullMQ + sweep (`wake(id)` com retry); harness = worker (carregar → decidir → aplicar efeitos); tools = `ToolRegistry`. O que falta:

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| A sessão não é a janela de contexto | A sessão guarda tudo. A compactação só acrescenta um item de resumo, e a janela de cada run é uma visão montada por função pura (resumo + itens recentes). Nada é apagado | 8 |
| Releitura do histórico | Tool só de leitura para o agente reler trechos antigos da sessão por posição ou por busca | 8 |
| Checkpoint em run longa | Turnos que só usaram tools de leitura são gravados durante a run. Efeitos ficam em buffer até o commit. A retomada parte do checkpoint, sem reenviar a entrada nem refazer as leituras já gravadas | 8 |
| Marca de tool só de leitura | Cada tool declara se é só de leitura. O checkpoint depende disso. As classes completas (§8.2) reaproveitam a marca na fase 12 | 8 |
| Tempo até a primeira resposta | Do evento gravado até a primeira resposta enviada, por run, com p50 e p95. Evitar trabalho caro antes de chamar o modelo | 8 (painel na 13) |
| Suposições do harness envelhecem | Os limites das guardas da 6c (anti-loop, corte de resultado, tetos) ficam na versão do agente, que inclui o modelo, e não fixos no código | 8 |
| Credencial nunca alcançável pelo código gerado | Dois padrões: a credencial entra ao montar o recurso (ex.: clone do git) ou fica no cofre atrás do proxy, com token ligado à run. Restringir o escopo do token não basta | 17 |
| Sandbox como tool | Se o ambiente de execução entrar (§9): `execute(name, input) -> string`, montado só quando uma tool precisar, descartável e sem credenciais dentro | §9 |

### 8.12 Memória em camadas e wiki (artigo "The components of agent memory")

Fonte: [anthropic.com/research/components-of-agent-memory](https://www.anthropic.com/research/components-of-agent-memory), 06/11/2026. Hierarquia de quatro camadas entre uma sessão e a próxima: transcripts (log pesquisável), notas escritas pelo agente, representações (wikis) e contexto injetado em toda sessão. O dreaming é uma passada offline que move informação entre as camadas. Análise e limites da evidência em `references-review.md` §7.

Decisão de 2026-11-20: adotar a wiki e o dreaming na fatia 8. Isso tira "Dreaming" do fora de escopo do `CLAUDE.md`.

Como as camadas viram o nosso modelo:

| Camada do artigo | Nosso equivalente |
|---|---|
| Transcripts | `session_items`, nunca apagados (§8.11), com busca |
| Notas | `notes/*.md` por escopo, escritas pelo agente na run |
| Representações | `wiki/*.md` por agente, páginas ligadas por `[[página]]`, com `wiki/index.md` como entrada |
| Contexto injetado | `instructions.md` + `notes/index.md` de cada escopo, com teto de tamanho |

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Contexto injetado pequeno | Teto de linhas e bytes no que é carregado em toda run (como as 200 linhas ou 25 KB do `MEMORY.md` do Claude Code). Acima do teto, o agente é avisado e o detalhe desce para uma nota ou página com link. Subir algo para o contexto injetado continua exigindo aprovação | 8 |
| Nota com evidência e status | A nota traz a regra, como o agente sabe que ela vale (IDs dos itens da sessão) e o status `confirmado` ou `não confirmado`. Fatos sobre a pessoa exigem evidência; o que o agente aprende sobre o próprio trabalho é livre | 8 |
| Ler antes de agir | Instrução explícita para ler o índice e as notas relevantes antes de agir. O artigo só viu ganho com instrução no modelo mais fraco, que é o nível do nosso `OPENAI_MODEL_FAST` | 8 |
| Um escritor por arquivo | Escrita de memória com versão otimista (`updated_at` lido = `updated_at` gravado); conflito vira retry da run. Na wiki, uma página tem um dono por passada | 8 |
| Busca em memória e transcripts | Tool só de leitura `memory_search` por texto (full-text do Postgres) em notas, wiki e sessão. No artigo, wiki com busca bateu cada uma sozinha | 8 |
| Wiki mantida por dreaming | Uma rotina da fatia 7 gera o evento `memory.dream` para o agente, numa conversa própria. A run usa só tools de leitura, `memory_search` e escrita em `wiki/*` e `notes/*`; nunca escreve no contexto injetado. Ela corrige notas pelo transcript, cria e liga páginas, junta duplicadas e consolida o que mudou desde a última passada | 8 |
| Lint da wiki | Função pura que acha links para páginas inexistentes e páginas sem nenhum link de entrada. A passada seguinte conserta | 8 |
| Teto de tamanho da wiki | Se a wiki passar de uma fração configurável do material de origem, a passada resume e funde páginas em vez de criar. No artigo, uma wiki ficou 1,77 vez maior que o corpus e não abstraía nada | 8 |
| Custo do dreaming | Cada passada tem teto de gasto próprio (fatia 7) e registro em `run_usage`. Cadência configurável, priorizando o que mudou e o que é mais lido | 8 |
| Eval de memória | Harness com sessão nova por caso e memória carregada de um caso para o outro: nota por caso, taxa de leitura da memória e ganho com e sem memória para o modelo em uso | 8 |
| Marca herdada pela wiki | Página escrita a partir de transcript com conteúdo externo herda a marca (§8.10) | 12 |
| Dreaming sobre memória de pessoas | Com várias pessoas, o dreaming só promove fato sobre uma pessoa com evidência dela, e nunca mistura memória de DM com a de canal | 14 |

O que o artigo não cobre e continua sendo nosso: segurança da memória (injeção, escrita adversária), aprovação, origem, esquecimento e validade temporal.

### 8.13 Observabilidade, evals e segurança (artigos da Anthropic)

Fontes, analisadas em `references-review.md` §8:
- [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) (09/01/2026)
- [How we built Claude Code auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode) (25/03/2026)
- [Measuring AI agent autonomy in practice](https://www.anthropic.com/research/measuring-agent-autonomy) (18/02/2026)
- [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (13/06/2025)
- [How we contain Claude across products](https://www.anthropic.com/engineering/how-we-contain-claude) (25/05/2026)
- [Trustworthy agents in practice](https://www.anthropic.com/research/trustworthy-agents) (09/04/2026)
- [Zero risk isn't the job: a CISO's guide to agentic AI](https://claude.com/resources/articles/ciso-guide-to-agentic-ai) (17/07/2026)
- [Agent observability on the Claude Platform](https://claude.com/resources/articles/agent-observability-on-the-claude-platform) (14/10/2026) e [Observability with OpenTelemetry](https://code.claude.com/docs/en/agent-sdk/observability)
- [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) (26/11/2025)
- [Harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps) (24/03/2026)
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) (29/09/2025)

Decisão de 2026-11-20: criar a fatia 9 com observabilidade, evals e segurança. Isso tira "evals de volume" do fora de escopo do `CLAUDE.md`.

**Observabilidade**

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Monitorar a estrutura, não o conteúdo | A linha do tempo de uma run mostra eventos, turnos, tools e ordem, contagens, desfecho, durações, custo e delegações. O conteúdo só aparece numa depuração explícita | 9 |
| Replay de run | Reexecutar uma run a partir da sessão com as respostas do modelo gravadas. Serve para depurar e para regressão | 9 |
| Métricas de operação | Eventos pendentes e idade do mais antigo, duração da run (p50 e p99,9), custo, falhas da outbox, acerto de cache do prompt | 9 |
| Métricas de supervisão | Taxa de aprovação e de rejeição por tool, tempo até a decisão, taxa de perguntas do agente, taxa de "pare" da pessoa, fração de ações irreversíveis, fração de runs sem ninguém olhando | 9 |
| Alertas | Inbox parada, outbox com falhas, aprovação perto de expirar, custo acima do orçamento, queda no acerto de cache. Enviados ao dono pela outbox | 9 |
| Feedback da pessoa | Reação 👍 ou 👎 numa mensagem do agente vira o evento `feedback.given`, com o ID da mensagem. É uma camada de sinal, rara e enviesada para casos graves, não a principal | 9 |
| Iniciador da run | `initiator_kind` (`person`, `routine`, `handoff`, `system`) no registro de run, para separar as runs sem ninguém olhando | 7 |
| Tracing do SDK desligado do envio à OpenAI | O `@openai/agents` instala por padrão o exportador de traces da OpenAI e grava conteúdo (`traceIncludeSensitiveData ?? true`). Desligar com `setTracingDisabled(true)` ou trocar o processador | imediato |
| Spans do próprio SDK | `setTraceProcessors([processadorNosso])` grava no Postgres os spans que o SDK já gera (agente, turno, geração, função, handoff, guardrail). A linha do tempo e o export OpenTelemetry saem daí | 9 |
| Hierarquia de spans | Raiz por run; chamada ao modelo (modelo, tokens com cache, `ttft_ms`, tentativa, motivo de parada); tool (nome, ID da chamada) com espera pela pessoa (decisão `accept`, `reject`, `cancelled`) e execução (sucesso, classe do erro); subagente aninhado com `agent_id` e `parent_agent_id` | 9 |
| Trace que atravessa a inbox | `traceparent` guardado com o RunState pendente (a run retomada continua o trace) e no envelope de `agent.message` (a run de B é filha do span da tool de A) | 9, 11 |
| Conteúdo atrás de flags | Por padrão só estrutura. Flags separadas para pedido da pessoa, argumentos, resultados e corpo bruto (este implica os outros). Corte em 60 KB com `_truncated` e `_original_length`. Conteúdo fica no Postgres com controle de acesso; o span leva IDs | 9 |
| Atribuição | `person_id`, `org_id` e `agent_id` em todo span; registro de tool call com tool, destino, parâmetros mascarados, sucesso, duração e sessão. A aprovação de `sensitive` guarda os argumentos exatos | 9 |
| Falha sem tokens | Chamada que falha não tem contagem de tokens; o `run_usage` aceita tokens nulos | 9 |

**Evals**

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Runner próprio | `npm run eval` reaproveita a infra dos testes de integração: injeta eventos, roda com o modelo real e lê o banco. Sem framework externo; Langfuse self-hosted só se precisar ver traces | 9 |
| Estado final, não a fala | O caso confere linhas no Postgres: timer criado, aprovação pendente, nada na outbox, memória gravada ou não | 9 |
| Desfechos equilibrados | Cada caso declara o desfecho esperado (`sent`, `silent`, `deferred`, `asked`), com casos de agir e de não agir na mesma proporção. `asked` é o desfecho novo de "o agente perguntou" | 9 |
| Primeiro conjunto | 20 a 50 casos tirados de falhas reais, versionados no repositório | 9 |
| Juiz com modelo | Só onde código não alcança (tom, concisão). Começar com uma chamada única com rubrica, nota de 0 a 1, aprovado ou reprovado e a opção "Unknown"; testar um juiz por dimensão se houver ruído. Calibrado pelos rótulos do dono | 9 |
| Isolamento | Cada tentativa começa num schema limpo, com envio para um canal falso. A memória só passa de um caso para outro no eval de memória | 9 |
| Capacidade e regressão | A suíte de capacidade começa baixa; a de regressão fica perto de 100% e usa pass^3. Caso que a capacidade sempre acerta vai para a regressão | 9 |
| Portão de promoção | Uma versão de agente só vira ativa, e o `OPENAI_MODEL_*` só muda, se a regressão passar | 9 |
| Rejeições como casos | Aprovações rejeitadas pela pessoa viram casos de "deveria ter perguntado ou não feito" | 9 |
| Juiz cético e calibrado | Critérios explícitos com limite por critério (um abaixo reprova o todo), exemplos-âncora com a nota detalhada, prompt ajustado comparando o log do juiz com os rótulos do dono, e concordância juiz × rótulos medida a cada versão do prompt do juiz. Juiz separado continua generoso; sozinho, "a poor QA agent" | 9 |
| Critérios fora do prompt do agente | Os critérios do juiz não entram no prompt do agente; o texto do critério direciona o resultado | 9 |
| Troca de modelo com ablação | Ao trocar de modelo, rodar o eval desligando uma guarda por vez antes de remover qualquer uma. "Every component in a harness encodes an assumption about what the model can't do on its own" | 9 |
| Prompt de agente na altitude certa | Padrão para o corpo de `agents/<slug>.md`: seções claras e 2 ou 3 exemplos canônicos (enviar, ficar em silêncio, pedir aprovação, perguntar), que não são casos do eval | 9 |
| Revisão semanal | Comando que sorteia N runs para o dono ler e rotular. Os rótulos calibram o juiz | 9 |
| Eval antes da feature | Toda fatia nova acrescenta casos de eval para o comportamento que cria. Muda a skill `vertical-slice` | 9 |

**Segurança e supervisão**

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Três níveis de decisão | `read` passa direto; `write` (interna e reversível) passa direto; `sensitive` (sai do sistema ou não tem desfazer) pede aprovação. Classes da §8.2 | 9 |
| O que decide a aprovação | Só o pedido da pessoa e os argumentos exatos da tool call. O texto do agente e os resultados das tools ficam de fora. O botão mostra os argumentos e o pedido original | 9 |
| Âncora da autorização | Escolha do agente não é pedido da pessoa. Na rotina, a âncora é a mensagem declarada nela; na delegação, o pedido original em `onBehalfOf` | 7, 11 |
| Aprovar a intenção uma vez | Aprovar a rotina autoriza as escritas dentro do escopo declarado nela; o que sair do escopo ou for irreversível pede de novo | 7 |
| Negar e continuar | O bloqueio volta ao modelo como resultado da tool, com o motivo. Depois de 3 negações seguidas ou 20 no total, escala para a pessoa; sem ninguém olhando, encerra a run | 9 |
| O agente nunca muda as próprias permissões | Versão, concessões, políticas e rotinas do próprio agente só mudam com aprovação. Regra por função pura no registro de tools | 9 |
| Interromper e pausar | "Pare" aborta a run em andamento e descarta os efeitos em buffer. Pausar tudo segura worker e scheduler | 7 |
| Detector de injeção na entrada | Resultado de fonte externa passa por um classificador com o modelo rápido antes de entrar no contexto; se acusar, acrescenta um aviso e não descarta. Camada a mais, nunca a única | 12 |
| Checagem na delegação | Na ida, o pedido pode ser negado; na volta, as ações de B são revisadas e, se suspeitas, A recebe um aviso | 11 |
| Teto e orçamento na delegação | Teto de gasto por `correlationId`; o handoff traz orçamento de esforço; resultado grande vai num artefato com referência | 11 |
| Escala de esforço e qualidade de fonte | Regras explícitas no orquestrador (quantos agentes e tool calls por tipo de pedido) e preferência por fontes primárias | 12 |
| Checkpoint com versão | O formato do checkpoint tem versão, para um deploy não quebrar a retomada | 8 |
| Origem e retenção | Nota, página e resumo guardam os itens da sessão de onde vieram. "Nunca apagar" vale dentro do prazo de retenção; excluir uma pessoa expurga a sessão e o que derivou dela | 8, 14 |
| Sugerir "sempre permitir" | Quando a mesma tool e o mesmo destino são aprovados N vezes, o agente sugere; a pessoa decide. Nunca para `sensitive` | 14 |
| Ficha de risco | Cada agente e cada rotina declaram: conteúdo não confiável que leem, ações e em nome de quem, estrago se sair do controle, e se a ação dele é distinguível da da pessoa. Função pura recusa "lê não confiável + `sensitive` sem aprovação" | 9 |
| Lista de conteúdo não confiável | No `CLAUDE.md`: fontes externas, mensagens de quem não é o dono, mensagens de outros agentes, webhooks, páginas buscadas, memória escrita numa run marcada | 9 |
| Sem verbo de apagar | Nenhuma tool apaga recurso externo; rascunho e aprovação no lugar do envio direto. Regra no `CLAUDE.md` | 9 |
| Tool de escrita devolve o estado gravado | O resultado traz o que ficou no banco (timer com a próxima data, aprovação com o ID), para o agente conferir o efeito | 9 |
| Pausa por agente e modo só leitura | Além de pausar tudo: pausar um agente e desligar todas as tools `write` e `sensitive` de uma vez | 7 |
| Delegação não amplia capacidade | B age com as permissões de B; ação sensível pedida por delegação sempre vai para a pessoa, mesmo com "sempre permitir". Num caso real, um agente pediu a outro que escrevesse a correção que ele não podia | 11 |
| Identidade de serviço ou delegada | A run registra se agiu como o agente ou em nome de uma pessoa; run sem ninguém olhando age como o agente, com as permissões dele | 14 |
| Liberação gradual | Agente novo ou tool nova começa limitado a um grupo pequeno e se expande olhando a telemetria | 14 |
| Destinos permitidos por agente | `send` e `webhook_post` só alcançam canais, DMs e webhooks da lista do agente, validada por função pura. Destino permitido é capacidade concedida | 9 |
| Menções desligadas | Tudo que o agente envia, inclusive por webhook, sai com `allowedMentions: { parse: [] }`. Menção só com regra explícita | 9 |
| Nenhuma tool genérica de rede | Nada de `http_get` ou `http_post` livres. Fonte externa só alcança hosts fixos no código. Num teste interno da Anthropic, um phishing colado pela pessoa vazou credenciais em 24 de 25 tentativas; só os limites de ambiente seguraram | 9 |
| Segredos e canários na saída | O dispatcher bloqueia e alerta conteúdo com cara de segredo (o detector da memória, estendido à outbox). Uma string-canário plantada na memória e nos segredos, se aparecer na saída, indica vazamento | 9 |
| Menor privilégio do bot | O cargo do bot no Discord tem só ler, enviar e `Manage Webhooks`; nunca `Administrator`. Conferido no verify-cycle | 9 |
| Aprovação em lote com o plano | Quando a run para com várias chamadas sensíveis pendentes, sai uma mensagem só, com a lista exata das chamadas, "aprovar tudo" e botões individuais | 9 |
| Perguntar ou resolver | Lacuna de fato o agente resolve sozinho (memória, busca); preferência ou intenção, ele pergunta. Regra no prompt base e casos de eval do desfecho `asked` | 9 |
| Override de permissão por tool | A classe dá o padrão; a definição do agente pode bloquear qualquer tool ou liberar uma `write`, nunca afrouxar uma `sensitive` | 9 |
| Linha do tempo por `correlationId` | A mesma visão da run, agrupando a delegação inteira (A → B → resposta) | 9 |
| Memória envenenada que persiste | No início da run, o contexto injetado com marca de conteúdo externo passa pelo detector de injeção | 12 |
| Isolamento proporcional à supervisão | Com várias pessoas, padrões mais restritos para quem não é técnico | 14 |
| Tool remota que muda | Hash da descrição e do schema de cada tool de conector; mudou, desliga até revisão. Conector novo testado com dados falsos. Credencial por agente, revogável separadamente | 17 |
| Juiz automático de aprovação | Classificador com modelo no lugar da pessoa para `write` de risco médio. Só quando o volume de aprovações crescer; o auto mode tem 17% de ações exageradas que passaram | depois |

**Contexto**

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Limpar resultados antigos de tool | Na montagem da janela, resultado de tool com mais de N turnos vira um marcador com o ID do item ("relê com `session_read`"). O log fica inteiro; vem antes de gerar resumo | 8 |
| Resultado cortado com referência | O corte de 40 KB da 6c traz o ID do item e o deslocamento para buscar o resto | 8 |
| Prompt de compactação | Ajustado primeiro por cobertura e depois por precisão, em traces reais longos: guarda decisões, pendências e tarefas abertas; descarta saídas repetidas. Eval confere se fatos marcados sobrevivem ao resumo | 8 |
| Tools sem sobreposição | `memory_list` absorvida pelo `memory_search`; toda tool nova justifica que não sobrepõe outra, e as descrições entram no eval | 8 |
| Busca que devolve metadados | `memory_search` devolve caminho, título, data, tamanho e trecho; o agente decide o que abrir | 8 |

**Continuidade de tarefas**

| Ideia | Mecanismo no nosso modelo | Fase |
|---|---|---|
| Tarefa como checklist | `tasks/<id>` estruturado; `task_step_update` só muda o status e não apaga passos, por função pura. Evita vitória prematura e requisito que some | 11 |
| Run inicial do objetivo | A primeira run transforma o pedido no checklist completo, tudo pendente; as seguintes só avançam | 11 |
| Um passo por run | Cada run de objetivo avança um passo e grava o progresso; run que mexeu na tarefa sem registrar progresso gera aviso | 11 |
| Critério de pronto por passo | Cada passo do checklist traz critério de aceitação e como conferir, definidos na run inicial; a pessoa pode aprovar o plano | 11 |
| Verificação antes de concluir | `complete_objective` só é aceito depois de uma run de verificação separada, cética e só com tools de leitura, que confere o estado final contra os critérios | 11 |
| Retorno curto da delegação | A resposta de B tem teto de cerca de 2 mil tokens; o resto vai num artefato por referência | 11 |
| Bloco "tarefa ativa" | Quando um evento retoma uma tarefa, a janela já traz o checklist e a última entrada de progresso, montados pelo harness | 8 |

Não adotar: juiz automático no nível `sensitive`; afrouxar aprovação com base em dados de engenharia de software, que é fácil de conferir; tool que executa código (todo o trabalho de sandbox e VM do artigo de confinamento deixa de ser necessário enquanto ela não existir).

## 9. Decisões em aberto

- **Objetivo:** a PoC vira produto? Isso tira "multiusuário real" do fora de escopo do `CLAUDE.md`. Trava as fases 14 em diante.
- **Digest com um agente só:** decidido em 2026-11-20 deixar o `hn-source` para depois da fase 6. O `discord-source` depende do intent `MessageContent`.
- **UI:** web própria (React + AG-UI?) ou só canais de chat no começo.
- **Hospedagem:** Railway até qual escala; quando migrar para Kubernetes.
- **Cofre de credenciais:** qual provedor.
- **Interoperabilidade:** expor agentes via AG-UI ou MCP para aceitar agentes de outros frameworks, como o OpenBot faz.
- **Ambiente de execução:** dar computador isolado (navegador, arquivos) aos agentes. Recomendação: fora do plano até a fase 18. Se entrar, seguir o desenho de sandbox como tool da §8.11.
