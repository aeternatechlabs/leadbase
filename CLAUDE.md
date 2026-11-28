# Leadbase: rules for Claude Code

Leadbase is the internal AI CRM for Aeterna Tech Labs. `docs/MASTER-PLAN.md` is the single source of truth. Read it fully at the start of every session. Every decision in it is final; do not re-decide or re-ask anything it settles.

## Working rules
- Work one phase at a time, as defined in MASTER-PLAN §20. At the start of a phase, ask for all of its inputs in the listed order, then wait. After the inputs arrive, build the whole phase without stopping for decisions the plan already makes.
- If the plan is impossible or wrong, stop, explain why with sources, and wait for the owner.
- "AeternaOne" is an unrelated CRM. Never touch it or mention it.
- Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (Next.js 16 has breaking changes).
- Every feature ships with meaningful tests, scoped as in MASTER-PLAN §16: business rules, security, integrations and a few main flows. No tests for simple UI, styling, pass-through code or framework behaviour, no snapshots, no coverage target. A phase is done only when lint, typecheck, unit, integration, build, Playwright and axe all pass, and the phase done check passes.
- When a phase is complete, update the status tracker in MASTER-PLAN §21.

## Secrets
- Never ask for secrets in chat, never print them, never commit them. Secrets live in `backend/.env` locally and `/opt/leadbase/.env` on the server.
- Generate internal secrets (auth secret, webhook tokens) with a CSPRNG and write them straight into the env file.

## Git
- The owner creates the remote and pushes. Never push.
- `main` is protected. One branch per phase, created from `main`: `phase-<n>-<topic>` (e.g. `phase-2-core-crm`). Small fixes between phases use one `fix/…` or `docs/…` branch.
- Small commits, one logical change each, Conventional Commits, lowercase imperative, e.g. `feat(api): add whatsapp webhook signature check`.
- Never add `Co-Authored-By`, "Generated with Claude Code" or any AI attribution to commits or PRs.
- When the phase is done, tell the owner to push the one branch, open one PR and squash-merge it.
- CI on the PR runs format, lint, typecheck, unit/integration tests and build. Playwright e2e and axe run locally as part of the phase done check, not in CI. If an e2e test is flaky (fails on working code), fix it once; if it stays flaky, delete it.

## Commands
- `pnpm install`, `pnpm dev`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build` (defined in Phase 1).
- Shell is PowerShell on Windows 11 Home. Local PostgreSQL 17 runs natively (no Docker locally).
