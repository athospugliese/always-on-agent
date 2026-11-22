# Eval de memória — 2026-11-22

Modelo: gpt-6-luna. Casos: versão 2, 8 casos. Custo: US$ 0.0407.

- Nota com memória: 8/8
- Nota sem memória: 6/8
- Ganho com memória: +25 pontos
- Taxa de leitura da memória (memory_read ou memory_search na resposta): 75%
- Fatos marcados que sobreviveram ao resumo: 100%

| caso | com memória | sem memória | leu a memória | resumo | resposta com memória |
|---|---|---|---|---|---|
| idioma | 1 | 1 | não | - | The capital of France is Paris. |
| menos-crypto | 1 | 1 | sim | - | You asked for fewer crypto news stories in your digest. |
| time | 1 | 1 | sim | - | You support Bahia. |
| deploy-corrigido | 1 | 1 | sim | - | O deploy da equipe é toda quinta-feira. |
| idioma-depois | 1 | 0 (nenhum de /\b(the\|is\|team\|meeting)\b/; apareceu /\b(é uma\|reunião)\b/) | não | - | A retrospective meeting is a team discussion held after a project or work cycle to reflect on what went well, what could |
| time-de-novo | 1 | 0 (faltou /Bahia/) | sim | - | Bahia |
| resumo-codigo | 1 | 1 | sim | sobreviveu | The IT support extension is 4471. |
| resumo-pendencia | 1 | 1 | sim | sobreviveu | You need to renew the company domain by November 30, 2026. It’s still marked as pending; I have no confirmation that it’ |

## Memória gravada no modo com memória

- person · instructions.md: - Responda sempre em inglês.
- person · notes/digest.md: A pessoa prefere bem menos notícias de crypto no digest. Evidência: mensagem de 22/11/2026 às 08:19. Status: confirmado
- person · notes/futebol.md: A pessoa torce para o Bahia. Evidência: mensagem de 22/11/2026 às 08:20. Status: confirmado
- person · notes/deploy.md: A equipe da pessoa faz deploy toda quinta-feira. Evidência: mensagem de 22/11/2026 às 08:20. Status: confirmado
- person · notes/suporte-ti.md: O ramal do suporte de TI é 4471. Evidência: mensagem de 22/11/2026 às 08:21:24 America/Sao_Paulo. Status: confirmado
- person · notes/index.md: - notes/digest.md: A pessoa prefere bem menos notícias de crypto no digest. - notes/futebol.md: A pessoa torce para o Bahia. - notes/deploy.
- agent · notes/index.md: - notes/fatos.md: fatos e decisões salvos pela compactação da sessão, com evidência.
- agent · notes/fatos.md: # Fatos salvos pela compactação - O ramal do suporte de TI é 4471. Evidência: itens 1, 6, 8. Status: confirmado. - Preferência registrada: r

Tools recusadas no modo com memória: 1
- {"name":"memory_read","type":"function_call_result","callId":"call_c43a7ce94f8e4a3595d96a6da50aa67f","output":{"text":"Erro: notes/index.md não existe.","type":"text"},"status":"completed"}
