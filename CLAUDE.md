# Leadbase: rules for Claude Code

Leadbase is the internal AI CRM for Aeterna Tech Labs. `docs/OUTREACH-BLUEPRINT.md` is final for sourcing, assignment, calling numbers, AI calls, cold email, WhatsApp, website enquiries and scheduled jobs. `docs/MASTER-PLAN.md` is the source of truth for everything else. Where the two differ, the blueprint wins. Every decision in them is final; do not re-decide or re-ask anything they settle. n8n is not used: every scheduled job runs in the pg-boss worker.

## Working rules
- Work one phase at a time. Outreach phases O1–O6 are defined in OUTREACH-BLUEPRINT §10; other phases in MASTER-PLAN §20. At the start of a phase, ask for all of its inputs at once, then wait. After the inputs arrive, build the whole phase without stopping for decisions the documents already make.
- Read the blueprint fully at the start of every session. Read MASTER-PLAN only for the topics the current phase needs.
- Speed matters: follow OUTREACH-BLUEPRINT §10.2 exactly. Start writing code as soon as the change is clear, and never stop for a decision the documents already make.
- Reuse existing functionality wherever possible and implement only the missing features and necessary fixes. No rebuilding of working integrations.
- If the plan is impossible or wrong, stop, explain why with sources, and wait for the owner.
- "AeternaOne" is an unrelated CRM. Never touch it or mention it.
- Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (Next.js 16 has breaking changes).
- Write meaningful tests only for business rules, security and integrations (MASTER-PLAN §16 scope). No tests for simple UI, styling, pass-through code or framework behaviour, no snapshots, no coverage target.
- A phase is done when format, lint, typecheck, unit and integration tests and build pass, the Playwright specs listed for that phase pass with axe on the pages it changed, and its "Done when" checks pass. Run these once, at the end of the phase. The full e2e suite runs once, before go-live.
- When a phase is complete, update its tracker row as the last commit on the branch: OUTREACH-BLUEPRINT §13 for O-phases ("Built, merge pending"), MASTER-PLAN §21 for the others.
- At the start of every session, run `git fetch`. O-phases are built on stacked branches and merged into `main` once, after O6 (owner decision, 25 Dec 2026). A new O-phase starts when the previous phase's OUTREACH-BLUEPRINT §13 row is "Built, merge pending" and its branch exists locally. After the final merge, the next session sets every merged O-row to "Done" in its first commit.

## Secrets
- Never ask for secrets in chat, never print them, never commit them. Secrets live in `backend/.env` locally and `/opt/leadbase/.env` on the server.
- Generate internal secrets (auth secret, webhook tokens) with a CSPRNG and write them straight into the env file.

## Git
- The owner creates the remote and pushes. Never push.
- `main` is protected. One branch per phase: `phase-<n>-<topic>` (e.g. `phase-o1-calling-numbers`). O1 branches from `main`; each later O-phase branches from the previous O-phase branch. Other phases branch from `main`. Small fixes between phases use one `fix/…` or `docs/…` branch.
- Small commits, one logical change each, Conventional Commits, lowercase imperative, e.g. `feat(api): add whatsapp webhook signature check`.
- Never add `Co-Authored-By`, "Generated with Claude Code" or any AI attribution to commits or PRs.
- When an O-phase is done, do not ask for a push; the next phase continues in a new chat. After O6, tell the owner to push `phase-o6-ai-calls` (it holds every O-phase), open one PR into `main` and squash-merge it. If `main` changed meanwhile, merge `main` into the current phase branch first. For other phases, tell the owner to push the one branch, open one PR and squash-merge it.
- CI on the PR runs format, lint, typecheck, unit/integration tests and build. The phase's Playwright specs and axe run locally as part of the phase done check, not in CI. If an e2e test is flaky (fails on working code), fix it once; if it stays flaky, delete it.

## Commands
- `pnpm install`, `pnpm dev`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build` (defined in Phase 1).
- Shell is PowerShell on Windows 11 Home. Local PostgreSQL 17 runs natively (no Docker locally).
