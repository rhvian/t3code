<p align="center">
  <a href="https://t3.codes">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="T3 Code logo" />
  </a>
</p>

<h1 align="center">T3 Code</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./README.zh-CN.md">中文</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Self-use fork changes (rhvian/t3code)

This fork is a local personal build. Scope is deliberately narrow: prevent privacy and API-key leakage, remove telemetry and unnecessary outbound reporting, and add a local commander layer for coding-agent dispatch. Permission modes and sandboxing are upstream behavior and are not changed by this fork.

### Branches and baselines

- `selfuse/no-telemetry`: privacy and no-telemetry patch. Current patch baseline is upstream `v0.1.13` (`bc0f04da94f64b5e487c598761a43b4cf06b2ac9`).
- `selfuse/commander`: `selfuse/no-telemetry` plus the local commander layer. Commander MVP commit: `49b8e9b0d46b0059a0d5e3e3603d48953433c66e`. Commander enhancement commit: `3e4ec8ff0ed9143e48348c22fda5e7d6b46fb054`. Commander runtime sequence commits: Assignment persistence `cadbb6238e470af4d3e6455cc4cfe293f0dba598`, evidence acceptance `05843a28af1173b29271c2b4c91bda57e8c87d33`, budget/stall `adca505b21a20676a0d9188acf64b7ad67463e59`, restart idempotency `4c1e64cdc130ba0a6be6b02546393663c572337f`, secret redaction `f80d0e93c9421a8dd11ff4d7c19c718dc106e506`, decision routing `10bde2c3376a891e4ad692573c00852a8d2cd721`, context pack `6329c2910de48d85f2790d44f8c57590beba57e1`, agent roster `e6adb2dc06025918b931c720ea0655de017afcd1`, bounded MCP/dry-run `a6cab603fb85264138acfaf1b779ba589ff69546`, approval capping `19a72d5480ad27e3c70b6543b0e2ff216e3f0836`, playbook import safety `713799f2f81a8c368ea071e85fff062a74f28476`. Orca-derived optimization sequence: v0.1.14 dispatch runtime and worker contract `0f2eed6e5193f89e1de1418605a401d30e836078`, v0.1.15 effort-aware agent assignment `ef6459c88720054263b8404aa6b7ef1f65a2ef85`, v0.1.16 decision gates and diff-feedback inbox `09d7b71fc512d1539af641489a2c7692384498ca`, v0.1.17 unused-export cleanup `eb3f58766a49e1aa08ccf03142ff1ccd58aba292`. Paseo-derived optimization sequence: v0.1.18 agent profile notes and launch bundles `e797d7d49a6ff29507fbb2c6b9476239c99d4399`, v0.1.19 provider/model discovery receipts `67a418a96d9cefbe4863ace5c7088206b5af425f`, v0.1.20 workspace/run metadata and archive/retain `89c27a373ecb5a3e65f8db30725551e23624405f`, v0.1.21 follow-up delivery receipts and pending-permission aggregation `182321bc57e7fcc03911f786df2c90450576edbd`, v0.1.22 schedules/heartbeats separation `06762b4b00f355e20b0505835b1e41fc5054bfb4`, v0.1.23 background visibility and tool catalog shaping `765d59dd3835fc06718001406a241b8637f1a218`.
- Upstream tracking follows stable releases only, not nightly builds. Each stable update must re-apply this checklist, re-audit new code for telemetry, outbound calls, and credential-file reads, run the original tests, grep for `ingest.t3.codes` and the built-in PostHog key, then rebuild and publish the portable zip to this fork's releases.

### Privacy and no-telemetry changes

