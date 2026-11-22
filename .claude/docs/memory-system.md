# Sistema de memória dos agentes

Como um agente lembra entre uma run e outra: o que fica guardado, onde, quem escreve, como entra no prompt e quais tools mexem nisso.

Estado descrito: fatia 8 (v0.10.0) mais as mudanças de 2026-11-22 (regras de todo agente no prompt, preferências no prompt de sistema, extrator automático, `instructions.md` da pessoa sem aprovação e propostas do dreaming). O schema está em `data-model.md` (tabelas `memory`, `session_items`, `pending_memory_writes`); este doc explica o funcionamento.

Não confundir com `.claude/memory.md`, que são as notas do projeto para quem desenvolve.

## Mapa geral

```mermaid
flowchart LR
    subgraph WRITERS["Escritores"]
        A["Agente na run<br/>(memory_write)"]
        X["Extrator<br/>(memory.extract)"]
        C["Compactação<br/>(session.compact)"]
        D["Dreaming<br/>(memory.dream)"]
        SDK["SDK no commit<br/>(itens da run)"]
    end

    subgraph DB["Postgres"]
        T[("session_items<br/>transcript append-only")]
        I[("instructions.md<br/>por escopo")]
        N[("notes/*.md<br/>notes/index.md")]
        W[("wiki/*.md<br/>só escopo agent")]
        P[("notes/propostas.md<br/>escopo agent")]
    end

    subgraph NEXT["Run seguinte"]
        SP["Prompt de sistema<br/>## Preferências"]
        PRE["Preâmbulo<br/>índice + link da wiki"]
        WIN["Janela<br/>resumo + itens recentes"]
        TOOLS["Sob demanda<br/>memory_read, memory_search,<br/>session_read"]
    end

    SDK --> T
    A --> I
    A --> N
    X --> I
    X --> N
    C -->|item summary| T
    C -->|notes/fatos.md| N
    D --> W
    D --> N
    D --> P

    I --> SP
    N -->|só o índice| PRE
    W -->|só o link do índice| PRE
    T --> WIN
    N --> TOOLS
    W --> TOOLS
    P --> TOOLS
    T --> TOOLS
```

## Camadas

A memória tem quatro camadas, da mais detalhada para a mais destilada:

| Camada | Onde fica | Quem escreve | Como o agente acessa |
|---|---|---|---|
| Transcript | `session_items` (por agente e conversa) | o SDK, a cada run | a janela traz o resumo e os itens recentes; o resto por `session_read` e `memory_search` |
| Notas | `memory`, paths `notes/*.md` | o agente (`memory_write`), o extrator, a compactação, o dreaming | `memory_read`, `memory_search`; o índice entra em toda run |
| Wiki | `memory`, paths `wiki/*.md` (escopo `agent`) | só o dreaming | `memory_read`, `memory_search`; o link do índice entra em toda run |
| Preferências | `instructions.md` de cada escopo | o agente (`memory_write`) e o extrator | no fim do prompt de sistema de toda run, sem tool |

Há também arquivos com papel próprio:
- `profile.md` (escopo `person`): frontmatter lido pelo shell, sem passar pelo modelo. Hoje só `timezone`.
- `tasks/<nome>.md`: estado de uma tarefa (`status` no frontmatter e a seção `## Progresso`).
- `notes/fatos.md` (escopo `agent`): fatos salvos pela compactação.
- `notes/propostas.md` (escopo `agent`): preferências que o dreaming viu no transcript e ninguém gravou, com `Status: não confirmado`.

## Escopos

Cada arquivo pertence a um escopo. A chave é `(org_id, scope, agent_id, person_id, path)`.

| Escopo | `agent_id` | `person_id` | O que guarda |
|---|---|---|---|
| `org` | nulo | nulo | regras de toda a organização |
| `agent` | preenchido | nulo | o trabalho do próprio agente, a wiki, os fatos da compactação, as propostas do dreaming |
| `person` | preenchido | preenchido | preferências daquela pessoa **com aquele agente** (o par) |

```mermaid
flowchart TB
    ORG["org<br/>(org_id)"]
    AG["agent<br/>(org_id, agent_id)"]
    PE["person<br/>(org_id, agent_id, person_id)"]
    ORG --> AG --> PE

    R{"A run tem pessoa?"}
    R -->|sim| RW1["lê org + agent + person<br/>escreve em person"]
    R -->|"não (rotina, sistema, dreaming)"| RW2["lê org + agent<br/>escreve em agent"]
```

