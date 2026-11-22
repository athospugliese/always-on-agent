# Sistema de memória dos agentes

Como um agente lembra entre uma run e outra: o que fica guardado, onde, quem escreve, como entra no prompt e quais tools mexem nisso.

Estado descrito: fatia 8 (v0.10.0) mais o fix de 2026-11-22 (regras de todo agente no prompt). O schema está em `data-model.md` (tabelas `memory`, `session_items`, `pending_memory_writes`); este doc explica o funcionamento.

Não confundir com `.claude/memory.md`, que são as notas do projeto para quem desenvolve.

## Camadas

A memória tem quatro camadas, da mais detalhada para a mais destilada:

| Camada | Onde fica | Quem escreve | Como o agente acessa |
|---|---|---|---|
| Transcript | `session_items` (por agente e conversa) | o SDK, a cada run | a janela traz o resumo e os itens recentes; o resto por `session_read` e `memory_search` |
| Notas | `memory`, paths `notes/*.md` | o agente (`memory_write`), a compactação, o dreaming | `memory_read`, `memory_search`; o índice entra em toda run |
| Wiki | `memory`, paths `wiki/*.md` (escopo `agent`) | só o dreaming | `memory_read`, `memory_search`; o link do índice entra em toda run |
| Contexto injetado | `instructions.md` e `notes/index.md` de cada escopo | o agente (`memory_write`, com aprovação no `instructions.md`) | carregado no início de toda run, sem tool |

Há também três arquivos com papel próprio:
- `profile.md` (escopo `person`): frontmatter lido pelo shell, sem passar pelo modelo. Hoje só `timezone`.
- `tasks/<nome>.md`: estado de uma tarefa (`status` no frontmatter e a seção `## Progresso`).
- `notes/fatos.md` (escopo `agent`): fatos salvos pela compactação.

## Escopos

Cada arquivo pertence a um escopo. A chave é `(org_id, scope, agent_id, person_id, path)`.

| Escopo | `agent_id` | `person_id` | O que guarda |
|---|---|---|---|
| `org` | nulo | nulo | regras de toda a organização |
| `agent` | preenchido | nulo | o trabalho do próprio agente, a wiki, os fatos da compactação |
| `person` | preenchido | preenchido | preferências daquela pessoa **com aquele agente** (o par) |

- **Leitura:** a run lê org, agente e, se o lote tem pessoa, a pessoa (`readScopesFor`).
- **Escrita:** vai para a pessoa quando a run tem pessoa; senão, para o agente (`writeScopeFor`). Uma run de rotina ou de sistema, sem pessoa, escreve no escopo `agent`.
- **Rotina:** `memory_access` da rotina (`{ org, agent, person }`, cada um `none`, `read_only` ou `read_write`) limita o que a run dela lê e escreve.

## Paths

| Path | Lê | Escreve | Regra |
|---|---|---|---|
| `instructions.md` | sim | sim | pede aprovação da pessoa |
| `profile.md` | sim | só no escopo `person` | frontmatter válido, `timezone` IANA |
| `notes/<tema>.md` | sim | sim | no escopo `person`, exige linhas de evidência e status |
| `notes/index.md` | sim | sim | uma linha por nota; entra em toda run |
| `tasks/<nome>.md` | sim | sim | |
| `wiki/<slug>.md`, `wiki/index.md` | sim | só o dreaming | |
| qualquer outro `*.md` (ex.: `sent/recent.md`) | sim | não | |

Validação comum: minúsculas, sem `..`, terminando em `.md`; conteúdo até 20 000 caracteres; recusa conteúdo com cara de segredo (chave `sk-`, token do Discord, chave privada, token do GitHub, URL de webhook).

## Como a memória entra na run

O prompt de cada run tem duas partes.

**Prompt de sistema** (estável, entra no cache da OpenAI), montado por `buildAgentSpec`:
1. o corpo de `agents/<slug>.md`;
2. `## Regras de todo agente` (`BASE_INSTRUCTIONS` em `src/core/agent/agent.core.ts`): ler o índice e as notas antes de agir, formato de nota com evidência e status, e a precedência "a memória carregada vence estas regras e as instruções do agente; pessoa vence agente, que vence org";
3. uma seção `## <tool>` por tool selecionada, em ordem de nome.

**Preâmbulo de memória** (`buildMemoryPreamble`), uma mensagem `user` antes dos eventos, montada a cada run e nunca gravada na sessão:
1. `instructions.md` e `notes/index.md` de cada escopo, na ordem org → agente → pessoa (a mais específica por último);
2. o link para `wiki/index.md`, se a wiki do agente existir (só o link, nunca o conteúdo);
3. o bloco "tarefa ativa", quando o evento é um follow-up com `task`;
4. o bloco "Passada de dreaming", só na run de dreaming.

Teto do preâmbulo: 200 linhas e 16 KB somando os escopos (`INJECTED_MAX_LINES`, `INJECTED_MAX_BYTES`, ou `limits` na versão do agente). Acima disso, o começo é cortado (a pessoa, por ser a última, é preservada primeiro), o agente recebe o aviso para descer o detalhe para uma nota com link, e o recibo da run ganha o corte `injectedContext`.

Precedência em conflito: pessoa > agente > org > corpo do agente > regras de todo agente.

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
| Aprovação | só quando o path é `instructions.md` |
| Parâmetros | `path`, `content` (substitui o arquivo inteiro), `after_delivery` (opcional) |
| Devolve | `<path> gravado.` (vale ao fim da run) ou o motivo da recusa |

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

## Escrita: do `memory_write` ao banco

