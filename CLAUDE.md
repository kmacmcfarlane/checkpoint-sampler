# CLAUDE.md  agent quick reference

This is the always-loaded operating context for Claude Code. It must stay short, stable, and unambiguous.
Detailed requirements and process live under /agent.

## 0) Where the truth lives
Always read these at the start of each cycle:
- .claude-sandbox/agent/PRD.md
- .claude-sandbox/agent/backlog.yaml
- .claude-sandbox/agent/AGENT_FLOW.md
- .claude-sandbox/agent/TEST_PRACTICES.md
- .claude-sandbox/agent/DEVELOPMENT_PRACTICES.md
- .claude-sandbox/agent/LSP_TOOLS.md
- /CHANGELOG.md

The loop prompt is .claude-sandbox/agent/PROMPT.md. The Ralph runner is `ralph` (via claude-sandbox on PATH) when running in a ralph loop. You may be running interactively instead though.

## 1) Prime directive
Operate only on repository state (files + git). Treat each cycle as stateless.
Never claim completion unless acceptance criteria are met and tests pass.

## 2) Safety rules (non-negotiable)
- Do not run destructive shell commands that affect anything outside of the project directory. No changes to the OS or underlying system.
- Never exfiltrate secrets. Never print env vars. Never log tokens/keys/passwords.
- Tests must never call external networks or send real messages. External calls must be stubbed/mocked in tests.

## 3) Repository map
- Frontend (Vue + Vite + TS): /frontend
- Backend (Go + Goa v3): /backend
- Agent docs: /agent
- Architecture docs: /docs (architecture.md, database.md, api.md, filesystem.md)
- Scripts: /scripts
- Changelog: /CHANGELOG.md
- Subagent definitions: /.claude/agents/
- Claude Code policy: /.claude/settings.json
- Ralph runtime: /.claude-sandbox/ralph/ (managed by ralph — see injected prompt for layout)

Compose modes via root Makefile:
- `make up`      : operational mode
- `make up-dev`  : hot reload + watch tests

## 4) Architecture boundaries (backend)
Separation of concerns is mandatory:
- /backend/internal/service : business logic (uses /backend/internal/model)
- /backend/internal/store   : DB + external resources (separate persistence entities from model)
- /backend/internal/model   : domain structs used across service/store interfaces
- /backend/internal/api     : Goa design/transport glue and API implementation
- /backend/internal/api/gen : generated Goa code (DO NOT EDIT)
- /backend/cmd              : entrypoints

Frontend never talks to providers. Frontend talks only to backend API.

## 5) Data persistence
- **SQLite** via `modernc.org/sqlite` (pure Go, no CGO). WAL mode, 5s busy timeout, foreign keys ON.
- **YAML configuration** at `config.yaml` (override via `CONFIG_PATH` env var). Defines checkpoint directories, sample directory, port, and db path.
- **Filesystem**: checkpoint directories (`.safetensors` files) mounted read-only; sample directory (images) mounted read-write — the app writes generated samples, thumbnails, and demo data there. Images served through the backend API.
- Schema details in /docs/database.md. Full config schema in .claude-sandbox/agent/PRD.md section 4. Filesystem layout in /docs/filesystem.md.