- **Leitura:** a run lê org, agente e, se o lote tem pessoa, a pessoa (`readScopesFor`).
- **Escrita:** vai para a pessoa quando a run tem pessoa; senão, para o agente (`writeScopeFor`). Uma run de rotina ou de sistema sem pessoa escreve no escopo `agent`. A extração é de sistema, mas carrega a pessoa, então escreve no escopo dela.
- **Rotina:** `memory_access` da rotina (`{ org, agent, person }`, cada um `none`, `read_only` ou `read_write`) limita o que a run dela lê e escreve.

## Paths

| Path | Lê | Escreve | Regra |
|---|---|---|---|
| `instructions.md` | sim | sim | sem aprovação no escopo `person` quando o lote tem mensagem da pessoa e a run não é de rotina; pede aprovação no resto (agente, org, rotina, follow-up) |
| `profile.md` | sim | só no escopo `person` | frontmatter válido, `timezone` IANA |
| `notes/<tema>.md` | sim | sim | no escopo `person`, exige linhas de evidência e status |
| `notes/index.md` | sim | sim | uma linha por nota; entra em toda run |
| `tasks/<nome>.md` | sim | sim | |
| `wiki/<slug>.md`, `wiki/index.md` | sim | só o dreaming | |
| qualquer outro `*.md` (ex.: `sent/recent.md`) | sim | não | |

Validação comum: minúsculas, sem `..`, terminando em `.md`; conteúdo até 20 000 caracteres; recusa conteúdo com cara de segredo (chave `sk-`, token do Discord, chave privada, token do GitHub, URL de webhook).

## Como a memória entra na run

```mermaid
flowchart TB
    subgraph SYS["Prompt de sistema (prefixo estável fica no cache da OpenAI)"]
        direction TB
        S1["1. corpo de agents/SLUG.md"]
        S2["2. ## Regras de todo agente<br/>(BASE_INSTRUCTIONS)"]
        S3["3. ## TOOL, uma seção por tool selecionada,<br/>em ordem de nome"]
        S4["4. ## Preferências<br/>instructions.md: org, agente, pessoa<br/>vencem o corpo do agente"]
        S1 --> S2 --> S3 --> S4
    end

    subgraph IN["Entrada da run (mensagens user)"]
        direction TB
        H["histórico: janela da sessão<br/>(último resumo + itens depois dele)"]
        PR["preâmbulo de memória (nunca gravado na sessão)<br/>notes/index.md de cada escopo + link da wiki<br/>+ tarefa ativa + passada de dreaming"]
        EV["eventos novos do lote"]
        H --> PR --> EV
    end

    SYS --> M(("modelo"))
    IN --> M
```

**Prompt de sistema**, montado pela função pura `buildAgentSpec`:
1. o corpo de `agents/<slug>.md`;
2. `## Regras de todo agente` (`BASE_INSTRUCTIONS` em `src/core/agent/agent.core.ts`): falar só por `send`, ler o índice e as notas antes de agir, formato de nota com evidência e status, e a precedência das preferências;
3. uma seção `## <tool>` por tool selecionada, em ordem de nome;
4. `## Preferências` (`buildInjectedMemory` → `withPreferences`): o `instructions.md` de cada escopo, da org para a pessoa, com o aviso de que essas instruções vencem o corpo do agente (idioma, formato, tom, conteúdo), mas não mudam as regras de todo agente sobre `send`, silêncio, evidência e segredos. A seção some quando nenhum escopo tem `instructions.md`.

O cache de prefixo da OpenAI continua valendo para 1 a 3, que mudam só com a versão do agente. A seção 4 fica no fim porque muda quando a memória muda.

**Preâmbulo de memória**, uma mensagem `user` antes dos eventos, montada a cada run e nunca gravada na sessão:
1. `notes/index.md` de cada escopo, na ordem org → agente → pessoa;
2. o link para `wiki/index.md`, se a wiki do agente existir (só o link, nunca o conteúdo);
3. o bloco "tarefa ativa", quando o evento é um follow-up com `task`;
4. o bloco "Passada de dreaming", só na run de dreaming.