1. A tool valida (funções puras em `memory.core.ts`) e encena a escrita no contexto da run (`stageMemory` ou `stageMemoryAfterDelivery`).
2. No commit da run, numa transação com a sessão, a outbox e os eventos, cada escrita vira um `VersionedWrite` com a versão esperada:
   - `exact`: o `updated_at` que a run leu com `memory_read`;
   - `absent`: a run leu e o arquivo não existia;
   - `notAfter`: a run não leu; vale se o arquivo não mudou desde o início da run (ou desde o checkpoint, quando a run foi retomada).
3. `writeGuarded` aplica com essa condição. Se alguma escrita bate em versão diferente, a transação é desfeita e a run volta para retry com o corte `memoryConflict`. Duas runs concorrentes nunca perdem dado: a segunda relê e regrava.
4. A origem vai para `memory.sources` (`sourcesOf`): os itens citados em `Evidência: itens N` e as entradas do campo `sources` do frontmatter (`notes/x.md` ou `session:<id>#<seq>`).
5. As escritas `after_delivery` guardam a versão esperada em `pending_memory_writes.expected_updated_at` (`-infinity` = "não existia") e seguem a mesma regra na entrega; versão diferente vira `discarded`, sem retry.

## Sessão como log

- **Gravação:** `session_items` é append-only. O SDK grava os itens da run no commit; nada é apagado.
- **Janela:** montada por função pura (`window.core.ts`). Entra o último item `summary` e os itens depois dele. Resultados de tool do histórico com mais de 3 turnos viram marcador com o `call_id`. Resultados acima de 40 KB são cortados só na janela, com o `call_id` e o deslocamento.
- **Checkpoint:** turnos que só usaram tools `read` são gravados durante a run, com `checkpoint: { format: 1, ... }`. Uma run que morre no meio retoma dali sem reenviar o evento nem refazer as leituras.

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

O dreaming não lê nem escreve a memória da pessoa (fase 14) e nunca escreve no contexto injetado, porque lê transcripts com texto de terceiros.

## Limites e configuração

| Variável (padrão) | `limits` na versão do agente | Efeito |
|---|---|---|
| `INJECTED_MAX_LINES` (200), `INJECTED_MAX_BYTES` (16384) | `injected_max_lines`, `injected_max_bytes` | teto do preâmbulo |
| `COMPACTION_TOKENS` (24000) | `compaction_tokens` | quando compactar |
| `WINDOW_RECENT_ITEMS` (20) | `window_recent_items` | itens fora do resumo |
| `STALE_TOOL_RESULT_TURNS` (3) | `stale_tool_result_turns` | quando um resultado vira marcador |
| `TOOL_OUTPUT_MAX_BYTES` (40960) | `tool_output_bytes` | corte na janela |
| `DREAM_WIKI_MAX_RATIO` (0,5) | | teto da wiki |

Mudar `limits` no frontmatter cria versão nova no `npm run seed`.

## Como medir

- `npm run eval:memory`: 8 casos em `evals/memory/cases.json`, com o modelo real e o banco de teste, com e sem memória. O relatório (`evals/memory/report.md`) mostra a nota por caso, a taxa de leitura da memória, o ganho com memória, os fatos marcados que sobreviveram ao resumo e as notas gravadas e recusadas.
- Último resultado (2026-11-22, `gpt-6-luna`): 7/8 com memória, 6/8 sem, leitura 100%, resumo 100%.

## Onde está o código

| Assunto | Arquivo |
|---|---|
| Paths, validação, preâmbulo, versão esperada, origem | `src/core/memory/memory.core.ts` |
| Busca e metadados | `src/core/memory/search.core.ts` |
| Dreaming (bloco, lint, limites de escrita) | `src/core/memory/dream.core.ts` |
| Tarefa ativa | `src/core/memory/task.core.ts` |
| Leitura e escrita no banco | `src/core/memory/memory.repository.ts`, `pending-writes.repository.ts` |
| Tools | `src/core/tools/builtin/memory.tools.ts`, `session.tools.ts` |
| Contexto da run (versões lidas, encenação) | `src/core/agent/run-context.ts` |
| Regras de todo agente | `src/core/agent/agent.core.ts` |
| Janela, compactação, checkpoint, releitura | `src/core/session/*.core.ts` |
| Orquestração (preâmbulo, commit, compactação, dreaming) | `src/core/worker/run.service.ts` |

## Limites conhecidos

- O agente só grava uma preferência se chamar `memory_write`. O modelo rápido às vezes não chama: no eval, "responda sempre em inglês" valeu na sessão e sumiu na seguinte.
- `instructions.md` chega como mensagem `user` no preâmbulo, depois do prompt de sistema, então pesa menos que o corpo do agente mesmo com a regra de precedência.
- `notes/fatos.md` da compactação fica no escopo `agent`, mesmo vindo de conversa com pessoa.
- A memória da pessoa é por par (pessoa, agente): uma preferência dita a um agente não vale para outro.

## Proposta em discussão (não implementada)

1. **Preferências no prompt de sistema:** um bloco `## Preferências` no fim das instruções, com o `instructions.md` de org, agente e pessoa e a frase "estas preferências vencem tudo acima". O preâmbulo fica só com o índice, a wiki e a tarefa ativa. O cache continua valendo para o corpo, as regras e as tools.
2. **Extrator automático:** evento `memory.extract` depois do commit de toda run com mensagem de pessoa. O modelo rápido, com schema, propõe itens com evidência. O que for permanente vai para o `instructions.md` da pessoa, e o resto para `notes/`, com dedupe e substituição da linha antiga.
3. **Aprovação:** sem aprovação no `instructions.md` do escopo `person` quando a evidência é a própria mensagem da pessoa; aprovação mantida nos escopos `agent` e `org`.
4. **Dreaming como rede de segurança:** preferências encontradas no transcript e não gravadas viram propostas em `notes/propostas.md` (`não confirmado`), nunca escrita direta no contexto injetado.
