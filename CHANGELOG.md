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
- Scaffold do projeto: NestJS 12 com Fastify, build e watch via SWC, Vitest com `unplugin-swc` e config do Drizzle.
- `.env.example` com as variáveis da fatia 1.
- Schema do Drizzle (`events`, `timers`, `sessions`, `session_items`, `memory`, `outbox`, `approvals`) e migration inicial.

### Changed
- Data model e glossário citam o Discord como canal, no lugar do Telegram.
- ESLint migrado para `defineConfig` e para a regra `boundaries/dependencies` do eslint-plugin-boundaries v7 (captura `{{ from.element.captured.feature }}`).
- TypeScript fixado em 6.0.x, a maior versão suportada pelo typescript-eslint.
- Memória do projeto registra o remote do GitHub e o mapeamento do usuário do Discord.