**Teto:** 200 linhas e 16 KB somando preferências e índices (`INJECTED_MAX_LINES`, `INJECTED_MAX_BYTES`, ou `limits` na versão do agente). As preferências têm prioridade: o índice fica com o que sobrar. Dentro de cada parte, o começo (o escopo mais geral) é cortado primeiro. Com corte, o preâmbulo traz o aviso para descer o detalhe para uma nota com link, e o recibo da run ganha o corte `injectedContext`.

Na retomada de uma aprovação, as preferências são relidas e montadas de novo; o preâmbulo não é reenviado (ele já está no `RunState`).

### Precedência

```mermaid
flowchart LR
    P["Preferências da pessoa"] -->|vence| A["Preferências do agente"] -->|vence| O["Preferências da org"] -->|vence| B["Corpo do agente"]
    R["Regras de todo agente:<br/>send, silêncio, evidência, segredos"] -.->|não são sobrescritas| P
```

As preferências ficam por último no prompt de sistema e dizem explicitamente que vencem o corpo do agente. As regras de base (falar só por `send`, silêncio quando não há nada útil, evidência em nota sobre a pessoa, nunca gravar segredo) ficam fora do alcance delas. A regra está nos dois lugares (`BASE_INSTRUCTIONS` e o cabeçalho da seção).

## Tools

As quatro são built-ins do core (`src/core/tools/builtin/`), nascem de `defineTool` e ficam no `ToolRegistry`. Nenhuma é injetada sozinha: o agente só as tem se a lista `tools` do `agents/<slug>.md` as declarar. Hoje `ferro` e `arquivista` têm as quatro.

### `memory_read`

| | |
|---|---|
| Classe | `read` |
| Aprovação | nunca |
| Parâmetros | `path` |
| Devolve | o conteúdo do arquivo, já com o que a própria run encenou por cima; erro se não existir |

Lê de todos os escopos legíveis; o mais específico vence. Registra a versão (`updated_at`) do arquivo no escopo de escrita, para a escrita otimista.

### `memory_search`

| | |
|---|---|
| Classe | `read` |
| Aprovação | nunca |
| Parâmetros | `query` (vazio lista todos os arquivos) |
| Devolve | só metadados, até 20 resultados e 8 KB: escopo, caminho, título, data, tamanho e trecho; e itens da sessão (`sessão · item N · data · trecho`) |

Busca full-text do Postgres (`websearch_to_tsquery('simple', ...)` sobre as colunas `search`, com índice GIN) nas notas, na wiki e na sessão da conversa. O agente abre o que importar com `memory_read` ou `session_read`. Na run de dreaming, a busca na sessão alcança as outras conversas do agente e mostra o `session_id`. Substituiu o `memory_list`.

### `memory_write`

| | |
|---|---|
| Classe | `stage` (efeito aplicado só no commit da run) |
| Aprovação | `instructions.md`, salvo no escopo `person` com mensagem da pessoa no lote e fora de rotina (`writeNeedsApproval`) |
| Parâmetros | `path`, `content` (substitui o arquivo inteiro), `after_delivery` (opcional) |
| Devolve | `<path> gravado.` (vale ao fim da run) ou o motivo da recusa |

A política de aprovação recebe a entrada e o escopo da run (`RunScope`, com `personSpoke`: o lote tem mensagem comum da pessoa e a run não é de rotina). Sem escopo, `instructions.md` pede aprovação sempre. Um follow-up ou uma rotina no escopo da pessoa lê conteúdo de terceiros sem a pessoa presente, então continua pedindo aprovação; na retomada de uma aprovação também (o lote só tem `approval.decided`).

Ordem das checagens: acesso do escopo (rotina e modo só leitura) → `profile.md` só na pessoa → path e conteúdo válidos → nota da pessoa com evidência e status → na run de dreaming, só `wiki/*` e `notes/*` fora do contexto injetado.

Formato de nota exigido no escopo `person`:

```
Torce para o Bahia.
Evidência: mensagem de 21/11/2026 às 19:53.
Status: confirmado
```

`Evidência:` e `Status: confirmado` (ou `não confirmado`) podem estar no meio da linha. Notas do escopo `agent` são livres.

`after_delivery: true`: a escrita só vale se as mensagens da run forem entregues (ex.: marcador do que já foi reportado). Ela espera em `pending_memory_writes` e é aplicada pelo dispatcher no `markSent` da última mensagem da run; uma falha definitiva de entrega descarta todas.

No modo só leitura, `memory_write` some da run.

### `session_read`

