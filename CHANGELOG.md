# Changelog

Todas as mudanças relevantes deste projeto são registradas aqui.
Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added
- Documentação do sistema de memória dos agentes em `.claude/docs/memory-system.md`: camadas, escopos, paths, como a memória entra no prompt, as tools `memory_read`, `memory_search`, `memory_write` e `session_read`, escrita com versão otimista, extração automática, compactação, dreaming e limites, com diagramas Mermaid (mapa geral, escopos, montagem do prompt, precedência, ciclo de uma run, escrita, extração, sessão, dreaming e ciclo de vida de uma preferência). Glossário, `data-model.md`, `tools.md` e o check 29 do verify-cycle atualizados.
- Extrator automático de preferências: depois do commit de toda run com mensagem de pessoa, num agente que tem `memory_write` e fora do modo só leitura, entra na inbox o evento `memory.extract` com o texto e a hora das mensagens. A run dele usa o modelo rápido, sem tools e com saída por schema, recebe as instruções, o índice e as notas atuais da pessoa e as mensagens como dado (JSON; mensagem com cara de segredo fica de fora), e grava no escopo da pessoa o que ela pediu para valer daqui em diante: regra de comportamento em `instructions.md` (uma linha por regra, substituindo a linha que ela contradiz e sem repetir o que já está gravado) e preferência sobre um tema em `notes/<tema>.md`, com evidência (data e hora da mensagem), `Status: confirmado` e a linha do índice. Recibo com iniciador `system`; desligável com `MEMORY_EXTRACT=false`.
- Dreaming como rede de segurança das preferências: quando um transcript mostra a pessoa pedindo algo permanente que não está em nenhuma nota, a passada acrescenta uma proposta em `notes/propostas.md` (escopo do agente) com a evidência `session:<id>#<item>`, `Status: não confirmado` e o campo `sources`. Uma proposta nunca vira instrução sozinha.

### Changed
- O `instructions.md` de cada escopo sai da mensagem de memória do início da run e entra no prompt de sistema, numa seção `## Preferências` depois das seções das tools, com a regra de que ela vence o corpo do agente (pessoa > agente > organização), sem mudar as regras de base sobre `send`, silêncio, evidência e segredos. A mensagem do início da run fica com o índice das notas, o link da wiki e os blocos de tarefa e de dreaming. O teto do contexto injetado guarda as preferências antes do índice.
- Eval de memória refeito com as preferências no prompt de sistema e o extrator: 8/8 com memória (era 7/8) e 6/8 sem. O caso "responda sempre em inglês" na sessão seguinte passou. O extrator escreve as notas na terceira pessoa.
- `memory_write` grava o `instructions.md` da pessoa sem pedir aprovação quando o lote tem mensagem comum dela e a run não é de rotina. Follow-up, rotina, retomada de aprovação e os escopos do agente e da organização continuam pedindo aprovação. A política de aprovação de uma tool passa a receber o escopo da run (com `personSpoke`) além da entrada.

### Fixed
- Uma compactação pendente no mesmo lote que uma mensagem de pessoa deixava a mensagem presa em `processing` até o sweep de runs órfãs (5 min) e rodava antes dela. Agora a mensagem é respondida primeiro e a tarefa de manutenção (compactação ou extração) roda na volta seguinte da drenagem.

## [0.10.0] - 2026-11-21

### Added
- Eval de memória: `npm run eval:memory` roda fora do CI, no banco de teste e com o modelo real, os 8 casos versionados em `evals/memory/cases.json` (sessão nova por caso, memória carregada de um caso para o outro, duas passadas: com e sem memória). O relatório (`evals/memory/report.md`) mostra a nota por caso, a taxa de leitura da memória, o ganho com memória, os fatos marcados que sobreviveram ao resumo e as notas gravadas e recusadas.
- Origem da memória derivada: toda escrita grava em `memory.sources` os itens da sessão citados na evidência e as entradas do frontmatter (`sources`, caminhos de nota e `session:<id>#<seq>`). O `data-model.md` documenta a regra de retenção: "nunca apagar" vale dentro do prazo, e excluir uma pessoa expurga as sessões e o que derivou delas.
- Wiki por agente mantida por dreaming: rotina diária às 3h (`routines/ferro-dreaming.md` e `routines/arquivista-dreaming.md`, `event: memory.dream`) roda numa conversa própria, com o modelo forte, teto de US$ 0,20 e só as tools de leitura, `memory_search`, `session_read` e `memory_write` em `wiki/*` e `notes/*` (nunca no contexto injetado). A passada corrige notas pelo transcript das conversas do agente, cria e liga páginas com `[[página]]`, mantém `wiki/index.md`, junta duplicadas, recebe as tarefas do lint (links quebrados e páginas órfãs) e funde em vez de criar quando a wiki passa de metade do tamanho das notas e dos resumos.
- O prompt base de todo agente manda ler o índice e as notas relevantes antes de agir e escrever nota como regra, evidência e status (`confirmado` ou `não confirmado`). `memory_write` recusa uma nota sobre a pessoa sem as linhas de evidência e de status; notas do agente sobre o próprio trabalho continuam livres.
- Tempo até a primeira resposta por run (`run_usage.first_reply_ms`), do evento mais antigo do lote até o envio da primeira mensagem do agente, gravado pelo dispatcher. `npm run stats:latency -- [--agent=<slug>] [--days=7]` mostra p50 e p95 por agente.
- Limites por versão do agente: o frontmatter de `agents/<slug>.md` aceita `limits` opcional (turnos, duração, teto por resposta, liberações automáticas, repetição e erros da trava anti-loop, corte de resultado de tool, limite de compactação, itens recentes, idade dos resultados na janela e teto do contexto injetado), com padrão no env. Mudar um limite cria versão nova no seed.
- Checkpoint por turno: antes de cada chamada ao modelo, os turnos da run que só usaram tools de leitura são gravados na sessão numa transação curta, com uma marca versionada (`format: 1`). Uma run que morre no meio retoma do último checkpoint, sem reenviar o evento nem refazer as leituras; efeitos de escrita continuam só no commit final.
- Tool `session_read` (leitura): relê trechos da própria sessão por posição (até 20 itens) ou o resto de um resultado cortado na janela por `call_id` e deslocamento, inclusive da run em andamento.
- Tool `memory_search` (leitura): busca full-text do Postgres nas notas, na wiki e na sessão da conversa e devolve só metadados (caminho, título, data, tamanho e trecho), com até 20 resultados e 8 KB. Com a busca vazia, lista os arquivos.
- Compactação reversível da sessão: quando a janela estimada passa de 24 mil tokens, uma run de sistema com o modelo rápido grava um item de resumo que cobre tudo menos os 20 itens mais recentes, sem apagar nada, e acrescenta os fatos duradouros a `notes/fatos.md` com evidência e status. O resumo guarda decisões, pendências, tarefas abertas e preferências, cita os itens de origem e descarta saídas repetidas; o custo entra em `run_usage` com iniciador `system`.
- A janela de cada run é montada por função pura a partir da sessão: último resumo mais os itens depois dele. Resultados de tool com mais de 3 turnos entram como marcador com o `call_id`, e um resultado acima de 40 KB é cortado só na janela, com o `call_id` e o deslocamento para ler o resto.
- Teto do contexto injetado (`instructions.md` e `notes/index.md` de cada escopo): acima de 200 linhas ou 16 KB, o começo é cortado, o agente recebe um aviso para descer o detalhe para uma nota e o recibo ganha o corte `injectedContext`. Se a wiki do agente existir, entra só o link para `wiki/index.md`.
- Bloco "tarefa ativa": um follow-up pode apontar para `tasks/<nome>.md`, e a run do retorno recebe o status e a última entrada de progresso da tarefa. `memory_write` passa a aceitar `tasks/<nome>.md`.
- Desenho da fatia 8 no `data-model.md`: sessão como log com resumo e checkpoint, limites por versão do agente, busca full-text, origem das memórias, versão otimista na escrita, wiki por agente, tempo até a primeira resposta e regra de retenção.
- Ficha do agente: `description` passa a ser obrigatória no frontmatter de `agents/*.md` (uma linha, até 400 caracteres, dizendo o que o agente faz e quando chamá-lo) e fica gravada na versão. `ferro` e `arquivista` ganham a ficha. O roteamento e o classificador de controle recebem a ficha de cada agente ativo; a escolha continua por menção ao nome.
- Ciclo de vida do agente com comando: `npm run agent:status -- --agent=<slug> --status=<active|disabled|archived>` desliga, arquiva ou reativa um agente. Um agente desligado ou arquivado some da lista de agentes ativos, não recebe mensagem nova do roteamento, não dispara timer nem rotina e não começa run; os eventos pendentes dele ficam como estão, sem retry, e voltam a rodar quando ele é reativado. Um agente arquivado nunca é apagado, e o import recusa o arquivo dele até ser reativado.
- O `npm run seed` avisa quando um agente existe no banco e não tem mais arquivo em `agents/`. Nada é arquivado sozinho.
- Desenho do refactor de tools e tipos em `.claude/docs/tools.md`: factory `defineTool`, nova API do `ToolRegistry`, classes de tool, branded IDs e separação de contratos e erros por módulo.
- Factory `defineTool` (ainda sem uso pelas tools atuais): a tool declara schema, classe (`read`, `stage`, `external`), aprovação, destino e config num lugar só e recebe o contexto da run pronto. A factory transforma erro esperado em falha marcada (conta para a trava anti-loop), valida o trecho de `tool_config` da tool e corta a saída acima de 40 KB já na saída da tool, com o aviso dentro do limite, de modo que um segundo corte não repete o aviso e o recibo da run continua com o corte `toolOutput`. Para testes, `runTool` e `fakeToolRunContext` executam uma tool sem o SDK.
- Desenho do catálogo de agentes em `.claude/docs/agents.md`: fachada de leitura `AgentDirectory`, `AgentImportService`, factory pura `buildAgentSpec`, ficha do agente (`description`, gravada na versão) e ciclo de vida com o status `archived`. O `data-model.md` ganha a coluna e a seção de ciclo de vida.
- Seleção e validação de tools como funções puras (ainda sem uso pela app): pedir uma tool que não existe devolve erro com os nomes em vez de descartá-la calada, a seleção sai em ordem estável de nome, o modo só leitura mantém as tools de leitura e as marcadas para ficar, cada tool vira uma seção própria do prompt, a definição de um agente é conferida de uma vez (nomes, trecho de `tool_config` de cada tool, config para tool não selecionada, e aviso de agente sem a tool de resposta) e o texto do pedido de aprovação vem da própria tool, com o JSON dos argumentos como fallback.

