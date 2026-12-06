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
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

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

- `selfuse/no-telemetry`: privacy and no-telemetry patch. Current patch baseline is upstream `v0.1.14` (`c0eed7328db2609e5a535be704e90638aef1c111`).
- `selfuse/commander`: `selfuse/no-telemetry` plus the local commander layer. Commander MVP commit: `49b8e9b0d46b0059a0d5e3e3603d48953433c66e`. Commander enhancement commit: `3e4ec8ff0ed9143e48348c22fda5e7d6b46fb054`.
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
| Antigravity usage probe | `apps/server/src/provider/antigravityUsageLimits.ts`     | Probe returns unsupported without copying the instance's OAuth token or running `agy usage`; sign-out cleanup of any previously copied token is kept. Upstream removed `packages/provider-grok` in v0.1.14, so the former Grok probe patch is gone with it (Grok Build usage goes through the Cursor probe below). |
| Cursor usage probe   | `packages/provider-cursor/src/server/usageLimits.ts`         | Returns unsupported without exchanging or sending Cursor API keys or tokens.                                                                                     |
| Cursor account scan  | `packages/provider-cursor/src/server/CursorUsageAccounts.ts` | Added `layerDisabled`; scan returns `[]` and persistence wait is a no-op.                                                                                        |
| Claude reset credits | `apps/server/src/provider/claudeResetCredits.ts`             | `readClaudeResetCredits` returns `undefined` without reading `.credentials.json`. `consumeClaudeResetCredit` is intentionally kept.                              |
| Codex ChatGPT models | `apps/server/src/provider/CodexChatGptModels.ts`             | Returns native models without calling `https://api.openai.com/v1/models` with the account token.                                                                 |
| User docs            | `docs/user/telemetry.md`                                     | Rewritten for the self-use build.                                                                                                                                |

Test files updated with the privacy patch: `packages/shared/src/otelEnvironment.test.ts`, `packages/provider-cursor/src/server/usageLimits.test.ts`, `apps/server/src/provider/claudeResetCredits.test.ts`, `apps/server/src/cloud/npmRelease.test.ts`, `apps/server/src/provider/CodexChatGptModels.test.ts`, `apps/server/src/provider/antigravityUsageLimits.test.ts`, and `apps/desktop/src/updates/updatesTestHarness.ts`. The desktop update harness explicitly sets `T3CODE_DISABLE_AUTO_UPDATE: "false"` so update-machinery tests can still opt back in.

Intentionally not changed: provider CLIs' own sign-in and update behavior; Codex home `auth.json` handling required for normal provider operation; Cursor driver/auth use of `CURSOR_API_KEY` for normal provider operation; pure Muse usage converters; user-configured OTLP export to the user's own receiver; Codex managed token broker required at runtime.

### Local commander changes

| Area                | File                                                    | Change                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commander contracts | `packages/contracts/src/orchestratorMcp.ts`             | Added commander task kinds, feedback, knowledge, plan input/result, assignments, agent scores, dispatch result, `priorGraph`, and `agentPerformance` schemas. Assignments carry `attempt` and optional `supersedes`.                                                                                                                   |
| Commander planner   | `apps/server/src/commander/CommanderPlanner.ts`         | Pure planner: classifies the goal, builds a dependency-ordered task graph, matches agents by capability and recorded performance, generates structured assignment prompts, computes waves, merges the prior knowledge graph, records changed files/tests/failures as graph nodes, and creates retry assignments after failed feedback. |
| Commander tests     | `apps/server/src/commander/CommanderPlanner.test.ts`    | Covers bugfix waves and worktree isolation, agent matching, prompt contents, feedback completion, performance-based matching, retry creation, prior-graph merge, and changed-file graph edges.                                                                                                                                         |
| MCP tools           | `apps/server/src/mcp/toolkits/orchestrator/tools.ts`    | Added hidden internal MCP tools `commander_plan` and `commander_dispatch`.                                                                                                                                                                                                                                                             |
| MCP handlers        | `apps/server/src/mcp/toolkits/orchestrator/handlers.ts` | `commander_plan` reads capabilities as the caller and returns a plan. `commander_dispatch` plans, dispatches ready assignments through `delegateTask`, collects per-assignment failures without failing the whole call, and returns dispatched, deferred, and failed assignments.                                                      |
| MCP exposure        | `apps/server/src/mcp/McpToolExposure.ts`                | Added `commander_plan` and `commander_dispatch` to direct tools.                                                                                                                                                                                                                                                                       |
| MCP HTTP handoff    | `apps/server/src/mcp/McpHttpServer.ts`                  | Added `commander_dispatch` to handoff tools and flattened `dispatched` results into thread ids.                                                                                                                                                                                                                                        |
| User docs           | `docs/user/subagents.md`                                | Documents commander planning, dispatch, feedback, `priorGraph`, `agentPerformance`, and retry behavior.                                                                                                                                                                                                                                |

Commander behavior checklist:

- `commander_plan` turns a local coding goal into assignments with dependencies, acceptance criteria, verification steps, report format, stop conditions, agent scores, waves, and a knowledge graph.
- Agent matching uses `orchestrator_capabilities` plus optional `agentPerformance` successes, failures, kind, and last outcome.
- `commander_dispatch` dispatches only ready assignments, up to `maxParallel` clamped to 1-8 with default 3.
- Failed or blocked feedback creates a retry assignment with `attempt: 2` and `supersedes` pointing at the failed assignment. Dependents wait for the retry, and the failed agent is excluded from the retry when feedback names that agent and another agent is available.
- The returned `knowledgeGraph` should be passed back as `priorGraph` on the next plan so module, file, test, failure, assignment, agent, and feedback context is not lost.

### Verification recorded for this fork

- v0.1.13 privacy patch: 13 test files and 186 tests passed; typecheck 43/43; grep found no `ingest.t3.codes`, `phc_XOWci`, `T3CODE_POSTHOG`, or `POSTHOG` in `apps/` and `packages/`.
- Commander enhancement: CommanderPlanner and orchestrator tools tests passed (8 tests); contracts and server typechecks passed; lint and format passed for touched files.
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
