# Changelog

Todas as mudanças relevantes deste projeto são registradas aqui.
Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added
- Documentação de arquitetura do agente always-on (inbox, timers, memória, permissões, outbox) em `.claude/CLAUDE.md`.
- Referência do OpenAI Agents SDK, modelo de dados e glossário em `.claude/docs/`.
- Skills `vertical-slice`, `verify-cycle` e `git-workflow`, e subagent `architecture-reviewer`.
- `docker-compose.yml` com Postgres 17 e Redis 7.4 (AOF, `noeviction`).
- `tsconfig.json` estrito e `eslint.config.mjs` com boundaries, proibição de comentários e regras de pure core.
- Hooks do Claude Code: lint por arquivo editado e typecheck ao finalizar.

### Changed
- Memória do projeto registra o remote do GitHub e o mapeamento do usuário do Discord.