| Area                 | File                                                         | Change                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telemetry defaults   | `apps/server/src/telemetry/AnalyticsService.ts`              | Built-in PostHog/ingest key and host defaults are emptied; telemetry is disabled by default and also disabled when key or host is empty.                         |
| Relay tracing        | `packages/shared/src/otelEnvironment.ts`                     | Relay tracing defaults to `false`.                                                                                                                               |
| Relay publishing     | `apps/server/src/relay/AgentAwarenessRelay.ts`               | Added `layerDisabled`, a no-op publish/drain/catch-up/start layer for the self-use build. The upstream `layer` export is retained and marked `@public` for knip. |
| Server wiring        | `apps/server/src/server.ts`                                  | Production wiring uses the disabled relay layer and disabled Cursor usage-account scanning.                                                                      |
| Desktop updates      | `apps/desktop/src/app/DesktopConfig.ts`                      | Auto-update is disabled by default unless `T3CODE_DISABLE_AUTO_UPDATE` is explicitly set.                                                                        |
| npm release lookup   | `apps/server/src/cloud/npmRelease.ts`                        | Rewritten to validate input and always return `null`, removing the npm release outbound check.                                                                   |
| OpenCode usage probe | `packages/provider-opencode/src/server/usageLimits.ts`       | Legacy usage reader returns unavailable/unsupported without reading `auth.json` or credential SQLite data.                                                       |
| Grok usage probe     | `packages/provider-grok/src/server/usageLimits.ts`           | `readGrokAccount` returns unsupported without reading `~/.grok/auth.json` or calling the billing API.                                                            |
| Cursor usage probe   | `packages/provider-cursor/src/server/usageLimits.ts`         | Returns unsupported without exchanging or sending Cursor API keys or tokens.                                                                                     |
| Cursor account scan  | `packages/provider-cursor/src/server/CursorUsageAccounts.ts` | Added `layerDisabled`; scan returns `[]` and persistence wait is a no-op.                                                                                        |
| Claude reset credits | `apps/server/src/provider/claudeResetCredits.ts`             | `readClaudeResetCredits` returns `undefined` without reading `.credentials.json`. `consumeClaudeResetCredit` is intentionally kept.                              |
| Codex ChatGPT models | `apps/server/src/provider/CodexChatGptModels.ts`             | Returns native models without calling `https://api.openai.com/v1/models` with the account token.                                                                 |
| User docs            | `docs/user/telemetry.md`                                     | Rewritten for the self-use build.                                                                                                                                |

Test files updated with the privacy patch: `packages/shared/src/otelEnvironment.test.ts`, `packages/provider-cursor/src/server/usageLimits.test.ts`, `apps/server/src/provider/claudeResetCredits.test.ts`, `apps/server/src/cloud/npmRelease.test.ts`, `apps/server/src/provider/CodexChatGptModels.test.ts`, and `apps/desktop/src/updates/updatesTestHarness.ts`. The desktop update harness explicitly sets `T3CODE_DISABLE_AUTO_UPDATE: "false"` so update-machinery tests can still opt back in.

Intentionally not changed: provider CLIs' own sign-in and update behavior; Codex home `auth.json` handling required for normal provider operation; Cursor driver/auth use of `CURSOR_API_KEY` for normal provider operation; pure Muse usage converters; user-configured OTLP export to the user's own receiver; Codex managed token broker required at runtime.

### Local commander changes

