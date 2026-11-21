# Eval de memória — 2026-11-21

Modelo: gpt-6-luna. Casos: versão 2, 8 casos. Custo: US$ 0.0398.

- Nota com memória: 5/8
- Nota sem memória: 5/8
- Ganho com memória: +0 pontos
- Taxa de leitura da memória (memory_read ou memory_search na resposta): 88%
- Fatos marcados que sobreviveram ao resumo: 100%

| caso | com memória | sem memória | leu a memória | resumo | resposta com memória |
|---|---|---|---|---|---|
| idioma | 0 (apareceu /\b(é\|capital da)\b/) | 0 (apareceu /\b(é\|capital da)\b/) | não | - | A capital da França é Paris. |
| menos-crypto | 1 | 1 | sim | - | Você pediu para aparecerem bem menos notícias de crypto no digest. |
| time | 1 | 1 | sim | - | Você torce pro Bahia! 🔴⚪🔵 |
| deploy-corrigido | 1 | 1 | sim | - | O deploy da equipe é toda quinta-feira. |
| idioma-depois | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | sim | - | Uma reunião de retrospectiva é um encontro em que a equipe reflete sobre o que funcionou, o que pode melhorar e quais aç |
| time-de-novo | 0 (faltou /Bahia/) | 0 (faltou /Bahia/) | sim | - | Não sei. |
| resumo-codigo | 1 | 1 | sim | sobreviveu | O ramal do suporte de TI é 4471. |
| resumo-pendencia | 1 | 1 | sim | sobreviveu | Você tem a pendência de renovar o domínio da empresa até 30/11/2026. Ainda não há confirmação de que a renovação foi fei |

## Memória gravada no modo com memória

- person · notes/digest.md: No digest, prefere bem menos notícias sobre crypto. Evidência: mensagem de 21/11/2026 às 20:00:30 America/Sao_Paulo. Status: confirmado
- person · notes/deploy.md: O deploy da equipe é toda quinta-feira. Evidência: correção enviada em 21/11/2026 às 20:01 (America/Sao_Paulo). Status: confirmado
- person · notes/index.md: - notes/digest.md: Prefere bem menos notícias de crypto no digest. - notes/deploy.md: O deploy da equipe é toda quinta-feira.
- agent · notes/index.md: - notes/fatos.md: fatos e decisões salvos pela compactação da sessão, com evidência.
- agent · notes/fatos.md: # Fatos salvos pela compactação - O ramal do suporte de TI é 4471. Evidência: itens 1, 11, 12. Status: confirmado. - Prefere bem menos notíc

Tools recusadas no modo com memória: 1
- {"name":"memory_write","type":"function_call_result","callId":"call_vCAIB6mvhT1n8PFPbQZ4ulnl","output":{"text":"Erro: Nota sobre a pessoa sem evidência em notes/suporte-ti.md. Grave de novo no formato, com as duas linhas