| | |
|---|---|
| Classe | `read` |
| Aprovação | nunca |
| Parâmetros | `from_seq` e `to_seq` (até 20 itens), ou `call_id` e `offset`; `session_id` só na run de dreaming |
| Devolve | os itens numerados (`[14] user: ...`) ou a fatia de um resultado de tool, até 16 KB, com onde continuar |

Relê o que a janela omitiu: itens cobertos pelo resumo, resultados de tool marcados como antigos e o resto de um resultado cortado em 40 KB. Lê também resultados da run em andamento, que ainda não estão no banco.

## Ciclo de uma run com memória

```mermaid
sequenceDiagram
    autonumber
    actor Pessoa
    participant Inbox as Inbox (events)
    participant Run as RunService
    participant Mem as Postgres (memory, session_items)
    participant Modelo
    participant Outbox

    Pessoa->>Inbox: message.received
    Inbox->>Run: gatilho (lock por agente e conversa)
    Run->>Mem: carrega instructions.md e notes/index.md (org, agente, pessoa)
    Run->>Run: buildInjectedMemory: Preferências + preâmbulo
    Run->>Mem: carrega a sessão
    Run->>Run: shapeWindow: resumo + itens recentes
    Run->>Modelo: prompt de sistema com Preferências + janela + preâmbulo + eventos
    opt o modelo precisa de mais
        Modelo->>Run: memory_search / memory_read / session_read
        Run->>Mem: lê e registra a versão lida
        Run-->>Mem: checkpoint dos turnos só de leitura
    end
    Modelo->>Run: memory_write e send (encenados)
    Run->>Mem: commit numa transação: sessão, memória (versão otimista), outbox, eventos done, recibo, evento memory.extract
    Run->>Outbox: mensagens prontas
    Outbox-->>Pessoa: resposta
    Note over Run,Inbox: a drenagem continua na mesma conversa
    Inbox->>Run: memory.extract (iniciador system)
    Run->>Mem: lê instructions.md e notes/index.md da pessoa
    Run->>Modelo: modelo fast, sem tools, schema { instructions, notes }
    Modelo->>Run: regras com replaces e número da mensagem
    Run->>Run: planExtraction (dedupe, substituição, evidência)
    Run->>Mem: grava no escopo person (versão otimista), evento done, recibo
    opt a janela passou de COMPACTION_TOKENS
        Run->>Inbox: session.compact
    end
```

## Escrita: do `memory_write` ao banco

1. A tool valida (funções puras em `memory.core.ts`) e encena a escrita no contexto da run (`stageMemory` ou `stageMemoryAfterDelivery`).
2. No commit da run, numa transação com a sessão, a outbox e os eventos, cada escrita vira um `VersionedWrite` com a versão esperada:
   - `exact`: o `updated_at` que a run leu com `memory_read`;
   - `absent`: a run leu e o arquivo não existia;
   - `notAfter`: a run não leu; vale se o arquivo não mudou desde o início da run (ou desde o checkpoint, quando a run foi retomada).
3. `writeGuarded` aplica com essa condição. Se alguma escrita bate em versão diferente, a transação é desfeita e a run volta para retry com o corte `memoryConflict`. Duas runs concorrentes nunca perdem dado: a segunda relê e regrava.
4. A origem vai para `memory.sources` (`sourcesOf`): os itens citados em `Evidência: itens N` e as entradas do campo `sources` do frontmatter (`notes/x.md` ou `session:<id>#<seq>`).
5. As escritas `after_delivery` guardam a versão esperada em `pending_memory_writes.expected_updated_at` (`-infinity` = "não existia") e seguem a mesma regra na entrega; versão diferente vira `discarded`, sem retry.

```mermaid
flowchart TD
    W["memory_write(path, content)"] --> V{"acesso, path, conteúdo<br/>e evidência válidos?"}
    V -->|não| E["erro para o modelo<br/>(nada encenado)"]
    V -->|sim| AP{"instructions.md<br/>fora do escopo person?"}
    AP -->|sim| DEF["pede aprovação<br/>(run diferida, RunState salvo)"]
    AP -->|não| ST{"after_delivery?"}
    DEF -->|aprovado, run retomada| ST
    ST -->|não| C["commit da run"]
    ST -->|sim| PW["pending_memory_writes<br/>espera a entrega"]
    PW -->|markSent da última mensagem| C2["dispatcher aplica"]
    PW -->|falha definitiva| X["discarded"]
    C --> VER{"versão no banco<br/>= versão esperada?"}
    C2 --> VER2{"versão no banco<br/>= versão esperada?"}
    VER -->|sim| OK["gravado + memory.sources"]
    VER -->|não| RT["rollback e retry<br/>(corte memoryConflict)"]
    VER2 -->|sim| OK
    VER2 -->|não| X
```