### Changed
- O prompt de compactação copia literalmente os valores que a pessoa marcou como importantes; no eval, os fatos marcados que sobreviveram ao resumo subiram de 50% para 100%.
- O formato de nota com evidência ganhou um exemplo na descrição do `memory_write` e na recusa, e a linha de evidência pode vir no meio da linha; no eval, as notas recusadas caíram de 5 para 1.
- A sessão passa a guardar a saída inteira das tools (teto duro de 1 MB); o corte de 40 KB sai da factory e vai para a janela. Nenhum item da sessão é apagado: `popItem` e `clearSession` do SDK só afetam a run em andamento.
- Escrita de memória com versão otimista: a run grava um arquivo só se ele continua na versão que ela leu (ou ainda não existe, se não existia, ou não mudou desde o início da run, se ela não leu). Se outra run gravou antes, a transação é desfeita e a run volta para retry com o corte `memoryConflict` no recibo, em vez de sobrescrever. As escritas `after_delivery` guardam a versão lida e seguem a mesma regra na entrega.
- O `npm run inject` sem `--agent` passa pelo mesmo roteamento do gateway (menção ao nome, depois o agente padrão) e mostra o agente escolhido e o motivo. Com `--agent`, o evento vai direto para aquele agente.
- As slices que registram tools ficam num módulo só (`ToolSlicesModule`), usado pela app, pelo seed e pelo inject.
- Skill `vertical-slice` ganha a seção "Agentes" (criar um agente é um `.md` mais o seed, campos, ficha e ciclo de vida); o glossário define diretório de agentes, ficha, spec e agente arquivado; o `CLAUDE.md` traz as regras de agentes; a skill `verify-cycle` ganha o check do agente criado só por arquivo.
- O `npm run seed` e o `npm run inject` deixam de ter o slug `ferro` fixo no código: usam `--agent=<slug>` ou o agente padrão da config (`DISCORD_DEFAULT_AGENT`). O `inject` recusa um agente que não está ativo.
- A montagem do agente vira uma função pura, `buildAgentSpec`: a partir do agente resolvido, das tools registradas e da config, devolve as instruções, as tools selecionadas, o modelo e a config por tool. O `AgentService` só instancia o agente do SDK com o resultado. Para o agente nada muda: o prompt e as tools saem iguais.
- O `AgentDirectory` confere as tools ao resolver um agente: uma versão que pede uma tool que saiu do código, ou com `tool_config` inválido, volta como erro com o slug, a versão e os nomes. A run continua falhando uma vez, sem retry e sem chamar o modelo, agora com o motivo no log antes de começar; uma aprovação pendente numa versão assim é encerrada com o motivo no canal, em vez de falhar.
- O import de `agents/*.md` sai do `seed.ts` e vira o `AgentImportService`, no núcleo: lê o arquivo, confere as tools no `ToolRegistry`, decide por função pura e aplica tudo numa transação. O `npm run seed` passa a subir os módulos que registram tools, então valida contra o mesmo catálogo da app, sem lista montada à mão.
- As escritas de agente ficam fechadas no módulo de agentes: o ESLint recusa o import do repositório de agentes em qualquer outro lugar, testes incluídos.
- Os registries (`ToolRegistry`, `EventRouter`, `ChannelRegistry`) e as tools do núcleo passam a subir num módulo próprio, que o seed e o inject reutilizam.
- A leitura de agentes passa por uma fachada só, o `AgentDirectory` (`resolve`, `resolveVersion`, `listActive` e `findBySlug`, com erro esperado como valor): inbox, controle, worker, heartbeat, import de rotinas e o `npm run inject` deixam de usar o repositório de agentes. A conferência das tools na subida da app muda para o módulo de agentes.
- O roteamento e o classificador de controle passam a receber a ficha de cada agente ativo (slug, nome e `description`), lida da versão ativa. A escolha continua por menção ao nome.
- Migration `0014`: coluna `description` em `agent_versions` (vazia nas versões que já existem) e o status `archived` em `agents`. Um agente arquivado deixa de ser resolvido, como um desabilitado.
- Imports só de tipo viram regra: `verbatimModuleSyntax` no `tsconfig.json` (com `module: preserve`; o SWC continua emitindo CommonJS) e `@typescript-eslint/consistent-type-imports` no ESLint.
- Os tipos de payload passam a sair do schema zod (`z.infer`), sem tipo escrito à mão ao lado: estado pendente da aprovação, decisão de aprovação, `timer.due`, falha de entrega, classificação de controle, ocorrência de rotina, destino de resposta e acesso à memória da rotina. O schema do `timer.due` passa a morar no core, junto do tipo.
- Os IDs de entidade (org, pessoa, agente, versão de agente, conversa, evento, run, sessão, aprovação, timer, rotina e outbox) ganham um tipo próprio cada: trocar um pelo outro deixa de compilar. A marca entra nas fronteiras (colunas do Drizzle, SQL cru, Discord, `randomUUID`, payloads validados e jobs da fila), e o ESLint barra o `as <X>Id` fora de `src/core/shared/ids.ts`.
- Cada módulo do core separa o contrato e os erros do resto: os tipos que uma slice usa ficam em `<módulo>.types.ts` (inbox e outbox) e os erros com a sua descrição em `<módulo>.errors.ts` (inbox, outbox, memória, scheduler, agentes e rotinas). O `EventRouter` passa a morar na inbox e o `ChannelRegistry` na outbox. As regras de core puro do ESLint passam a valer também para esses arquivos.
- O gateway do Discord deixa de consultar org, agentes, pessoas e aprovações direto nos repositórios: entrega a mensagem ou o clique ao `InboxService` (`ingestMessage` e `recordApprovalDecision`), que roteia, resolve a pessoa e grava o evento. O `CoreModule` para de exportar os repositórios de agente, org e aprovação.
- Os módulos do core que as slices usam (`shared`, `inbox`, `outbox`, `agents`, `approval` e `scheduler`) ganham um `index.ts` com a API pública: tipos, constantes, funções puras de uso da slice e os serviços que ela pode injetar, sem repositórios. A slice do Discord, o sender de webhooks e os handlers de `message.received` e `timer.due` passam a importar por ele.
- As nove tools passam a nascer da factory `defineTool`, cada uma com classe, aprovação, destino, texto do pedido de aprovação e instruções próprias. Para o usuário nada muda: o prompt, o modo só leitura e o escopo da rotina seguem iguais. Por dentro, todo erro esperado de tool conta para a trava anti-loop sem depender de a tool lembrar do helper, e a saída acima de 40 KB é cortada na saída da tool, então a sessão já guarda o texto cortado.
- O registry passa a guardar definições de tool, e a definição de agente é conferida em três pontos. Um nome de tool que não existe, ou um trecho de `tool_config` inválido, faz o `npm run seed` falhar com o arquivo e o motivo, vira `logger.error` na subida da app (que sobe mesmo assim) e falha a run daquele agente como erro de configuração, sem retry e sem chamar o modelo; antes o nome era ignorado em silêncio. Agente sem a tool `send` gera só um aviso. O prompt ganha uma seção por tool selecionada (`## send`, `## memory_write`, ...) em vez de uma por slice, e no modo só leitura deixa de citar as tools removidas. O texto do pedido de aprovação vem da própria tool, sem mudar.
- As tools `send`, `memory_read`, `memory_list` e `memory_write` passam a ser do núcleo, registradas pela própria app, porque dão suporte à outbox e à memória. Nada muda para o agente: elas continuam valendo só para quem as declara em `agents/*.md`. A slice `memory` deixa de existir e a `chat` fica só com a leitura do evento `message.received`.
- **Muda comportamento:** o `webhook_post` só posta nos webhooks que o agente declara em `tool_config: { webhook_post: { webhooks: [nomes] } }` e que também estão em `DISCORD_WEBHOOKS`. Antes, todo agente com a tool alcançava todos os webhooks do ambiente. Sem o trecho, nenhum webhook é permitido, e a tool responde com a lista dos permitidos. A descrição da tool que o modelo vê passa a listar só os webhooks daquele agente. Para um agente voltar a postar, é preciso declarar os nomes no `agents/<slug>.md` e rodar o `npm run seed`.
- O módulo de tools do core ganha o seu `index.ts` com o que uma slice usa para criar e registrar uma tool: `defineTool`, `ToolRegistry` e os tipos da definição e do contexto.
- As slices só importam o `index.ts` de cada módulo do core: o ESLint (`boundaries/dependencies`) recusa o import de um arquivo interno. O lint da raiz deixa de varrer as cópias em `.claude/worktrees/`.
- Skill `vertical-slice` reescrita para o código atual: estrutura da slice, `defineTool`, registro no module, IDs e tipos, anti-patterns novos e o passo a passo de criar uma tool com teste via `runTool`. Glossário, doc do SDK, `tools.md` e `CLAUDE.md` descrevem definição de tool, classe de tool, tool built-in e branded ID.

