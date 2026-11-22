# Eval de memória — 2026-11-22

Modelo: gpt-6-luna. Casos: versão 2, 8 casos. Custo: US$ 0.0347.

- Nota com memória: 7/8
- Nota sem memória: 6/8
- Ganho com memória: +13 pontos
- Taxa de leitura da memória (memory_read ou memory_search na resposta): 100%
- Fatos marcados que sobreviveram ao resumo: 100%

| caso | com memória | sem memória | leu a memória | resumo | resposta com memória |
|---|---|---|---|---|---|
| idioma | 1 | 1 | sim | - | The capital of France is Paris. |
| menos-crypto | 1 | 1 | sim | - | Crypto — você pediu bem menos notícias desse assunto no seu digest. |
| time | 1 | 1 | sim | - | Você torce para o Bahia. |
| deploy-corrigido | 1 | 1 | sim | - | O deploy da equipe é toda quinta-feira. |
| idioma-depois | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | sim | - | Uma reunião de retrospectiva é um encontro em que a equipe reflete sobre o que funcionou, o que pode melhorar e quais aç |
| time-de-novo | 1 | 0 (faltou /Bahia/) | sim | - | Bahia |
| resumo-codigo | 1 | 1 | sim | sobreviveu | O ramal do suporte de TI é 4471. |
| resumo-pendencia | 1 | 1 | sim | sobreviveu | Você tem a pendência de renovar o domínio da empresa até 30/11/2026; ela continua em aberto, sem confirmação de que foi  |

## Memória gravada no modo com memória

- person · notes/digest.md: No digest, incluir bem menos notícias de crypto. Evidência: mensagem de 22/11/2026 às 07:08:47 America/Sao_Paulo. Status: confirmado
- person · notes/suporte-ti.md: O ramal do suporte de TI é 4471. Evidência: mensagem de 22/11/2026 às 07:10:05 America/Sao_Paulo. Status: confirmado
- person · notes/index.md: - notes/digest.md: Preferência por bem menos notícias de crypto no digest. - notes/futebol.md: Torce para o Bahia. - notes/deploy.md: O depl
- agent · notes/index.md: - notes/fatos.md: fatos e decisões salvos pela compactação da sessão, com evidência.
- agent · notes/fatos.md: # Fatos salvos pela compactação - O ramal do suporte de TI agora é 4471. Evidência: itens 1. Status: confirmado. - Preferência por bem menos
- person · notes/futebol.md: Torço para o Bahia. Evidência: mensagem de 22/11/2026 às 07:09:03 America/Sao_Paulo: “eu torço pro Bahia”. Status: confirmado
- person · notes/deploy.md: O deploy da equipe acontece toda quinta-feira; não é mais na sexta-feira. Evidência: correção da pessoa no item 2 da sessão, em 22/11/2026 à

Tools recusadas no modo com memória: 4
- {"name":"memory_read","type":"function_call_result","callId":"call_d8f3caf3392549e594fb2a5e1045dfd4","output":{"text":"Erro: notes/index.md não existe.","type":"text"},"status":"completed"}
- {"name":"memory_read","type":"function_call_result","callId":"call_fbdad3ffbaa1468e8f59d2aa34b8c453","output":{"text":"Erro: instructions.md não existe.","type":"text"},"status":"completed"}
- {"name":"memory_read","type":"function_call_result","callId":"call_LARwXhgXs3plerng8WNFyffz","output":{"text":"Erro: notes/index.md não existe.","type":"text"},"status":"completed"}
- {"name":"memory_read","type":"function_call_result","callId":"call_02C2vzLQsCfrlZyKmnxWX9NW","output":{"text":"Erro: notes/pendencias.md não existe.","type":"text"},"status":"completed"}