| Area                  | File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commander contracts   | `packages/contracts/src/orchestratorMcp.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Added commander task kinds, feedback, knowledge, plan input/result, assignments, agent scores, dispatch result, `priorGraph`, `agentPerformance`, `runId`, evidence, budget/stall state, decision routing, context pack, agent roster, control-surface state, approval state, playbook import state, assignment states, and dispatch idempotency/receipt fields. Assignments carry `attempt` and optional `supersedes`.                                                                                                                            |
| Commander planner     | `apps/server/src/commander/CommanderPlanner.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Pure planner: classifies the goal, builds a dependency-ordered task graph, matches agents by capability and recorded performance, generates structured assignment prompts, computes waves, merges the prior knowledge graph, records changed files/tests/failures as graph nodes, creates retry assignments after failed feedback, rejects self-reported completion without evidence, applies budget/stall rules, records decision-routing choices, applies context packs and agent rosters, caps approval levels, and validates playbook imports. |
| Commander secrets     | `apps/server/src/commander/CommanderSecrets.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Detects and redacts secret-shaped values before commander plans, prompts, feedback, graph nodes, receipts, roster text, and playbook previews are returned or stored.                                                                                                                                                                                                                                                                                                                                                                              |
| Assignment store      | `apps/server/src/commander/CommanderAssignmentStore.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Persists commander runs, assignments, dispatch receipts, external-action receipts, feedback, evidence, stall state, and approval state in SQLite so later dispatch calls with the same `runId` recover completed, failed, stalled, and already-dispatched work instead of starting it again.                                                                                                                                                                                                                                                       |
| Assignment migrations | `apps/server/src/persistence/Migrations/120_CommanderAssignments.ts`, `apps/server/src/persistence/Migrations/121_CommanderAssignmentEvidence.ts`, `apps/server/src/persistence/Migrations/125_CommanderDispatchRuntime.ts`, `apps/server/src/persistence/Migrations/126_CommanderWorkspace.ts`, `apps/server/src/persistence/Migrations/127_CommanderFollowUpPermission.ts`, `apps/server/src/persistence/Migrations/128_CommanderSchedulesHeartbeats.ts`, `apps/server/src/persistence/Migrations/129_CommanderVisibilityToolCatalog.ts`, `apps/server/src/persistence/Migrations.ts` | Adds `commander_runs`, `commander_assignments`, and `commander_assignment_events`, then adds persisted evidence, dispatch runtime, workspace metadata/archive policy, follow-up delivery and pending-permission state, schedule/heartbeat tables, and assignment visibility/tool-catalog fields.                                                                                                                                                                                                                                                   |
| Commander tests       | `apps/server/src/commander/CommanderPlanner.test.ts`, `apps/server/src/commander/CommanderAssignmentStore.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Cover bugfix waves and worktree isolation, agent matching, prompt contents, feedback completion, performance-based matching, retry creation, prior-graph merge, changed-file graph edges, evidence rejection, stall handling, external-action receipts, secret redaction, decision routing, context packs, unavailable agents, dry-run control surface, approval capping, playbook import safety, dispatch persistence, and duplicate dispatch receipts.                                                                                           |
| MCP tools             | `apps/server/src/mcp/toolkits/orchestrator/tools.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Added hidden internal MCP tools `commander_plan` and `commander_dispatch`. `commander_dispatch` documents `dryRun: true` and the bounded control surface: it cannot approve actions, delete data, or change credentials or security settings.                                                                                                                                                                                                                                                                                                      |
| MCP handlers          | `apps/server/src/mcp/toolkits/orchestrator/handlers.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `commander_plan` reads capabilities as the caller and returns a plan. `commander_dispatch` ensures or reuses a commander run, merges stored feedback and performance, upserts assignments, skips already-dispatched assignments, records dispatch receipts and failures, returns assignment states, and supports dry-run previews without starting agents.                                                                                                                                                                                         |
| MCP exposure          | `apps/server/src/mcp/McpToolExposure.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Added `commander_plan` and `commander_dispatch` to direct tools.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| MCP HTTP handoff      | `apps/server/src/mcp/McpHttpServer.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Added `commander_dispatch` to handoff tools, flattened `dispatched` results into thread ids, and provided the commander assignment store to the orchestrator toolkit.                                                                                                                                                                                                                                                                                                                                                                              |
| User docs             | `docs/user/subagents.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Documents commander planning, dispatch, `runId` recovery, evidence feedback, `priorGraph`, `agentPerformance`, retry behavior, dry-run, bounded control surface, budget/stall behavior, context packs, agent roster, approval capping, and playbook import safety.                                                                                                                                                                                                                                                                                 |

Commander behavior checklist:

- `commander_plan` turns a local coding goal into assignments with dependencies, acceptance criteria, verification steps, report format, stop conditions, agent scores, waves, and a knowledge graph.
- Agent matching uses `orchestrator_capabilities` plus optional `agentPerformance` successes, failures, kind, and last outcome. Explicit agent profiles can mark an agent unavailable; unavailable agents are not assigned and the roster records the reason.
- `commander_dispatch` dispatches only ready assignments, up to `maxParallel` clamped to 1-8 with default 3. It persists the run and assignment states locally and returns `runId`; reusing the same `runId` recovers completed work, failures, stalled assignments, and already-dispatched assignments instead of starting them again.
- Self-reported completion is not accepted without observed evidence. Feedback should include changed files, tests, failures, and `evidence`; insufficient evidence creates an evidence-collection assignment for only the uncovered scope and stores the assignment as `needs_evidence`.
- Failed or blocked feedback creates a retry assignment with `attempt: 2` and `supersedes` pointing at the failed assignment. Dependents wait for the retry, and the failed agent is excluded from the retry when feedback names that agent and another agent is available.
- Budget and stall rules stop no-progress loops: repeated identical errors stall at the configured `maxSameError` threshold, exhausted execution or wake budgets stop further dispatch, and waiting for human input does not count as stall.
- External actions use idempotency keys and receipts. An assignment with an external-action receipt is not rerun after restart or replanning; duplicate dispatch receipts return the first receipt.
- Secret-shaped values are redacted from commander goals, context, constraints, feedback, evidence, failures, receipts, graph text, roster text, prompts, and playbook previews before they are returned or stored.
- Decision routing is deterministic first. The returned `decisionRouting` records the chosen agent, score, margin, source, and context hash without recording the full task text; uncertain or unavailable routing falls back to the rule-based choice.
- A `contextPack` scopes prompts by repo path, branch or worktree, instructions, allowed scope, verification commands, default reviewer, agent roster, and history subgraph so separate projects do not share working folders or verification commands by accident.
- `dryRun: true` previews the would-dispatch wave without starting agents. Commander MCP tools are bounded: they cannot approve actions, delete data, or change credentials or security settings.
- Approval state records requested level, parent level, engine cap, effective level, `levelSource`, and whether the level was downgraded. A child assignment cannot exceed the parent or engine cap.
- Playbook imports are previewed and validated before use. Secret-shaped playbook content is rejected; accepted routines are paused and scripts are disabled by default.
- The returned `knowledgeGraph` should be passed back as `priorGraph` on the next plan so module, file, test, failure, assignment, agent, and feedback context is not lost.
- Each assignment now has a dispatch id and worker contract. Completion and heartbeat reports are accepted only for the active dispatch; stale attempt reports are rejected, stale heartbeats stall the dispatch, and completed dispatches are released while failed or blocked dispatches are retained for debugging.
- Agent assignment now records requested and effective effort. The planner chooses effort by task kind and risk, validates it against profile or model-option support, passes supported effort options to `delegate_task`, and scores candidates with capability tags, scope match, load, queue depth, quota, cost, latency, and scoped performance history.
- Blocked work becomes a decision gate and inbox item instead of a generic failure. Open gates block dispatch for that assignment; `decisionResolutions` resolve them. Diff feedback with file and line range becomes a scoped follow-up assignment, and the inbox separates `needs_decision`, `needs_evidence`, `stalled`, and `ready_for_review`.
- Agent profiles can carry delegation notes, a system prompt, mode and thinking option ids, feature values, usage report ids, visibility, and hidden-tool catalog shaping. Profile notes participate in scoring, supported launch settings are passed to the worker, and unsupported mode or feature values are recorded as downgrades or dropped.
- Every plan returns a provider/model discovery receipt derived from orchestrator capabilities: provider availability and constraints, runtime modes, model options, supported efforts, and usage report ids. `credentialProbe` is always `false`; commander does not read provider credential files to build the receipt.
- Runs can carry workspace metadata (`issues`, `summary`, `notes`, and custom string keys). Metadata is redacted, persisted with the run, and included in assignment prompts. Completed assignments archive their workspace state when the policy is `archive_on_completion`; disabled archiving, stalled work, and open decision gates retain it.
- Follow-up prompts record delivery semantics: `queue` and `steer` keep the active dispatch, `interrupt` and `restart` supersede it with a follow-up assignment, and stale-dispatch follow-ups are rejected. Pending permissions aggregate into the inbox as `permission_waiting`, block dispatch, do not count as stalls, and are marked `above_cap` when the requested level exceeds the effective cap; commander still cannot approve them.
- Schedules and heartbeats are separate. A schedule creates a fresh run id for each cadence and defaults to archive-on-finish; a heartbeat wakes only the same assignment and dispatch, with expiry, max wakes, wake count, and stale-dispatch rejection.
- Assignments can be `background` visibility. Background work still surfaces through the inbox for decisions, evidence, stalls, permissions, and review. Tool catalog shaping records hidden tools with `securityBoundary: false`; when `commander_dispatch` is hidden for a commander-created worker, that worker's recursive `commander_dispatch` call is rejected, but catalog shaping is not presented as sandboxing.