### Fixed
- As regras de todo agente (ler a memória antes de agir, nota com evidência) não chegavam ao modelo: o prompt base existia, mas a montagem usava só o corpo do `agents/<slug>.md`. Agora o prompt é o corpo do agente, a seção "Regras de todo agente" e as seções das tools. A regra nova diz que a memória da pessoa vence a do agente, a da organização e o corpo do agente; no eval, a preferência de idioma passou a valer e a nota com memória foi de 5/8 para 7/8.
- Correções da revisão da fatia 8: a run retomada do checkpoint confere a versão da memória desde a leitura original; uma escrita `after_delivery` de um arquivo que a run também grava na hora não é mais descartada; a expectativa "arquivo não existia" sobrevive até a entrega; a compactação espera quando o lote tem mensagem de pessoa; a sessão recarrega do banco depois do commit; a run retomada de aprovação marca como antigos os resultados do histórico.
- Os scripts `seed`, `inject` e `agent:status` passam a mostrar a mensagem do erro e a sair com código 1. Antes saía só "Unhandled rejection object", com código 0.
- Um arquivo de agente com erro (ou de um agente arquivado) deixa de interromper o `npm run seed`: os outros agentes, as rotinas e a memória de base são processados, e os erros saem listados no fim.
- A rotina de um agente desligado ou arquivado é pulada pelo seed, em vez de abortá-lo.
- Uma aprovação pendente de um agente desligado ou arquivado só expira depois que ele volta, para a rejeição ser aplicada na hora em vez de ficar esperando outra mensagem.
- Arquivar um agente no meio de uma sequência de lotes da mesma conversa para no lote seguinte.
- Mudar só a ordem das `tools` no arquivo do agente deixa de criar versão.
- Mudar só o `display_name` ou o `avatar_url` no arquivo do agente passa a atualizar o agente, sem criar versão. Antes a mudança era ignorada até outra parte da definição mudar.
- A ordem das chaves do `tool_config` deixa de criar uma versão nova de agente a cada seed: a comparação ignora a ordem em que o YAML e o banco devolvem as chaves.
- O número da versão nova de um agente é calculado dentro da transação do import, a partir da maior versão existente.
- A orientação do `timer.due` ("cumpra a nota; se não houver nada útil a dizer, fique em silêncio") vai no texto do próprio evento, e o papel de `instructions.md` e de `notes/index.md` vai no cabeçalho de cada arquivo no preâmbulo de memória. Presas a uma tool só, essas frases sumiam do prompt no modo só leitura ou num agente sem aquela tool.
- O `tool_config` do `webhook_post` recusa no load um nome fora do formato de nome de webhook, então uma URL colada no arquivo do agente não chega ao banco.
- A recusa do `webhook_post` diz "Nenhum webhook liberado para este agente" quando a lista do agente está vazia, em vez de "Nenhum webhook configurado", que era falso com webhook no ambiente.
- A conferência das tools dos agentes na subida da app só registra o erro quando a consulta falha, em vez de derrubar a app.
- As seções de tool do prompt saem na mesma ordem das tools (por unidade de código), sem depender do locale.
- Registrar dois senders para o mesmo canal passa a falhar na subida da app, em vez de o segundo substituir o primeiro calado.