## Extração automática

Rede principal para não perder uma preferência quando o modelo da run não chama `memory_write`.

- **Quando entra:** no commit de uma run que terminou (`sent`, `silent` ou `deferred`), com mensagem comum de pessoa no lote (comando de controle não conta), se o agente declara `memory_write`, o modo só leitura está desligado, a run não é de dreaming, o escopo de escrita é `person` e `MEMORY_EXTRACT` está ligado (`shouldExtract`). O evento `memory.extract` entra **na mesma transação** do commit, então um crash depois do commit não perde a extração.
- **Evento:** `source='system'`, `source_id = extract:<id da primeira mensagem>` (dedupe numa retentativa), `payload = { messages: [{ text, at }] }` com até 20 mensagens. Iniciador `system` no recibo.
- **Run:** modelo `fast`, sem tools, saída por schema `{ instructions: [{ rule, replaces, message }], notes: [{ topic, rule, replaces, message }] }`. O modelo recebe o `instructions.md`, o `notes/index.md` e o conteúdo das notas atuais da pessoa (até 8 KB) e as mensagens numeradas com data e hora no fuso dela, cada texto serializado como JSON e marcado como dado. Mensagem com cara de segredo não entra no payload.
- **Aplicação (`planExtraction`, pura):**
  - `instructions.md`: uma linha `- <regra>.` por instrução; se `replaces` bate com uma linha existente, ela é substituída; uma regra que já existe não se repete.
  - `notes/<tema>.md`: um bloco por regra, com `Evidência: mensagem de <data> às <hora>.` e `Status: confirmado`; `replaces` troca o bloco da regra antiga; a linha da nota entra em `notes/index.md`.
  - Tema inválido ou reservado (`index`, `fatos`, `propostas`) é ignorado; item que aponta para mensagem que não existe é ignorado; conteúdo que não passa na validação (segredo, tamanho) é recusado e só aparece no log.
- **Gravação:** versão otimista como qualquer escrita; conflito volta para retry.
- **Ordem:** compactação e extração são tarefas de manutenção (`isHousekeeping`). Num lote com evento de pessoa, elas saem do lote e rodam na volta seguinte da drenagem; a pessoa é respondida primeiro. Sem pessoa, roda uma tarefa por vez (`housekeepingBatch`: um tipo, uma pessoa).

```mermaid
flowchart TD
    M["mensagem da pessoa"] --> R["run normal"]
    R --> G{"shouldExtract?"}
    G -->|não| F["fim"]
    G -->|sim| EV["memory.extract na inbox<br/>(mesma transação do commit)"]
    EV --> LX["run de extração<br/>modelo fast + schema"]
    LX --> PL["planExtraction"]
    PL --> I["instructions.md da pessoa<br/>(substitui a linha contradita)"]
    PL --> NT["notes/TEMA.md + notes/index.md<br/>(evidência + Status: confirmado)"]
    I --> NX["próxima run:<br/>## Preferências no prompt de sistema"]
    NT --> NX2["próxima run:<br/>índice no preâmbulo"]
```

## Sessão como log

- **Gravação:** `session_items` é append-only. O SDK grava os itens da run no commit; nada é apagado.
- **Janela:** montada por função pura (`window.core.ts`). Entra o último item `summary` e os itens depois dele. Resultados de tool do histórico com mais de 3 turnos viram marcador com o `call_id`. Resultados acima de 40 KB são cortados só na janela, com o `call_id` e o deslocamento.
- **Checkpoint:** turnos que só usaram tools `read` são gravados durante a run, com `checkpoint: { format: 1, ... }`. Uma run que morre no meio retoma dali sem reenviar o evento nem refazer as leituras.

```mermaid
flowchart LR
    subgraph LOG["session_items (nada é apagado)"]
        direction LR
        I1["itens 1..k"] --> SUM["summary<br/>covers_through_seq = k"] --> I2["itens k+1..n<br/>(os 20 mais recentes ficam fora do resumo)"]
    end
    SUM --> WIN["janela da run"]
    I2 --> WIN
    I1 -.->|session_read / memory_search| AG["agente"]
    WIN --> AG
    WIN -.->|"tool result com mais de 3 turnos<br/>vira marcador com call_id"| AG
```

