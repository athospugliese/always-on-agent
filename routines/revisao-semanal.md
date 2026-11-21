---
slug: revisao-semanal
agent: ferro
schedule: FREQ=WEEKLY;BYDAY=FR;BYHOUR=17;BYMINUTE=0;BYSECOND=0
reply_to: default
memory:
  org: read_only
  agent: read_write
  person: read_only
required_files:
  - person:instructions.md
allowed_tools:
  - send
allowed_destinations:
  - default
status: disabled
---

Faça a revisão da semana: leia as notas da memória, liste o que ficou pendente e mande um resumo curto em até 5 itens. Se não houver nada pendente, não mande mensagem.