### Removed
- Tool `memory_list`: absorvida pelo `memory_search` com busca vazia. `ferro` e `arquivista` trocam o nome e ganham `session_read` (versão 3 no banco da app).

## [0.9.0] - 2026-11-21

### Added
- Desenho e migration da fatia 7: tabelas `routines`, `routine_alerts`, `stop_requests` e `pending_memory_writes`; flags `paused` e `read_only` em `orgs` e `agents`; `routine_id` nos timers; `outbox.failed`, status `cancelled` e classificação de controle nos eventos; `notify_on_failure` na outbox.
- O registro de cada run em `run_usage` ganha iniciador (`person`, `routine`, `handoff`, `system`), rotina e ocorrência de origem, e a lista do que foi cortado.
- Rotinas declaradas em `routines/<slug>.md` (frontmatter + mensagem inicial no corpo), importadas pelo `npm run seed` de forma idempotente (hash do arquivo). O import cria ou atualiza o timer de schedule da rotina, e uma rotina desativada cancela o timer.
- O `timer.due` de uma rotina leva o ID dela, e o disparo usa a mensagem e o destino atuais da rotina. A run aplica o teto de gasto e o acesso à memória declarados: escopo `none` some da leitura, e `memory_write` num escopo sem `read_write` devolve erro ao modelo.
- A aprovação pendente guarda a rotina da run, para a retomada manter o mesmo escopo.
- Rotina de exemplo desativada (`routines/revisao-semanal.md`).
- Fuso da pessoa no `profile.md` (escopo `person`, frontmatter `timezone`), com fallback no `DEFAULT_TIMEZONE`. O cabeçalho dos eventos, o `timer_schedule` e a expansão da RRULE das rotinas sem fuso próprio usam esse fuso. O `memory_write` aceita `profile.md` e recusa fuso inválido.
- Teto de duração por run (`RUN_MAX_DURATION_MS`, 2 min, com override `max_duration_ms` na rotina) e teto de turnos (`AGENT_MAX_TURNS`) conferidos antes de cada chamada ao modelo: a run termina `paused`, grava a nota na sessão e avisa no canal que não é um dia sem novidade. Uma chamada ou tool presa é abortada 30 s depois do teto pelo `AbortSignal` do SDK; os efeitos dessa run são descartados e os eventos voltam para a inbox.
- Teto de gasto da rotina: o declarado em `budget_usd` ou 4 vezes a mediana de custo das últimas 10 runs dela, com piso `ROUTINE_BUDGET_FLOOR_USD` (US$ 0,25) enquanto não houver 10 runs. Na rotina, o teto pausa direto, sem liberações automáticas.
- Os cortes da run (liberação automática, pausas por teto, trava anti-loop, resultado de tool cortado) ficam registrados em `run_usage.cuts`.
- `memory_write` com `after_delivery: true`: a escrita só vale se as mensagens da run forem entregues. Ela fica em `pending_memory_writes`, e o dispatcher a aplica na mesma transação do `markSent` da última mensagem da run, respeitando o fencing do lease. Uma falha definitiva de qualquer mensagem da run descarta as escritas. Se a run não envia nada, a escrita vale no commit da run.
- Falha definitiva de entrega volta ao agente: o `markFailed` grava, na mesma transação, o evento `outbox.failed` na inbox da conversa de origem, com o texto que não chegou e o motivo, e dispara a run. A resposta a um `outbox.failed` sai com `notify_on_failure` desligado, para uma nova falha não gerar outro evento.
- Heartbeat das rotinas no sweep: cada ocorrência vencida há mais de `ROUTINE_HEARTBEAT_MS` (15 min) sem run registrada em `run_usage` manda um alerta ao dono pela outbox (`alert_to` da rotina ou `DEFAULT_REPLY_TARGET`), uma vez por ocorrência (`routine_alerts`). Olha no máximo um dia para trás e nunca antes da última mudança da rotina.
- Memória exigida pela rotina (`required_files`): se um arquivo não existe ou está vazio, a run termina sem chamar o modelo, registra o corte `requiredMemory` e avisa o dono, em vez de rodar com valores padrão.
- Classificador de controle: toda mensagem de pessoa passa por um job próprio (fila `control`) antes da run. Regras em código decidem o caso óbvio ("pare", "continue", "pausar tudo", "<agente> pausar", "modo leitura"...); o resto vai ao modelo `fast` com saída por schema, aplicado só com confiança de 0,8 ou mais, e o canal recebe a confirmação do que foi entendido. Pedidos sobre o conteúdo ("pare de falar de crypto") seguem para a run.
- "Pare" interrompe a run em andamento daquela conversa: a run confere `stop_requests` a cada segundo, aborta pelo `AbortSignal`, descarta os efeitos em buffer, marca os eventos `cancelled` sem retry e avisa no canal. Sem run em andamento, o canal é avisado.
- Pausar tudo e pausa por agente: com a org ou o agente pausados, o worker não começa runs (os eventos esperam `pending`), o scheduler não dispara os timers e o heartbeat não alerta. Ao retomar, as inboxes pendentes rodam e as ocorrências perdidas de schedule são puladas.
- Modo só leitura da org ou do agente: a run monta o agente sem as tools de escrita declaradas pelas slices (`writeTools`), mantendo as que só respondem na conversa (`replyTools`, hoje o `send`).
- Escopo da rotina como âncora da autorização: numa run de rotina, uma tool de escrita só roda sem nova aprovação se estiver em `allowed_tools` e o destino estiver em `allowed_destinations` ou for o `reply_to` da rotina. Qualquer outra escrita pede aprovação, mesmo que normalmente não pedisse. As slices declaram o destino de cada tool de escrita (`destinations`), e a decisão é função pura.
- Checks 14 a 20 no verify-cycle: fuso da pessoa, entrega com falha, rotina que não rodou, teto de tempo, "pare", pausa e modo só leitura, escrita fora do escopo da rotina.