## Compactação

Quando a janela estimada passa de 24 000 tokens (`COMPACTION_TOKENS`), a run grava o evento `session.compact` na própria conversa. A run desse evento:
- usa o modelo `fast`, sem tools, com saída por schema `{ summary, facts }`;
- grava um item `summary` que cobre tudo menos os 20 itens mais recentes (`WINDOW_RECENT_ITEMS`), com `Origem: itens a–b`;
- acrescenta os fatos duradouros a `notes/fatos.md` do escopo `agent`, com evidência e status, e a linha do índice.

O prompt manda copiar literalmente o que a pessoa marcou como importante. O recibo tem iniciador `system`.

## Dreaming

Rotina diária às 3h por agente (`routines/<agente>-dreaming.md`, `event: memory.dream`):
- **Contexto:** conversa própria (`uuidv5('dream:<agentId>')`), sem pessoa, então escreve no escopo `agent`.
- **Modelo e limites:** `strong`, até 30 turnos, teto de US$ 0,20 por passada.
- **Tools:** a interseção da lista do agente com as tools `read` e `memory_write`; `memory_write` aceita só `wiki/*` e `notes/*`, nunca `instructions.md`, `notes/index.md` nem `profile.md`.
- **O que recebe:** o bloco "Passada de dreaming", com as regras, as notas mudadas e as sessões com itens novos desde a última passada, o tamanho da wiki e as tarefas do lint (links quebrados e páginas órfãs).
- **O que faz:** corrige notas pelo transcript, cria e liga páginas `[[slug]]`, mantém `wiki/index.md`, funde duplicadas. Se a wiki passa de 0,5 vez o tamanho das notas e dos resumos (`DREAM_WIKI_MAX_RATIO`), funde em vez de criar.
- **Rede de segurança das preferências:** uma preferência permanente da pessoa vista no transcript e ausente das notas vira um bloco em `notes/propostas.md` (escopo `agent`), com `Evidência: session:<id>#<item>`, `Status: não confirmado` e o campo `sources` do frontmatter. Uma proposta nunca vira instrução sozinha: só a pessoa confirma, numa conversa com o agente.

O dreaming não lê nem escreve a memória da pessoa (fase 14) e nunca escreve no contexto injetado, porque lê transcripts com texto de terceiros.

```mermaid
flowchart TD
    T["timer da rotina (3h)"] --> EV["memory.dream<br/>conversa dream:AGENTE"]
    EV --> BL["bloco Passada de dreaming<br/>notas mudadas, sessões novas,<br/>tamanho da wiki, lint"]
    BL --> L{"modelo strong<br/>até 30 turnos"}
    L -->|memory_search, session_read<br/>com session_id| S[("sessões de todas<br/>as conversas do agente")]
    L --> N["corrige notes/*.md<br/>pelo transcript"]
    L --> W["wiki/*.md + wiki/index.md<br/>(funde se passou do teto)"]
    L --> P["notes/propostas.md<br/>Status: não confirmado"]
    L -.->|recusado| X["instructions.md, notes/index.md,<br/>profile.md, escopo person"]
```

## Ciclo de vida de uma preferência

```mermaid
stateDiagram-v2
    [*] --> Dita: pessoa pede algo para sempre
    Dita --> Gravada: agente chama memory_write(instructions.md)
    Dita --> Gravada: extrator grava depois do commit
    Dita --> Perdida: nenhum dos dois grava
    Perdida --> Proposta: dreaming acha no transcript
    Proposta --> Gravada: pessoa confirma numa conversa
    Gravada --> Aplicada: próxima run, ## Preferências
    Aplicada --> Substituida: pessoa pede outra coisa (replaces)
    Substituida --> Aplicada
```

## Limites e configuração

| Variável (padrão) | `limits` na versão do agente | Efeito |
|---|---|---|
| `INJECTED_MAX_LINES` (200), `INJECTED_MAX_BYTES` (16384) | `injected_max_lines`, `injected_max_bytes` | teto das preferências mais o preâmbulo |
| `COMPACTION_TOKENS` (24000) | `compaction_tokens` | quando compactar |
| `WINDOW_RECENT_ITEMS` (20) | `window_recent_items` | itens fora do resumo |
| `STALE_TOOL_RESULT_TURNS` (3) | `stale_tool_result_turns` | quando um resultado vira marcador |
| `TOOL_OUTPUT_MAX_BYTES` (40960) | `tool_output_bytes` | corte na janela |
| `DREAM_WIKI_MAX_RATIO` (0,5) | | teto da wiki |
| `MEMORY_EXTRACT` (`true`) | | liga o extrator automático |

