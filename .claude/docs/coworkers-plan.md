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
 canais (Discord, Slack, web) ──▶ gateway ──▶ inbox(agent) ──▶ trigger ──▶ worker(agent)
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
| `worker` | Runs dos agentes (fila `runs`) | N (o lock por inbox garante 1 run por agente) |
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
| `connectors` | Integração por org (Slack, GitHub, webhook), com referência a credencial. |
| `credentials` | Referência a segredo num cofre externo. Nunca o segredo em texto. |
| `policies` | Regras allow/deny por org, agente e tool. |
| `audit_log` | Append-only: quem fez o quê, por qual agente, em qual run, com qual aprovação. |

Mudanças nas tabelas atuais:

- `events`, `sessions`, `memory`, `timers`, `outbox` e `approvals` ganham `org_id` e `agent_id`. O `user_id` vira `person_id` quando houver pessoa envolvida.
- A inbox passa a ser `(agent_id)`. O lock vira `hashtext(agent_id)`.
- A sessão passa a ser `(agent_id, conversation_id)`: um agente tem um transcript por conversa, não um global.
- A memória ganha escopo: `org` (compartilhada), `agent` (do agente) e `person` (preferências de cada pessoa com aquele agente).
- `approvals` ganha `required_role` e `decided_by_person_id`.
- Isolamento por tenant: todas as consultas filtram `org_id`. Avaliar Row Level Security do Postgres para impedir vazamento entre orgs.

## 4. Conexão entre agentes

### Princípio

Um agente nunca chama outro diretamente. Ele envia uma mensagem pela outbox, e o dispatcher a entrega como evento na inbox do destinatário. É o mesmo caminho de qualquer outra entrada, com as mesmas garantias: dedupe, atomicidade, retry e uma run por vez.

### Fluxo

1. O agente A chama a tool `message_agent({ to, kind, body })`. O `kind` é `request` (pede trabalho) ou `notify` (só informa).
2. A tool valida o pedido em função pura: o grant existe, os limites não estouraram e o destino está ativo. Se passar, grava um draft na outbox (`channel='agent'`).
3. No commit da run de A, o dispatcher entrega: insere em `events` do agente B, com `source='agent'` e `source_id = <outbox_id>`. É idempotente.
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
| Especialista interno | Para subtarefas curtas e sem estado próprio, `agent.asTool()` do SDK dentro da mesma run, sem passar pela inbox. Mais barato, mas sem isolamento. |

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

| Fase | Entrega | Critério de saída |
|---|---|---|
| 6. Agentes como entidade | Tabela `agents`, `agent_id` nas tabelas, instruções e tools por agente, lock por agente | Dois agentes no mesmo Discord, cada um com instruções próprias, sem misturar sessão e memória |
| 7. Conversas | `conversations`, sessão por `(agent, conversation)`, roteamento por menção | Um agente mantém contextos separados em dois canais |
| 8. Agente ↔ agente | `message_agent`, `agent_grants`, envelope, limites de profundidade e quantidade, `correlationId` | A delega para B, B responde, A consolida; um loop forçado é cortado no limite |
| 9. Digest multiagente | Orquestrador + agentes de fonte (`discord-source`, `hn-source`), schedule com horário e timezone na memória | Digest diário entregue; sem repetir itens (`sent/recent.md`) |
| 10. Ambiente de deploy | Dockerfile, `ROLE`, CI, staging no Railway, OpenTelemetry | Deploy de staging pelo CI; trace de uma run de ponta a ponta |
| 11. Multiusuário | `orgs`, `people`, `memberships`, identidades externas, aprovação por papel, `audit_log` | Duas pessoas na mesma org; só quem tem o papel aprova; tudo auditado |
| 12. Control plane e UI | API REST + WebSocket, UI web: agentes, conversas, aprovações, timers, auditoria | Criar e configurar um agente pela UI, sem mexer em `.env` |
| 13. Segundo canal | Slack (Socket Mode) usando o `ChannelRegistry` | Mesmo agente atende Discord e Slack, com identidade da pessoa unificada |
| 14. Políticas e credenciais | `policies` (deny antes de allow), cofre de credenciais, conectores por org | Tool bloqueada por política sem chegar a pedir aprovação; nenhuma credencial em `.env` de agente |
| 15. Multi-tenant em produção | RLS, orçamento por org, rate limits, backups, runbooks | Duas orgs isoladas em produção, com alertas e restauração testada |

## 7. Decisões em aberto

- **Objetivo:** a PoC vira produto? Isso tira "multiusuário real" do fora de escopo do `CLAUDE.md`.
- **Agentes no Discord:** um bot por agente (identidade visual própria, um token por agente) ou um bot único que roteia por menção ou comando.
- **UI:** web própria (React + AG-UI?) ou só canais de chat no começo.
- **Hospedagem:** Railway até qual escala; quando migrar para Kubernetes.
- **Cofre de credenciais:** qual provedor.
- **Interoperabilidade:** expor agentes via AG-UI ou MCP para aceitar agentes de outros frameworks, como o OpenBot faz.
- **Ambiente de execução:** dar computador isolado (navegador, arquivos) aos agentes. Recomendação: fora do plano até a fase 15.