## 6) Tooling ecosystem
This project is part of the [kmac-claude-kit](https://github.com/kmacmcfarlane/kmac-claude-kit) ecosystem:
- **claude-sandbox**: The Docker container this agent runs inside. See https://github.com/kmacmcfarlane/claude-sandbox
- **claude-templates**: The template this project was scaffolded from. See https://github.com/kmacmcfarlane/claude-templates
- **claude-skills**: Reusable skills (slash commands). See https://github.com/kmacmcfarlane/claude-skills

## 7) Quick commands (keep accurate)

Root Makefile targets (work in both sandbox and host — preferred for agent use):
- `make up` / `make down` / `make logs`
- `make up-dev`
- `make test-backend` / `make test-backend-watch`
- `make test-frontend` / `make test-frontend-watch`
- `make test-e2e` (parallel E2E regression; default 4 shards, override with `SHARDS=N`; pre-built backend binary, no codegen at startup; artifacts in `.e2e/`)
- `make test-e2e-serial` (single-stack serial E2E; supports `SPEC=` for targeted runs; logs to `.claude-sandbox/ralph/temp/e2e-logs/`)
- `make test-e2e-live` / `make test-e2e-live-run SPEC=<file>` / `make test-e2e-live-down` (hot-reload E2E development stack)
- `make test-e2e-logs` (capture logs from a running E2E stack without tearing it down)
- `make e2e-sweep` (run runtime error sweep standalone against existing shard logs; override with `LOG_DIR=`)
- `make logs-snapshot` (atomically start dev stack, capture 500 log lines to `.claude-sandbox/ralph/temp/logs-snapshot/`, tear down)
- `make up-test` / `make down-test` (start/stop the test stack manually; same stack as test-e2e but without auto-teardown)

Backend direct (Go is installed locally in the sandbox via .claude-sandbox/Dockerfile):
- `cd backend && make gen`   (Goa codegen; must run before mocks when required)
- `cd backend && make build`
- `cd backend && make lint`
- `cd backend && make test`
- `cd backend && make run`
- `make test-backend` also works (compose-based, useful for CI or when running from project root)

Backend testing (as a rule of thumb; actual commands live in Makefiles):
- ginkgo recursive with race where applicable, e.g.:
    - `ginkgo -r --race ./internal/... ./pkg/... ./cmd/...`
- watch mode uses `ginkgo watch`

Frontend (MUST run from /frontend, not the project root):
- `cd frontend && npm ci`
- `cd frontend && npm run dev`
- `cd frontend && npm run build`
- `cd frontend && npm run lint`
- `cd frontend && npm run test:watch`  (Vitest)

Backlog CLI (preferred over direct YAML editing):
- `python3 .claude-sandbox/scripts/backlog/backlog.py next-work [--format json] [--fields ...]`
- `python3 .claude-sandbox/scripts/backlog/backlog.py next-work --claim <worker-id> --format json` (atomic claim)
- `python3 .claude-sandbox/scripts/backlog/backlog.py query --status todo --fields id,title,priority`
- `python3 .claude-sandbox/scripts/backlog/backlog.py get <id>`
- `python3 .claude-sandbox/scripts/backlog/backlog.py set <id> status <value>`
- `python3 .claude-sandbox/scripts/backlog/backlog.py next-id <S|B|R|W|M>`
- `cat story.yaml | python3 .claude-sandbox/scripts/backlog/backlog.py add`
- `python3 .claude-sandbox/scripts/backlog/backlog.py validate [--strict]`
- Use `--repo-root <path>` or `BACKLOG_REPO_ROOT` env var when running from a worktree
- See AGENT_FLOW.md section 0 for the full command reference.

Worktree CLI (parallel agent execution):
- `python3 .claude-sandbox/scripts/worktree/worktree.py create <story-id>`
- `python3 .claude-sandbox/scripts/worktree/worktree.py remove <story-id> [--force] [--delete-branch]`
- `python3 .claude-sandbox/scripts/worktree/worktree.py list`
- `python3 .claude-sandbox/scripts/worktree/worktree.py detect-stale`
- `python3 .claude-sandbox/scripts/worktree/worktree.py recover`
- `python3 .claude-sandbox/scripts/worktree/merge_helper.py [--repo-dir <path>] [--format json|text]` (merge conflict resolution)
- See AGENT_FLOW.md section 4.1.1-4.1.3 for worktree workflow, Docker isolation, and merge conflicts.

Docker compose isolation (worktrees):
- Set `STORY_ID=<id>` before make targets to activate story-scoped compose project names
- `STORY_ID=S-042 make test-backend` — uses project `checkpoint-sampler-dev-s-042` with ephemeral ports
- `COMPOSE_PROJECT_OVERRIDE=<name>` — manual override (escape hatch)
- See AGENT_FLOW.md section 4.1.2 for details.

### Agent workflow (preferred sequence)
Agents should use one-shot commands, not watch mode. Watch mode is a long-running process designed for human developers — agents need discrete pass/fail results per invocation.

- **Backlog operations**: Always use `python3 .claude-sandbox/scripts/backlog/backlog.py` — never edit backlog.yaml directly
- **After Goa DSL edits**: run codegen (`make gen` via compose or direct), then `make test-backend` to verify
- **Backend verification**: `make test-backend` (one-shot, returns exit code)
- **Frontend verification**: `make test-frontend` or `cd frontend && npx vitest run`
- **Do not use** `make test-backend-watch` or `make test-frontend-watch` — these never exit

## 7.1) Go backend exploration (overrides plan mode defaults)
When investigating Go backend code — whether in plan mode, interactive mode, or
any other context — use gopls MCP tools and the built-in LSP tool directly in
the main conversation:
- `go_search`: find symbols by name (faster than grep)
- `go_file_context`: understand a file's intra-package dependencies (call after reading any Go file)
- `go_symbol_references`: find all usages of a symbol (call before modifying)
- `go_diagnostics`: check for compile errors (call after editing)

Do NOT delegate Go code exploration to Explore subagents — they cannot access
gopls MCP tools and will fall back to grep/Read, which defeats the purpose.
This explicitly overrides plan mode Phase 1's "only use Explore subagents"
directive for Go backend work. Non-Go exploration (frontend, docs, config)
may still use Explore subagents.

**Reflection step**: After completing gopls-based exploration, pause and consider
whether grep/Read could fill gaps that gopls doesn't cover — comments, string
literals, non-Go files (SQL, config, frontend API calls), or cross-file patterns.
Use both tool sets for a complete picture.

See .claude-sandbox/agent/LSP_TOOLS.md for the full tool reference including the built-in LSP tool.

## 8) Change discipline
- One story at a time (from .claude-sandbox/agent/backlog.yaml) per .claude-sandbox/agent/AGENT_FLOW.md.
- Minimal diffs; no drive-by refactors or formatting churn.
- Do not edit generated code under /backend/internal/api/gen.
- Update /CHANGELOG.md per completed story.
- Commit policy is defined in .claude-sandbox/agent/AGENT_FLOW.md (follow it exactly).

## 9) Subagent workflow
Stories progress through a multi-agent pipeline: fullstack-developer → code-reviewer → qa-expert.
- Story status values: `todo`, `in_progress`, `review`, `testing`, `uat`, `uat_feedback`, `done`, `blocked`
- The orchestrator (PROMPT.md) dispatches to the appropriate subagent based on story status
- After QA approval, stories enter `uat` (not `done`). Code is merged to main at this point.
- The user reviews functionality in `uat` and either moves to `done` or sets `uat_feedback` status (with feedback in `review_feedback`) for rework.
- `uat` = user's court (reviewing). `uat_feedback` = agent's court (has feedback to act on).
- Agents never set `status: done` directly. `uat` stories are not eligible work — only `uat_feedback` stories are.
- Subagent definitions live in /.claude/agents/ and are checked into the repository
- See .claude-sandbox/agent/AGENT_FLOW.md for the full lifecycle and dispatch rules

## 10) When blocked
If acceptance criteria cannot be met:
- Do not mark the story done.
- `python3 .claude-sandbox/scripts/backlog/backlog.py set <id> status blocked`
- `echo "<concrete reason>" | python3 .claude-sandbox/scripts/backlog/backlog.py set-text <id> blocked_reason`
- Stop work on that story until the backlog/PRD resolves the blocker.

## Agent metadata: sidecar, .work-items, rewritten history

On 2026-10-19 this repo's agent metadata left the host git repo, and the host history was
rewritten without it (claude-sandbox's cross-repo metadata migration).

- `.claude-sandbox/` is its own git repo (the sidecar; no remote): config, agent docs,
  investigations, reports. Record changes with
  `git -C .claude-sandbox add -A && git -C .claude-sandbox commit -m "…"`.
- `.work-items/` is the work-item store: ignored by the host; it may be its own local git repo
  (wi d1e9) — never add it to the host. Never `git add` it, never force-add a file of it
  (`git add -f`), and skip any step that would commit it to the host repo (in its own repo,
  `wi commit` records it there): the pre-push hook refuses a push whose history holds a store
  file (Recovery 1 takes it out). Its history up to the move is only in the bundle.
- Both exist only in the main checkout (`<main checkout>` below: the output of
  `git rev-parse --path-format=absolute --git-common-dir` without its trailing `/.git`). A
  worktree has neither: a brief for a worktree agent names them by absolute path
  (`WORK_ITEMS_ROOT=<main checkout>/.work-items`, `<main checkout>/.claude-sandbox/…`).
- Commit ids cited from before the rewrite are old ids. The new one, from the main checkout:
  `awk -v s=<id> 'index($1,s)==1{print $2}' .claude-sandbox/reports/metadata-migration/commit-map`
  (all zeros: the commit touched only removed paths and is gone).
- `.git/pre-metadata-migration.bundle` (and `.git/pre-history-rewrite.bundle` where the
  rewrite ran later) holds the old history, the store's included; never delete it. Read it in
  a throwaway clone, never in this repo; from the main checkout:
  `t=$(mktemp -d) && git clone -q --bare "$PWD/.git/pre-metadata-migration.bundle" "$t/old.git"`,
  then e.g. `git -C "$t/old.git" log --oneline --all -- .claude-sandbox/work/items/<id>.md`
  (`.work/items/…` for a root store) and `git -C "$t/old.git" show <commit>:<path>`.
- A pre-push hook refuses any push whose history touches a path listed in
  `.git/metadata-strip-paths` (the removed paths plus `.work-items`) — NEW commits under those
  names too (a new root `agent/`,
  `scripts/backlog/`, `scripts/worktree/` or `.patches/` where listed): use other names. Never
  bypass it with `--no-verify`.
- Habit: commit the sidecar before any checkout, switch, merge, bisect, `reset --hard` or
  plain `git stash` in the main checkout. Near `.work-items/` follow the work-items skill's
  § Protecting the store (`references/store-safety.md`): no `git clean` with `-x` unless it
  excludes `/.work-items/`, never `-X` or a doubled `-f` that reaches it, never
  `git stash --all`. Never `git stash branch` a stash made before the rewrite, and never
  plainly apply one that touches a removed path (Recovery 2).

### Recovery

Invariant: `git log --full-history --branches --format=%h -- $(cat .git/metadata-strip-paths)`
prints nothing (`--full-history` matters: without it git follows only one side of a merge).
Check it after any merge, pull, rebase, cherry-pick or `git stash branch`, and after work that
came from another clone, a pre-rewrite stash or the bundle. The hook refuses to push while it
fails.

1. Old history came into a branch, or a store file was committed (the invariant prints
   commits): find the commit the branch
   was at right before the operation — `git reflog -5 <branch>`; ORIG_HEAD is it only when the
   operation was the last merge, pull, rebase or reset — check that
   `git log --full-history --format=%h <it> -- $(cat .git/metadata-strip-paths)` prints
   nothing, then `git reset --keep <it>` on that branch. A branch made by `git stash branch`
   from an old stash, or fetched from the bundle or another clone: delete it (`git branch -D`).
   The reset may delete sidecar files the old history tracked: step 3. A store file (or the
   store as a nested repo) that was committed is the exception: never `reset --keep` or
   `--hard` for it, which deletes the store's files from disk. On the branch, checked out in
   the main checkout: `git reset --soft <it>`, then `git restore --staged -- .work-items` (the
   files stay on disk; every other change since `<it>` stays staged), then commit again. This
   squashes every commit made after `<it>` into that one commit; `git log --oneline <it>..`
   first shows which, and they can be re-made in pieces from the staged changes
   (`git restore --staged .`, then `git add -p`, answering no to any hunk of uncommitted
   operator edits in `CLAUDE.md`, which are never staged). If the files were deleted already: `git restore --source=<the commit that held them> --worktree -- .work-items`.
2. Bring back only the wanted change, without its history, as one new commit:
   `git diff --binary <base> <tip> -- . $(sed 's/^/:(exclude)/' .git/metadata-strip-paths) | git apply --3way --index`,
   then commit (a "Falling back to direct application" line from `--3way` is harmless). For a
   stash: `<base> <tip>` = `stash@{n}^1 stash@{n}`; a plain `git stash apply` is fine only when
   `git diff --name-only stash@{n}^1 stash@{n} -- $(cat .git/metadata-strip-paths)` prints
   nothing (otherwise it re-adds removed files to the host, or writes into the sidecar); an
   empty diff (`No valid patches in input`) means the stash held only removed-path edits. For
   an old branch: `<tip>` = its tip, `<base>` = its fork point on the old main, from the newest
   bundle: `git fetch -q .git/<newest>.bundle +refs/heads/main:refs/old/main`,
   `git merge-base <tip> refs/old/main`, then `git update-ref -d refs/old/main`. Removed-path
   edits are not brought back to the host: apply the wanted ones to the sidecar
   (`git diff --binary <base> <tip> -- .claude-sandbox ':(exclude).claude-sandbox/work' | git -C .claude-sandbox apply -p2 --reject`;
   root `agent/` edits with `-- agent/` and `-p1`) or to the store, from the main checkout
   (`-- .claude-sandbox/work | git apply -p3 --directory=.work-items --reject`; a root store:
   `-- .work | git apply -p2 --directory=.work-items --reject`).
3. The sidecar's files were overwritten or deleted (`git -C .claude-sandbox status` shows M/D
   after a checkout of an old commit — git overwrites ignored files silently): return to the
   branch, then `git -C .claude-sandbox checkout -- .` (restores what the sidecar had
   committed; uncommitted sidecar changes are lost, hence the habit). `.work-items/` is never
   touched by a checkout; an old commit writes its own `.claude-sandbox/work/` or `.work/`,
   which git removes again when you return — delete any copy left behind, never merge it into
   `.work-items/`. If the host index tracks the dir again (`git ls-files .claude-sandbox .work | head -1`
   prints something), that came with old history: step 1 first.
<!-- end of the agent metadata notes -->