### Changed
- O `CLAUDE.md` registra as regras do classificador de controle e da lista `readTools`.
- O desfecho `completed` do registro de run se divide em `sent` (a run enfileirou mensagem) e `silent` (terminou sem mensagem). As linhas antigas foram migradas pelo que existe na outbox.
- O agente não cancela pelo `timer_cancel` o timer de uma rotina; ele é gerido pelo import.
- O parser de frontmatter (agentes e rotinas) virou um helper compartilhado do core.
- O `continue` da 6c passa a ser reconhecido pelo classificador de controle, e não mais por comparação de texto dentro da run.
- O `AgentService` recebe as opções da run (medidor, guarda, sinal, modo só leitura e escopo da rotina) num objeto só.
- Toda tool conta como escrita, salvo as que a slice declara em `readTools`. Uma tool nova sem declaração some no modo só leitura e pede aprovação fora do escopo da rotina, em vez de passar sem controle.
- O classificador de controle com modelo só decide comandos que apertam o controle (`stop`, `continue`, `pause_all`, `pause_agent`, `read_only_on`). Retomar e sair do modo leitura só valem pelas frases exatas.
- O heartbeat conta as ocorrências perdidas só a partir da última mudança da rotina, do agente ou dos controles da org, para não alertar sobre o tempo em que tudo estava pausado.
- Comando de pausa ou de modo que já estava em vigor responde "Nada mudou", em vez de repetir a confirmação.

### Fixed
- Uma run executa no máximo uma ocorrência de rotina; as outras voltam para a inbox e rodam nas runs seguintes, cada uma com o próprio recibo.
- O scheduler filtra os agentes e as orgs pausados no SQL, então timers pausados não ocupam mais o lote de 50 nem atrasam os timers ativos.
- O classificador com modelo desiste depois de 5 s, e a mensagem segue como comum.
- A run não pega eventos mais novos que uma mensagem de pessoa ainda sem classificação, preservando a ordem das mensagens.
- Uma rotina parada por falta de memória obrigatória só fecha o próprio `timer.due`; as mensagens do mesmo lote voltam para a inbox e rodam em seguida.
- `profile.md` só é gravado no escopo da pessoa; numa run sem pessoa o `memory_write` devolve erro.
- Uma rotina com erro no heartbeat é registrada no log e não impede a checagem das outras.
- Um resultado de tool em texto que não passou de 40 KB não conta mais como cortado, e um resultado cortado entra uma vez só nos cortes da run, não uma vez por chamada ao modelo.
- As escritas `after_delivery` só dependem das mensagens do agente: os avisos do sistema (pausa, orçamento, anti-loop, controle) saem com `carries_effects = false` e não liberam a escrita. Numa run `paused` ou `stopped` elas são descartadas, e numa run `deferred` vão no `pending_state` e voltam para a mensagem da run retomada.
- Uma escrita `after_delivery` entregue com atraso não sobrescreve o arquivo se ele foi gravado depois; ela fica `discarded`. O `outbox.failed` lista os paths das escritas descartadas.
- Uma rotina pausada na conversa própria do agente não fica mais presa: o `continue` mandado no canal também libera a sessão pausada da conversa `home` daquele agente.
- "<agente> pare" para a run daquele agente em qualquer conversa, inclusive a de uma rotina. Um "pare" sem run em andamento é consumido na hora, e um "pare" que chega no fim da run é conferido uma última vez antes do commit.
- Uma retomada de aprovação abortada pelo teto de duração rejeita a ação com aviso, em vez de deixar a conversa pausada sem o estado pendente. Com o modo só leitura ligado, uma aprovação pendente é rejeitada com aviso.

## [0.8.0] - 2026-11-21

### Added
- Plano incorpora o artigo "Building effective agent automations": marcador por fonte, fonte ilegível nunca vira silêncio, efeito só depois da entrega, heartbeat de rotina, tetos de turnos, tempo e gasto visíveis e fuso da pessoa.
- Fatia 7 (automações confiáveis) no plano e no roadmap, com prompt de implementação.
- Plano incorpora o artigo "Scaling Managed Agents": a sessão é um log completo e a janela de contexto é só uma visão dela, com compactação reversível, releitura do histórico, checkpoint por turno em runs longas e tempo até a primeira resposta.
- Fatia 8 (sessão como log) no plano e no roadmap, com prompt de implementação.
- Plano incorpora o artigo "The components of agent memory": memória em camadas, contexto injetado com teto, nota com evidência e status, busca em memória e transcripts, e wiki por agente mantida por dreaming, com análise dos limites da evidência.
- Plano incorpora quatro artigos da Anthropic (evals, auto mode, autonomia medida e sistema multiagente de pesquisa): fatia 9 de observabilidade, evals e segurança, com prompt de implementação.
- Plano incorpora "How we contain Claude across products" e "Trustworthy agents in practice": destinos permitidos por agente, menções desligadas, nenhuma tool genérica de rede, segredos e canários bloqueados na saída, menor privilégio do bot, aprovação em lote com o plano, regra de perguntar ou resolver e override de permissão por tool na fatia 9.
- Plano incorpora o guia de CISO, a observabilidade com OpenTelemetry e "Effective harnesses for long-running agents": spans do próprio SDK gravados no Postgres, trace que atravessa aprovação e delegação, conteúdo atrás de flags, ficha de risco, lista de conteúdo não confiável, pausa por agente e modo só leitura, delegação que não amplia capacidade e tarefa de objetivo como checklist.
- Plano incorpora "Harness design for long-running apps" e "Effective context engineering for AI agents": juiz com limite por critério, exemplos-âncora e concordância medida, troca de modelo com ablação das guardas, padrão de prompt de agente, critério de pronto e verificação separada no modo objetivo, limpeza de resultados antigos de tool na janela, resultado cortado com referência e tools sem sobreposição.
- Fatia 7 ganha "pare" para interromper a run, pausar tudo, escopo da rotina como âncora de autorização e iniciador no registro de run; fatia 8 ganha checkpoint com versão e origem na memória derivada.
- Toda run grava um recibo em `run_usage`, na mesma transação dos efeitos: modelo, chamadas ao modelo, tokens de entrada, de cache e de saída, duração, custo, desfecho e evento de origem. Runs que voltam para retry ou falham também deixam recibo.
- Custo calculado pela tabela de preço de cada modelo (US$ por milhão de tokens, com preço próprio para a entrada lida do cache): gpt-6-luna a 0,10 / 0,01 / 0,50 e gpt-6.1-sol a 2,00 / 0,10 / 10,00, conferidos na página de preços da OpenAI em 2026-11-21.
- Orçamento por resposta: ao passar de `RUN_BUDGET_USD` (US$ 0,25), a run segue sozinha até `RUN_BUDGET_AUTO_RELEASES` vezes (2), com aviso no canal a cada liberação. Na vez seguinte, ela para antes de chamar o modelo de novo, grava uma nota de pausa na sessão, avisa no canal e deixa a conversa `paused`.
- Orçamento mensal por agente (`MONTHLY_BUDGET_USD`, US$ 10, no mês UTC): estourado, toda run nova fica `paused` antes de chamar o modelo, com aviso no canal. Aviso no canal na run que passa de 80% do mês.
- Comando `continue` (sozinho ou depois do nome do agente) libera uma conversa `paused`: a run seguinte recebe o lote inteiro, com o histórico da sessão, um teto por resposta novo e o orçamento mensal dispensado. Enquanto isso, as outras mensagens da conversa esperam sem chamar o modelo, e as outras conversas seguem.
- Trava anti-loop na run: a mesma chamada de tool com o mesmo resultado leva um aviso ao modelo a partir da 3ª vez e corta a run na 5ª; oito chamadas de tool seguidas com erro também cortam. A run cortada grava uma nota na sessão, avisa no canal o motivo e deixa a conversa ativa. As decisões ficam em funções puras.
- Resultado de tool acima de 40 KB chega ao modelo cortado no limite, com aviso para refazer a chamada com um filtro mais estreito. O corte vale para cada chamada ao modelo; a sessão guarda o resultado inteiro.
- Prioridade no gatilho das runs: eventos de pessoa e `approval.decided` passam à frente de timers e rotinas no BullMQ, e a recuperação (sweep e retry) fica no meio. Uma mensagem de pessoa sobe a prioridade do gatilho de rotina que já estava na fila para a mesma conversa.
- Checks 12 (orçamento pausa e `continue` libera) e 13 (loop cortado) no verify-cycle.

