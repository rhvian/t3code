# Subagents and delegation

T3 Code supports running parallel agents—either spawned natively by a provider or delegated through T3 Code's orchestration tools—so a parent thread can split up research, implementation, or reviews across models, worktrees, or machines.

## Two kinds of subagents

| Type                         | How it starts                                                                                                                                                        | Interactive?                                | Where approvals go                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- |
| **T3-delegated subagent**    | Agent calls `delegate_task` (supports choosing another provider/model, an isolated git worktree, or a [linked machine](./remote-access.md#link-another-environment)) | Yes—has its own composer                    | In the child thread (and surfaced via parent)            |
| **Provider-native subagent** | Spawned internally by Claude, Codex, Cursor, Antigravity, fx, or Pi                                                                                                  | Read-only—message the parent thread instead | Bubbles up to the parent thread with the subagent's name |

> Tip: Type `@` and part of a model name (such as `@opus` or `@opus:opencode`) in your prompt to tell the agent which model to delegate to without changing the current thread's model.

## Commander dispatch

`commander_plan` turns a local coding goal into a task graph with agent matches, assignment prompts, waves, agent scores, budget and stall state, decision-routing records, a context pack, an agent roster, approval state, playbook import state, and a knowledge graph. `commander_dispatch` starts the ready wave through `delegate_task`, stores the run and assignment states locally, and returns the `runId`, dispatched task ids, assignment states, and deferred assignments. Use `dryRun: true` to preview the would-dispatch wave without starting agents. Commander tools cannot approve actions, delete data, or change credentials or security settings. Reuse the same `runId` on later dispatch calls so completed work, failures, stalled assignments, external-action receipts, and already-dispatched assignments are recovered instead of started again. After a wave finishes, pass its status, changed files, tests, failures, and observed `evidence` back as feedback, pass the returned graph back as `priorGraph`, and pass recorded successes and failures as `agentPerformance`. Self-reported completion without enough diff, test, or tool evidence is stored as `needs_evidence` and creates an evidence-collection assignment for the uncovered scope. Failed feedback creates a retry assignment that supersedes the failed attempt and must complete before dependent work proceeds. Repeated identical errors and exhausted budgets stall the assignment with a reason; waiting for human input does not count as stall. Secret-shaped values are redacted from commander text before it is returned or stored. A `contextPack` scopes prompts by repo, branch or worktree, instructions, allowed scope, verification commands, reviewer, roster, and history. Agent profiles can mark agents unavailable with a reason, and unavailable agents are not assigned. Approval levels are recorded with their source and capped by parent and engine limits. Playbook imports reject secret-shaped content, pause routines, and disable scripts by default.

## Follow and manage subagents

- **Inspect**: Click a subagent card in the conversation or open **Agents** in the thread to view its timeline.
- **Side panel vs. main view**: On web and desktop, subagents open as a tab in the right panel by default (`Cmd`/`Ctrl`-click or middle-click opens in the main view). Change the default in **Settings → Chat → Open subagents and side chats in**.
- **Stopping & archiving**: Pressing **Stop** on a parent thread also stops its delegated subagents. Wait for or cancel active delegated tasks before archiving the parent thread.
- **Permissions**: A delegated subagent can never exceed its parent thread's [permission mode](./permission-modes.md).
- **PR watching**: Subagents cannot watch pull requests—the parent thread watches PRs instead.
- **Linked machines**: Delegating to a linked machine runs a regular thread on that host and wakes the parent when done; you can watch it live (read-only) without pairing directly ([Read a linked machine's threads](./remote-access.md#read-a-linked-machines-threads)).