### Verification recorded for this fork

- v0.1.13 privacy patch: 13 test files and 186 tests passed; typecheck 43/43; grep found no `ingest.t3.codes`, `phc_XOWci`, `T3CODE_POSTHOG`, or `POSTHOG` in `apps/` and `packages/`.
- Commander enhancement: CommanderPlanner and orchestrator tools tests passed (8 tests); contracts and server typechecks passed; lint and format passed for touched files.
- Commander runtime sequence: targeted Commander planner/store and orchestrator tools tests passed through the final item (19 tests in the final run); contracts and server typechecks exited 0; lint and format reported 0 errors for touched files.
- Commander portable package for commit `713799f2f81a8c368ea071e85fff062a74f28476`: `T3-Code-0.1.13-commander-713799f-x64.zip`, 286,122,872 bytes, sha256 `7bb6e21c1688d351cc7a6fdd381721127c6231461ba0fd9c86be2f3e7fe9214e`. The package still displays internal version `0.1.12` because the upstream v0.1.13 desktop version field did not move.
- Orca-derived commander optimization: targeted Commander planner/store and orchestrator tools tests passed (21 tests in the final run); contracts and server typechecks exited 0; lint and format reported 0 errors for touched files. Portable package for commit `eb3f58766a49e1aa08ccf03142ff1ccd58aba292`: `T3-Code-0.1.17-commander-eb3f587-x64.zip`, 286,350,141 bytes, sha256 `539530a40be4a0ced3ce16973ac312efeb2978b3ee4d33d3c360e25ee7b2dee9`; the desktop build log records version `0.1.17` and validated the Windows payload. Full `vp run check:changed` still timed out in its 207-file test phase and was OOM-killed, so it is not recorded as a full-suite pass.
- Paseo-derived commander optimization: targeted Commander planner/store and orchestrator tools tests passed at each version step (27 tests in the final run); contracts and server typechecks exited 0; lint and format reported 0 errors for touched files. Portable package for commit `765d59dd3835fc06718001406a241b8637f1a218`: `T3-Code-0.1.23-commander-765d59d-x64.zip`, 286,360,191 bytes, sha256 `8ea3c477ea7d62ab68e6617dcdb9bda04fe960520cf0a4bcc2412893413927bc`; the desktop build log records version `0.1.23` and validated the Windows payload. The full `vp run check:changed` limitation above still applies.
- Full `vp run check:changed` was attempted once for the commander MVP; its test phase timed out and was OOM-killed, so targeted checks above are the recorded verification for that change.

## Install

### Desktop app

[Download T3 Code](https://t3.codes/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                              |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `brew install --cask t3-code`                                        |
| Windows        | `winget install T3Tools.T3Code` or `scoop install extras/t3code`     |
| Arch Linux     | `yay -S t3code-bin`                                                  |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#t3code`         |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/pingdotgg/t3code/releases) |

### Command line

This installs the `t3` command. Run `t3` to start the server and open the web app.

```bash
curl -fsSL https://t3.codes/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://t3.codes/install.ps1 | iex
```

To try it once without an install, run `npx t3@latest`.

### Phone

Get the app from the [App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code). Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

T3 Code needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install T3 Code](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built T3 Code because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