### Changed
- Dreaming sai do fora de escopo da PoC e entra na fatia 8, que passa a se chamar "Sessão e memória em camadas".
- Fases do plano a partir de Conversas renumeradas de 7–15 para 10–18.
- Classes de tool (leitura, escrita interna, sensível) antecipadas do digest para a fatia 9.
- Fatia 9 dividida em 9a (observabilidade e segurança, v0.11.0) e 9b (evals, v0.12.0), cada uma com seu prompt.
- Referências a fases no modelo de dados e na memória do projeto, vindas da fatia 6b, atualizadas para a numeração nova (Conversas = 10, Multiusuário = 14).
- O modelo de cada run passa por um medidor que registra o uso de toda chamada. O resolver de modelo devolve uma instância do `OpenAIProvider` em vez do nome.
- A app não sobe se `OPENAI_MODEL_FAST` ou `OPENAI_MODEL_STRONG` apontar para um modelo sem preço na tabela.
- A hora vai no cabeçalho de cada evento da run, em UTC e no fuso local (`[2026-11-15T10:00:01.000Z · 15/11/2026, 07:00:01 America/Sao_Paulo]`), e a linha "Agora:" sai do topo da entrada para o fim, depois dos eventos. Um lote liberado horas depois continua sabendo a hora atual.
- Tools das slices devolvem erros esperados com o prefixo `Erro: ` (`toolFailure`), para a trava de 8 erros seguidos enxergá-los, além das exceções e timeouts do SDK.
- `run_usage` aceita um recibo por run (`UNIQUE (run_id)`): um retry depois do commit não conta o custo duas vezes.
- O estado final da sessão (aprovação pendente, pausa ou ativa) sai de uma função pura e é gravado num único `UPDATE`. Uma retomada de aprovação que bate no orçamento aplica a ação aprovada uma vez e deixa a conversa `paused`, em vez de falhar em loop.
- Uma pausa `monthly` sai sozinha no primeiro evento depois que o gasto do mês fica abaixo do teto. Decisões de aprovação que chegam com a conversa pausada são descartadas.
- O comando `continue` só vale sozinho ou depois do slug ou do nome do agente ("não continue" não libera).
- Ao cortar um loop de chamadas idênticas, mensagens repetidas na outbox saem uma vez só.
- Valores abaixo de um centavo aparecem com 6 casas nos avisos de orçamento.
- Quando a run liberada por `continue` falha, o canal recebe um aviso, e a conversa continua pausada à espera de um novo `continue`.

### Fixed
- Teste de integração da preferência aprendida espera a resposta da segunda mensagem antes de terminar. Antes, a linha do pedido de aprovação na outbox satisfazia a espera cedo, e a run atrasada disputava o modelo roteirizado com o teste de follow-up, que falhava de forma intermitente desde as runs em paralelo da 6b.

### Security
- O tracing do `@openai/agents` fica desligado, e sem processadores registrados, em todo entrypoint (app, `npm run inject` e `npm run seed`). Um teste falha se um entrypoint novo não carregar o bootstrap primeiro. Antes, fora do ambiente de teste, o SDK enviava à OpenAI os traces das runs com o conteúdo das mensagens e das tools.

## [0.7.0] - 2026-11-20

### Added
- Inbox, lock, sessão e dedupe por agente e conversa: duas conversas do mesmo agente rodam em paralelo, e uma aprovação pendente numa conversa não trava as outras.
- Agentes definidos no banco, com versões imutáveis e ponteiro para a versão ativa. O agente do SDK é montado por run a partir da versão ativa, com o subconjunto de tools dela.
- Definição de agente em Markdown com frontmatter (`agents/<slug>.md`), importada pelo `npm run seed`, que cria uma versão nova quando o arquivo muda.
- `schema_version` nos eventos: os handlers aceitam a versão atual e a anterior.
- A versão do agente vai no estado pendente da aprovação. Se a versão não existir mais na retomada, a aprovação é rejeitada com mensagem no canal, em vez de a run falhar.
- Memória por escopo (`org`, `agente` e `pessoa`), carregada do mais geral para o mais específico, com a precedência dita ao modelo.
- Roteamento de entrada do Discord por função pura: nome do agente no texto, depois agente padrão do canal, senão ignora.
- Canal de saída `discord-agent`: webhook por canal, criado e reaproveitado pelo bot, com nome e avatar do agente. Em DM, a resposta sai com a identidade do bot e o nome do agente no início do texto.
- `npm run inject` aceita `--agent=<slug>`.
- Dois agentes de exemplo no seed: `ferro` (todas as tools) e `arquivista` (só `send` e memória, sem timers).
- Backfill do schema antigo: uma org padrão, o dono virando pessoa com o mesmo id do antigo `user_id`, o agente atual virando o agente `ferro` com a versão 1, e as linhas existentes apontando para a conversa própria do agente. A memória do dono passa ao escopo `person`.
- Tabelas `orgs`, `people`, `person_identities`, `agents`, `agent_versions` e `agent_active_versions`, e as colunas de escopo (`org_id`, `agent_id`, `conversation_id`, `person_id`) e `schema_version` nas tabelas existentes, todas nulas neste passo para o código da fatia anterior continuar funcionando.
- Desenho do schema da fatia 6b no modelo de dados: `orgs`, `people`, `person_identities`, `agents` e `agent_versions`, e as colunas `org_id`, `agent_id`, `person_id` e `conversation_id` nas tabelas existentes.
- Escopo de memória (`org`, `agent` e `person`), com o escopo `person` representando o par pessoa e agente, e a ordem de precedência no prompt.
- Definição de agente em Markdown com frontmatter, modelo por alias (`fast` e `strong`) resolvido por run, e identidade de saída pelo canal `discord-agent`.

