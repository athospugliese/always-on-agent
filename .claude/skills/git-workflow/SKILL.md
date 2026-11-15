---
name: git-workflow
description: Commit, branch, PR, review e merge neste projeto usando git + gh. Usar quando pedirem "commit", "abrir PR", "mergear", "responder review", "criar branch".
---

# Git workflow

Inspirado em fvadicamo/dev-agent-skills (github-workflow, MIT) e adaptado ao projeto.
Requer `git` e `gh` autenticado (`gh auth status`).

## Regras gerais

- Nunca commitar direto na `main`. Criar branch antes: `<tipo>/<slug>`, por exemplo `feat/inbox-worker` ou `fix/timer-dedupe`.
- Nunca usar `--force` em branch compartilhada. Em branch própria, só `--force-with-lease`.
- Nunca commitar `.env`, credenciais ou dumps. Conferir `git diff --cached` antes.
- Commits: política do projeto é commitar toda etapa verificada (o usuário autorizou de forma permanente). Push, PR e merge só quando o usuário pedir. Merge e delete de branch exigem confirmação explícita.
- **Sem coautoria do Claude:** nunca adicionar `Co-Authored-By`, "Generated with Claude Code" ou qualquer linha de atribuição em commits e PRs.

## Commit (Conventional Commits)

1. `git status` + `git diff` + `git log --oneline -10` (seguir o estilo existente).
2. Stage seletivo (`git add <paths>`), nunca `git add -A` sem revisar.
3. Formato: `<tipo>(<escopo>): <assunto>`.
   - Tipos: `feat` `fix` `refactor` `perf` `test` `docs` `build` `ci` `chore` `security`.
   - Escopo: a slice ou o módulo do core (`inbox`, `worker`, `followup`...).
   - Assunto no imperativo, com 50 caracteres ou menos, sem ponto final.
   - Corpo explica o **porquê**. Nada de mensagens vagas ("ajustes", "wip").
4. Mensagem multilinha via HEREDOC:
   ```bash
   git commit -F - <<'EOF'
   feat(inbox): dedupe events by source_id

   Webhook retries were creating duplicate runs.
   EOF
   ```
5. Antes de commitar: `npx tsc --noEmit` e os testes afetados. Falhou? Não commitar; reportar.
6. Atualizar o `CHANGELOG.md` (`## [Unreleased]`) e incluí-lo **no mesmo commit**. Commit sem entrada no changelog só para `chore` puramente mecânico de setup.

## Abrir PR

1. Confirmar a branch base com o usuário (default `main`).
2. `git fetch` e `git rebase origin/<base>` (ou merge, se o usuário preferir); resolver conflitos.
3. Testes e lint passando. Se a mudança tocou o `src/core`, rodar a skill `verify-cycle`.
4. `git push -u origin HEAD`.
5. Corpo do PR: **Resumo** (o quê e por quê), **Mudanças** (bullets por slice), **Como testar**, **Riscos**, **Refs**.
6. Labels: só as existentes (`gh label list`).
7. Criar o PR:
   ```bash
   gh pr create --base main --title "<conventional title>" --body-file - <<'EOF'
   ...
   EOF
   ```
   Draft (`--draft`) se ainda faltar algo.

## Review

1. `gh pr view --comments` e `gh api repos/{owner}/{repo}/pulls/<n>/comments`.
2. Classificar os comentários por severidade (CRITICAL > HIGH > MEDIUM > LOW) e tratar nessa ordem.
3. Correções funcionais em commits separados; cosméticas num único commit.
4. Responder cada thread: Fixed (com SHA), Won't fix (motivo), By design, Deferred (issue), Acknowledged.

## Merge

1. Checklist e resumo ao usuário:
   - `gh pr checks` todos verdes;
   - PR aprovado;
   - nenhuma thread sem resposta;
   - branch atualizada com a base.
2. Estratégia: **squash** por padrão (`gh pr merge <n> --squash --delete-branch`), com a mensagem do squash no formato Conventional Commits. Usar `--merge` apenas se o usuário pedir histórico completo.
3. **Pedir confirmação explícita** antes de executar.
4. Depois: `git switch main && git pull --ff-only` e apagar a branch local.