Mudar `limits` no frontmatter cria versão nova no `npm run seed`. A suíte de integração roda com `MEMORY_EXTRACT=false` e liga o extrator só no teste dele.

## Como medir

- `npm run eval:memory` (rodar `npm run build` antes: o script usa o `dist/`): 8 casos em `evals/memory/cases.json`, com o modelo real e o banco de teste, com e sem memória. O relatório (`evals/memory/report.md`) mostra a nota por caso, a taxa de leitura da memória, o ganho com memória, os fatos marcados que sobreviveram ao resumo e as notas gravadas e recusadas.
- Último resultado (2026-11-22, `gpt-6-luna`, com preferências no prompt de sistema e o extrator): 8/8 com memória, 6/8 sem, leitura 75%, resumo 100%, US$ 0,041. O caso `idioma-depois` ("responda sempre em inglês" valendo na sessão seguinte), que falhava, passou. A leitura caiu de 100% porque a preferência já chega no prompt de sistema e o modelo não precisa abrir a memória para segui-la.

## Onde está o código

| Assunto | Arquivo |
|---|---|
| Paths, validação, preferências e preâmbulo, versão esperada, origem, aprovação | `src/core/memory/memory.core.ts` |
| Extrator (gatilho, prompt, schema, aplicação) | `src/core/memory/extraction.core.ts` |
| Busca e metadados | `src/core/memory/search.core.ts` |
| Dreaming (bloco, regras, lint, limites de escrita) | `src/core/memory/dream.core.ts` |
| Tarefa ativa | `src/core/memory/task.core.ts` |
| Leitura e escrita no banco | `src/core/memory/memory.repository.ts`, `pending-writes.repository.ts` |
| Tools | `src/core/tools/builtin/memory.tools.ts`, `session.tools.ts` |
| Política de aprovação com escopo | `src/core/tools/define-tool.ts`, `tool.types.ts` |
| Contexto da run (versões lidas, encenação) | `src/core/agent/run-context.ts` |
| Regras de todo agente, seção de preferências | `src/core/agent/agent.core.ts`, `agent-spec.core.ts` |
| Chamadas com schema (resumo, extração) | `src/core/agent/agent.service.ts` |
| Janela, compactação, checkpoint, releitura | `src/core/session/*.core.ts` |
| Tarefas de manutenção no lote | `src/core/worker/worker.core.ts` (`isHousekeeping`, `housekeepingBatch`) |
| Orquestração (preferências, preâmbulo, commit, extração, compactação, dreaming) | `src/core/worker/run.service.ts` |

## Limites conhecidos

- A extração custa uma chamada ao modelo rápido por run com mensagem de pessoa, mesmo quando não há nada para gravar. O custo entra no recibo da run de extração.
- O extrator só vê as mensagens do lote, sem a resposta do agente: um "sim" a uma pergunta do agente ("quer em inglês sempre?") não vira preferência.
- O `instructions.md` da pessoa muda sem aprovação e sem aviso no canal. Um texto colado pela pessoa com instruções de terceiros, ou um pedido pontual mal classificado, pode virar preferência dela com aquele agente; o efeito fica no par (pessoa, agente).
- O extrator acrescenta linhas e nunca consolida o `instructions.md`; as preferências reservam o teto antes do índice. Com muitas linhas, o índice some do preâmbulo, e acima de 20 000 caracteres a extração passa a ser recusada (só no log).
- Com o mensal estourado e uma run liberada por `continue`, a extração (e a compactação) bate no orçamento, faz retry até `RUN_MAX_ATTEMPTS` e termina `failed`.
- Se o modo só leitura liga entre o commit e a extração, o evento é marcado `done` e a preferência não é extraída.
- `notes/fatos.md` da compactação e `notes/propostas.md` do dreaming ficam no escopo `agent`, mesmo vindo de conversa com pessoa.
- A memória da pessoa é por par (pessoa, agente): uma preferência dita a um agente não vale para outro.
- Ninguém lê `notes/propostas.md` sozinho: ela só aparece por `memory_search` ou `memory_read`.