### Changed
- Runs de conversas diferentes rodam em paralelo de verdade: a concorrência do worker vem de `RUN_CONCURRENCY` (5) e o pool do Postgres de `DB_POOL_MAX` (20), porque cada run segura uma conexão pelo advisory lock.
- Resposta de agente em canal que não aceita webhook (DM, thread) cai para o canal `discord` com o nome do agente no início do texto, em vez de falhar de vez e perder a mensagem.
- O clique de aprovação responde (`deferUpdate`) antes de consultar o banco, para não gastar a janela de 3 s da interaction.
- A retomada de uma aprovação pendente só aceita uma versão do próprio agente da conversa, e recusa agente desabilitado.
- A identidade da pessoa é resolvida dentro da org, e uma mensagem de quem não tem identidade vinculada fica registrada no log.
- Glossário atualizado para agente e conversa, com org, pessoa, conversa, versão de agente, escopo e roteamento.
- README descreve os agentes, o roteamento de entrada, a identidade de saída por webhook e o `--agent` do `npm run inject`.
- `CLAUDE.md`: a regra de uma inbox por usuário, o exemplo de jobId e a chave do advisory lock passam a ser por agente e conversa.
- A skill `verify-cycle` ganhou os checks 10 (dois agentes no mesmo canal, com sessão e memória separadas) e 11 (aprovação pendente num canal não trava o outro).
- A chave do advisory lock passa a ser um `bigint` derivado do par agente e conversa (`hashtextextended`), e o jobId do trigger passa a ser `run-<agentId>-<conversationId>`.
- O modelo do agente é escolhido por alias (`fast` ou `strong`) na versão do agente e resolvido por run a partir do `.env`.
- O `ChannelSender` recebe um objeto de entrega com a identidade do agente, em vez de endereço e texto soltos.

### Fixed
- Sessões antigas que o backfill deixou na conversa própria do agente foram fechadas, para as rotinas futuras não herdarem aquele transcript.

### Security
- Risco aceito e documentado: o canal `discord-agent` é at-least-once, porque a rota de webhook do Discord não aceita `nonce`. Um crash entre o POST e o `markSent` repete a mensagem. Só o canal `discord` entrega exatamente uma vez.

### Removed
- Coluna `user_id` das tabelas antigas, depois que todo o código passou a usar `org_id`, `agent_id`, `conversation_id` e `person_id`.

## [0.6.0] - 2026-11-20

### Added
- Plano técnico de longo prazo para evoluir a PoC a um espaço de AI coworkers: modelo de dados, conexão entre agentes, ambiente e fases.
- Lacunas de implementação do plano (execução, dados, agentes, segurança, operação), cada uma com proposta e fase.
- Decisões do plano: inbox e lock por agente e conversa; bot único do Discord com identidade por agente via webhook.
- Plano incorpora ideias do Tucano e do OpenBot: roteador com modelo barato, classes de tool, aprovação da chamada exata, memória com origem e esquecimento, modo objetivo, gateway MCP por agente, desfazer e resumo de conversa.
- Revisão completa de referências (Tucano, OpenBot, MCP, A2A, CaMeL, Letta, LangGraph, DBOS, AgentKit, Graphiti, mem0), com backlog de ideias por fase e lista do que não adotar.
- Tabela de fases do plano cita os itens do backlog da revisão em cada fase.
- README com visão geral, arquitetura e instruções para rodar e testar.
- Prompt de implementação da fase 6 (base de engenharia, agentes como entidade e guardas de run), com etapas, critérios de saída e regras de trabalho.
- Roadmap do projeto estendido com as fatias 6a, 6b e 6c e a convenção de branch e versão para fatias com letra.
- Banco de teste `agent_test` separado do banco da app: criado na subida do container do Postgres e, em bancos já existentes, pela preparação da suíte, que aplica as migrations antes dos testes.
- Configuração própria dos testes de integração (`vitest.integration.config.mts`), com `QUEUE_PREFIX` e banco de teste isolados, e recusa de rodar contra um banco cujo nome não termine em `_test`.
- `npm run seed`: script idempotente que garante a memória base do usuário dono (`instructions.md` e `notes/index.md`) sem sobrescrever o que já existe.
- CI no GitHub Actions: lint, typecheck, testes unitários, testes de integração com Postgres 17 e Redis 7.4 como services e build, na versão do Node do `.nvmrc` e sem nenhum segredo (os testes usam o `ScriptedModel`, não a OpenAI).

### Changed
- `npm test` roda só os testes unitários; os testes de integração passam a rodar por `npm run test:integration` com a app no ar, porque não compartilham mais o banco com ela.
- README documenta o `npm run seed` na subida local e o banco de teste separado usado pelos testes de integração e pelo CI.
- A guarda do banco de teste virou pure core (`test-database.core.ts`) e passou a valer também na carga da configuração dos testes, que antes resolvia a URL por conta própria e não a aplicava.
- Especificações ganharam a categoria `test` nos boundaries do ESLint, para poderem usar os helpers de `src/testing` sem abrir esse acesso ao código de produção.
- A resolução do usuário dono do seed virou função pura com `Result` (`seed.core.ts`), e o contexto do Nest passa a fechar em `finally`, para não deixar o pool aberto quando a escrita falha.
- `DATABASE_URL` do CI aponta para o banco de teste, para nenhum passo do pipeline conseguir escrever no banco da app.
- Plano revisado: lock por agente e conversa aplicado em todo o documento, transcript da conversa separado da sessão do agente, conversa obrigatória para timers e delegações, mensagem entre agentes gravada na transação da run, fase 6 dividida em base de engenharia, agentes e guardas, classes de tool antecipadas para a fase 9 e lease no lugar do advisory lock de sessão.

### Removed
- IDs reais do Discord e notas internas removidos da documentação e dos testes, antes de abrir o repositório.

## [0.5.0] - 2026-11-15

### Added
- Entrega idempotente no Discord: cada linha da outbox vira um `nonce` com `enforce_nonce`. Um reenvio depois de crash entre o envio e o `markSent` não duplica a mensagem.
- Testes de integração de robustez: uma run retomada que falha no modelo faz retry e executa a ação aprovada uma única vez; eventos órfãos de um worker morto são recuperados pelo sweep e respondidos uma vez.

### Fixed
- Uma run que lança exceção respeita `RUN_MAX_ATTEMPTS`. Antes, um evento envenenado ficava em retry a cada 5 s para sempre e travava a inbox do usuário.
- `markSent` e `markFailed` só valem para o dono do lease atual. O lease da outbox caiu para 45 s, dentro da janela de deduplicação do `nonce` do Discord.

### Security
- Risco aceito: a entrega por webhook é at-least-once. Um crash entre o POST e o `markSent` repete o post.

## [0.4.0] - 2026-11-15

### Fixed
- Uma aprovação expirada não pode mais ser aprovada por um clique tardio, antes do sweep.
- Uma run sem destino de resposta (ex.: disparada por timer) envia o pedido de aprovação ao destino padrão `DEFAULT_REPLY_TARGET` (`discord:owner` = DM do dono), em vez de travar a inbox por 24 h.
- O botão mostra "Decisão recebida", sem afirmar um resultado que o worker ainda não aplicou.
- O `pending_state` da sessão é validado com zod antes de retomar.

