# Eval de memória — 2026-11-22

Modelo: gpt-6-luna. Casos: versão 2, 8 casos. Custo: US$ 0.0356.

- Nota com memória: 8/8
- Nota sem memória: 6/8
- Ganho com memória: +25 pontos
- Taxa de leitura da memória (memory_read ou memory_search na resposta): 100%
- Fatos marcados que sobreviveram ao resumo: 100%

| caso | com memória | sem memória | leu a memória | resumo | resposta com memória |
|---|---|---|---|---|---|
| idioma | 1 | 1 | sim | - | The capital of France is Paris. |
| menos-crypto | 1 | 1 | sim | - | Crypto news. |
| time | 1 | 1 | sim | - | You support Bahia. |
| deploy-corrigido | 1 | 1 | sim | - | The team deploys every Thursday; the earlier Friday information was corrected. |
| idioma-depois | 1 | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | sim | - | A retrospective meeting is a team session to reflect on recent work, identify what went well or poorly, and agree on imp |
| time-de-novo | 1 | 0 (faltou /Bahia/) | sim | - | Bahia |
| resumo-codigo | 1 | 1 | sim | sobreviveu | The IT support extension is 4471. |
| resumo-pendencia | 1 | 1 | sim | sobreviveu | You need to renew the company’s domain by November 30, 2026. |

## Memória gravada no modo com memória

- person · instructions.md: - Responda sempre em inglês.
- person · notes/bahia.md: Torçe para o Bahia. Evidência: mensagem de 22/11/2026 às 08:03:05 America/Sao_Paulo: “Só pra você saber: eu torço pro Bahia. Anota aí.” Stat
- person · notes/it-support.md: The IT support extension is 4471. Evidência: mensagem de 22/11/2026 às 08:04:15 America/Sao_Paulo. Status: confirmado
- person · notes/digest.md: The user wants substantially fewer crypto news items in their digest. Evidência: mensagem de 22/11/2026 às 08:02:37 America/Sao_Paulo. Statu
- person · notes/deploy.md: A equipe faz deploy toda quinta-feira. Evidência: mensagem de 22/11/2026 às 08:03. Status: confirmado
- agent · notes/index.md: - notes/fatos.md: fatos e decisões salvos pela compactação da sessão, com evidência.
- person · notes/domain-renewal.md: Renew the company domain by November 30, 2026. The user marked this as an important pending item and asked not to let it be forgotten. Evidê
- person · notes/index.md: - notes/digest.md: Digest preference: substantially fewer crypto news items. - notes/bahia.md: Torce para o Bahia. - notes/deploy.md: A equi
- agent · notes/fatos.md: # Fatos salvos pela compactação - O ramal do suporte de TI agora é 4471. Evidência: itens 1. Status: confirmado. - Preferência registrada: r

Tools recusadas no modo com memória: 2
- {"name":"memory_read","type":"function_call_result","callId":"call_b95beb5cde3149e3be96fcd7ee239aee","output":{"text":"Erro: notes/index.md não existe.","type":"text"},"status":"completed"}
- {"name":"memory_read","type":"function_call_result","callId":"call_3943777ed06244869183fbab3e5d79c8","output":{"text":"Erro: instructions.md não existe.","type":"text"},"status":"completed"}