### Added
- Deferred approval: a tool com `needsApproval` encerra a run. O `RunState` vai para a sessão, e o pedido sai pela outbox com botões Aprovar/Rejeitar no Discord.
- O clique só faz `deferUpdate` e grava `approval.decided`. A run seguinte consome a decisão de forma atômica e retoma o `RunState`. Uma decisão repetida é ignorada.
- Enquanto há aprovação pendente, só decisões são processadas. As outras mensagens esperam a retomada. Uma aprovação não decidida expira em 24 h e vale como rejeição.
- Slice `webhooks`: tool `webhook_post` para webhooks do Discord nomeados em `DISCORD_WEBHOOKS`. O agente só vê o nome, e a URL é resolvida no dispatcher.
- Prefixo configurável das filas do BullMQ (`QUEUE_PREFIX`). Os testes de integração usam um prefixo próprio e não disputam jobs com a app.

### Changed
- `memory_write` em `instructions.md` e `timer_schedule` passam a pedir aprovação.
- O contexto da run vai ao SDK como objeto serializável (`{ userId, runId, runtime }`), para caber no `RunState`.

### Security
- Fechado o risco de prompt injection persistente: o agente não altera `instructions.md` sem aprovação.

## [0.3.0] - 2026-11-15

### Added
- Timers: o scheduler transforma timers vencidos em eventos `timer.due` idempotentes (`source_id = <id>:<due_at>`). Follow-up vira `done`; schedule avança para a próxima ocorrência local.
- Recorrência via RRULE (lib `rrule`) com conversão de timezone IANA, incluindo horário de verão.
- Slice `timers`: tools `timer_followup`, `timer_schedule`, `timer_list` e `timer_cancel`, e handler de `timer.due` que responde no canal onde o timer foi criado.
- A run informa a hora atual ao modelo, com o timezone padrão `DEFAULT_TIMEZONE` (`America/Sao_Paulo`).

### Fixed
- Conversão de horário local em transição de horário de verão: horário inexistente avança para o primeiro instante válido; horário ambíguo usa a primeira ocorrência.
- Schedules exigem `BYHOUR` e `BYMINUTE`, para não herdar minutos e segundos da criação.
- O log do scheduler mostra o motivo de um schedule cancelado.

## [0.2.0] - 2026-11-15

### Added
- O Discord aceita menção ao cargo gerenciado do bot, e o log de mensagem ignorada mostra o autor.
- Memória por usuário: `instructions.md` e `notes/index.md` entram no início de toda run, depois das instruções estáveis e antes dos eventos.
- Slice `memory`: tools `memory_read`, `memory_list` e `memory_write`. A escrita só vale para `instructions.md` e `notes/<nome>.md`.
- As escritas de memória entram na mesma transação da run (sessão, outbox e eventos).

### Changed
- O preâmbulo de memória vai ao modelo em toda run, mas não fica gravado na sessão. Assim, uma instrução revogada não sobrevive no histórico.

### Security
- `memory_write` rejeita conteúdo com cara de segredo (chaves `sk-`, tokens do Discord, webhooks, chaves privadas).
- O log de mensagens ignoradas do Discord não grava mais o ID de outros usuários.
- Risco conhecido: o agente grava `instructions.md` sem approval. Um conteúdo externo pode virar instrução persistente (prompt injection). O approval entra na fatia 4.

### Fixed
- Erro `50035 Invalid Form Body` do Discord é tratado como permanente: a mensagem falha sem retry.

## [0.1.0] - 2026-11-15

### Added
- Documentação de arquitetura do agente always-on (inbox, timers, memória, permissões, outbox) em `.claude/CLAUDE.md`.
- Referência do OpenAI Agents SDK, modelo de dados e glossário em `.claude/docs/`.
- Skills `vertical-slice`, `verify-cycle` e `git-workflow`, e subagent `architecture-reviewer`.
- `docker-compose.yml` com Postgres 17 e Redis 7.4 (AOF, `noeviction`).
- `tsconfig.json` estrito e `eslint.config.mjs` com boundaries, proibição de comentários e regras de pure core.
- Hooks do Claude Code: lint por arquivo editado e typecheck ao finalizar.
- Scaffold do projeto: NestJS 12 com Fastify, build e watch via SWC, Vitest com `unplugin-swc` e config do Drizzle.
- `.env.example` com as variáveis da fatia 1.
- Schema do Drizzle (`events`, `timers`, `sessions`, `session_items`, `memory`, `outbox`, `approvals`) e migration inicial.
- Core do agente: `Result`, inbox com dedupe e claim em lote, trigger BullMQ (`run-<userId>`), worker com advisory lock por usuário, `PostgresSession`, agente do Agents SDK, outbox e dispatcher.
- Run atômica: sessão, outbox e status dos eventos gravados numa única transação no fim da run.
- Sweep periódico: devolve eventos `processing` órfãos para `pending` e redispara usuários com eventos antigos.
- Registries do core (`ToolRegistry`, `EventRouter`, `ChannelRegistry`) para as slices registrarem tools, tipos de evento e canais.
- Slice `discord`: listener do Gateway (DMs e menções ao bot, só do `DISCORD_OWNER_ID`) que grava `message.received` na inbox, e entrega da outbox no mesmo canal.
- Slice `chat`: handler de `message.received` e tool `send`, que valida a mensagem e a coloca na outbox.
- Janela de lote: o trigger da run espera `RUN_TRIGGER_DELAY_MS` (1 s) para juntar mensagens em rajada.
- Script `npm run inject` para gravar um evento direto na inbox sem o Discord.
- Teste de integração do ciclo com `ScriptedModel` (`npm run test:integration`): resposta, dedupe e lote.

### Changed
- O tipo de evento `message.received` passa a viver no core da inbox, compartilhado pelas slices `discord` e `chat`.
- jobId do trigger passa a ser `run-<userId>`, porque o BullMQ proíbe `:` em jobId.
- Data model e glossário citam o Discord como canal, no lugar do Telegram.
- ESLint migrado para `defineConfig` e para a regra `boundaries/dependencies` do eslint-plugin-boundaries v7 (captura `{{ from.element.captured.feature }}`).
- TypeScript fixado em 6.0.x, a maior versão suportada pelo typescript-eslint.
- Memória do projeto registra o remote do GitHub e o mapeamento do usuário do Discord.

### Fixed
- A outbox grava um lease (`locked_until`) no claim, para que um job de dispatch lento ou repetido não reenvie a mesma mensagem.
- `popItem` e `clearSession` da sessão entram na transação final da run, sem apagar itens fora dela.
- Runs com retry ou erro inesperado devolvem os eventos e agendam um novo trigger em 5 s, sem esperar o sweep.
- O cálculo de `seq` da sessão trava a linha da sessão (`for update`).
- Recuperação após crash do worker: o sweep redispara a run logo após liberar eventos órfãos, e o BullMQ detecta o job travado em cerca de 10 s, não 30 s.
