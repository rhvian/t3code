import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type OrchestratorMcpCapabilitiesResult } from "@t3tools/contracts/orchestratorMcp";
import { assert, it } from "@effect/vitest";

import * as CommanderPlanner from "./CommanderPlanner.ts";

const capabilities: OrchestratorMcpCapabilitiesResult = {
  parentThreadId: null,
  inheritedProviderInstanceId: ProviderInstanceId.make("codex"),
  inheritedModel: "gpt-5",
  inheritedOptions: [],
  runtimeMode: "approval-required",
  interactionMode: "default",
  providers: [
    {
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      driverKind: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude",
      models: [
        { id: "opus", label: "Claude Opus" },
        { id: "sonnet", label: "Claude Sonnet" },
        { id: "haiku", label: "Claude Haiku" },
      ],
      canRunChildTask: true,
      canRunCrossProviderChildTask: true,
      constraints: [],
    },
    {
      providerInstanceId: ProviderInstanceId.make("codex"),
      driverKind: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      models: [
        {
          id: "gpt-5",
          label: "GPT-5",
          options: [
            { id: "reasoningEffort", values: ["low", "medium", "high", "max"], default: "medium" },
          ],
        },
      ],
      canRunChildTask: true,
      canRunCrossProviderChildTask: true,
      constraints: [],
    },
  ],
  features: {
    appOwnedSubagents: true,
    asyncPolling: true,
    cancellation: true,
    batchThreadCreation: true,
    threadManagement: true,
    incrementalThreadRead: true,
    scheduledTasks: true,
    maxBatchThreads: 20,
  },
};

it("plans a bug fix as recon, fix, verify, and review waves", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test", risk: "high" },
    capabilities,
  });

  assert.deepEqual(
    plan.assignments.map((assignment) => assignment.id),
    ["recon", "fix", "verify", "review"],
  );
  assert.deepEqual(plan.waves, [["recon"], ["fix"], ["verify"], ["review"]]);
  assert.equal(
    plan.assignments.find((assignment) => assignment.id === "fix")?.isolation,
    "worktree",
  );
});

it("matches research and implementation work to different agents", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test" },
    capabilities,
  });

  const recon = plan.assignments.find((assignment) => assignment.id === "recon");
  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(recon?.agent.model, "opus");
  assert.equal(fix?.agent.driverKind, ProviderDriverKind.make("codex"));
});

it("builds assignment prompts with acceptance, verification, and report format", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Add a commander dispatch tool",
      context: "The tool must stay local and reuse delegate_task.",
      constraints: "Do not add cloud services.",
      knowledge: [
        {
          id: "delegate",
          kind: "tool",
          label: "delegate_task",
          detail: "Starts one child agent with only the task text.",
        },
      ],
    },
    capabilities,
  });

  const prompt = plan.assignments[0]?.prompt ?? "";
  assert.include(prompt, "Assignment ID:");
  assert.include(prompt, "Dispatch ID: dispatch:");
  assert.include(prompt, "Worker contract:");
  assert.include(prompt, "Heartbeat:");
  assert.include(prompt, "Acceptance criteria:");
  assert.include(prompt, "Verification:");
  assert.include(prompt, "Report format:");
  assert.include(prompt, "delegate_task");
  assert.include(prompt, "Do not add cloud services.");
  assert.equal(plan.dispatches[0]?.assignmentId, plan.assignments[0]?.id);
  assert.equal(plan.dispatches[0]?.dispatchId, plan.assignments[0]?.dispatchId);
});

it("uses agent performance when matching work", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      agentPerformance: [
        {
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          model: "sonnet",
          kind: "implementation",
          successes: 5,
          failures: 0,
          lastOutcome: "completed",
        },
        {
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          kind: "implementation",
          successes: 0,
          failures: 5,
          lastOutcome: "failed",
        },
      ],
    },
    capabilities,
  });

  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(fix?.agent.model, "sonnet");
  assert.include(
    plan.agentScores.map((score) => `${score.kind}:${score.model}`),
    "implementation:sonnet",
  );
});

it("selects effort and avoids overloaded agents", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      risk: "high",
      agentProfiles: [
        {
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          capabilities: ["implementation"],
          supportedEfforts: ["low"],
          load: 100,
          queueDepth: 10,
          quotaRemaining: 0,
        },
        {
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          model: "sonnet",
          capabilities: ["implementation", "debugging"],
          supportedEfforts: ["low", "medium", "high"],
          scopes: ["parser"],
          load: 5,
          queueDepth: 0,
        },
      ],
    },
    capabilities,
  });

  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(fix?.agent.model, "sonnet");
  assert.equal(fix?.agent.requestedEffort, "high");
  assert.equal(fix?.agent.effectiveEffort, "high");
  assert.equal(fix?.agent.effortDowngraded, false);
  assert.include(fix?.agent.reason ?? "", "effort high->high");

  const codexPlan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      risk: "high",
      agentProfiles: [
        {
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          available: false,
          unavailableReason: "Claude is offline.",
        },
      ],
    },
    capabilities,
  });
  const codexFix = codexPlan.assignments.find((assignment) => assignment.id === "fix");
  assert.deepEqual(codexFix?.agent.options, [{ id: "reasoningEffort", value: "high" }]);
});

it("uses agent profile notes and launch settings when assigning work", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      risk: "high",
      agentProfiles: [
        {
          profileId: "parser-implementer",
          name: "Parser implementer",
          notes: "Use for implementation parser fixes with tight patches.",
          systemPrompt: "Prefer the smallest parser patch and prove it with the failing test.",
          modeId: "approval-required",
          thinkingOptionId: "reasoningEffort",
          featureValues: [{ id: "reasoningEffort", value: "low" }],
          usageReportIds: ["codex-local"],
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          capabilities: ["implementation"],
          scopes: ["parser"],
        },
        {
          profileId: "independent-reviewer",
          name: "Independent reviewer",
          notes: "Use for review work after verification evidence exists.",
          systemPrompt: "Review independently and cite file evidence.",
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          model: "opus",
          capabilities: ["review"],
        },
      ],
    },
    capabilities,
  });

  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(fix?.agent.profileId, "parser-implementer");
  assert.equal(fix?.agent.profileName, "Parser implementer");
  assert.equal(fix?.agent.effectiveModeId, "approval-required");
  assert.equal(fix?.agent.modeDowngraded, false);
  assert.deepEqual(fix?.agent.options, [{ id: "reasoningEffort", value: "high" }]);
  assert.include(fix?.prompt ?? "", "Profile system prompt:");
  assert.include(fix?.prompt ?? "", "smallest parser patch");
  assert.equal(fix?.agent.fallbackReason, undefined);

  const review = plan.assignments.find((assignment) => assignment.id === "review");
  assert.equal(review?.agent.profileId, "independent-reviewer");
  assert.include(review?.prompt ?? "", "Review independently");
  assert.equal(
    plan.agentRoster.find((entry) => entry.profileId === "parser-implementer")?.profileNotes,
    "Use for implementation parser fixes with tight patches.",
  );
});

it("returns a provider discovery receipt without credential probes", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      discoveryCapturedAt: "2026-12-05T12:00:00.000Z",
      agentProfiles: [
        {
          profileId: "parser-implementer",
          usageReportIds: ["codex-local"],
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
        },
      ],
    },
    capabilities,
  });

  assert.equal(plan.discovery.capturedAt, "2026-12-05T12:00:00.000Z");
  assert.equal(plan.discovery.source, "orchestrator_capabilities");
  assert.equal(plan.discovery.credentialProbe, false);
  const codex = plan.discovery.providers.find(
    (provider) => provider.providerInstanceId === ProviderInstanceId.make("codex"),
  );
  assert.equal(codex?.available, true);
  assert.deepEqual(codex?.models[0]?.supportedEfforts, ["low", "medium", "high", "max"]);
  assert.deepEqual(codex?.models[0]?.usageReportIds, ["codex-local"]);
  assert.equal(codex?.models[0]?.options[0]?.id, "reasoningEffort");
});

it("carries workspace metadata and archive policy", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      runId: "run-workspace",
      goal: "Fix the failing parser test",
      workspace: {
        issues: ["parser-123"],
        summary: "Parser empty input",
        custom: { owner: "commander" },
        archiveOnFinish: true,
      },
    },
    capabilities,
  });

  assert.equal(plan.workspace.id, "run-workspace");
  assert.equal(plan.workspace.metadata.issues, "parser-123");
  assert.equal(plan.workspace.metadata.summary, "Parser empty input");
  assert.equal(plan.workspace.archivePolicy, "archive_on_completion");
  assert.equal(plan.assignments[0]?.workspace.archivePolicy, "archive_on_completion");
  assert.include(plan.assignments[0]?.prompt ?? "", "Workspace metadata:");
  assert.include(plan.assignments[0]?.prompt ?? "", "summary: Parser empty input");

  const retained = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      workspace: { archiveOnFinish: false },
    },
    capabilities,
  });
  assert.equal(retained.workspace.archivePolicy, "retain");
  assert.include(retained.workspace.retainReason ?? "", "archiveOnFinish");
});

it("records follow-up delivery and pending permission inbox state", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      followUps: [
        { assignmentId: "recon", prompt: "Check empty input first.", deliveryMode: "steer" },
        {
          assignmentId: "fix",
          prompt: "Restart with the narrower patch.",
          deliveryMode: "interrupt",
        },
      ],
      pendingPermissions: [
        {
          assignmentId: "verify",
          requestedLevel: "full-access",
          effectiveLevel: "approval-required",
          reason: "Needs approval to run the full suite.",
        },
      ],
    },
    capabilities,
  });

  assert.equal(plan.followUps[0]?.deliveryOutcome, "steered");
  assert.equal(plan.followUps[1]?.deliveryOutcome, "interrupted");
  assert.equal(plan.followUps[1]?.supersedes, "fix");
  assert.equal(
    plan.assignments.find((assignment) => assignment.id === "fix-followup-1")?.supersedes,
    "fix",
  );
  assert.equal(plan.pendingPermissions[0]?.status, "above_cap");
  assert.equal(
    plan.inbox.find((item) => item.assignmentId === "verify")?.status,
    "permission_waiting",
  );
  assert.equal(
    CommanderPlanner.readyAssignments(plan, new Set(["recon", "fix-followup-1"]), 3).some(
      (assignment) => assignment.id === "verify",
    ),
    false,
  );
});

it("separates fresh-run schedules from same-assignment heartbeats", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      runId: "run-schedule",
      goal: "Fix the failing parser test",
      discoveryCapturedAt: "2026-12-05T12:00:00.000Z",
      schedules: [{ id: "nightly", cron: "0 2 * * *", archiveOnFinish: true }],
      heartbeats: [
        {
          id: "fix-heartbeat",
          assignmentId: "fix",
          cron: "*/10 * * * *",
          prompt: "Continue the same fix and report evidence.",
          maxWakes: 3,
          wakeCount: 1,
        },
        {
          id: "stale-heartbeat",
          assignmentId: "fix",
          dispatchId: "dispatch:old",
          cron: "*/10 * * * *",
          prompt: "Old wake.",
        },
      ],
    },
    capabilities,
  });

  assert.equal(plan.schedules[0]?.nextRunId, "run-schedule:schedule:nightly:1");
  assert.equal(plan.schedules[0]?.status, "scheduled");
  assert.equal(plan.heartbeats[0]?.status, "active");
  assert.equal(
    plan.heartbeats[0]?.dispatchId,
    plan.assignments.find((assignment) => assignment.id === "fix")?.dispatchId,
  );
  assert.equal(plan.heartbeats[1]?.status, "rejected_stale_dispatch");
});

it("marks background assignments and shapes the tool catalog without claiming a security boundary", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      agentProfiles: [
        {
          profileId: "background-implementer",
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          capabilities: ["implementation"],
          visibility: "background",
          toolCatalog: { hiddenTools: ["commander_dispatch"] },
        },
      ],
    },
    capabilities,
  });

  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(fix?.visibility, "background");
  assert.equal(fix?.toolCatalog.mode, "commander_no_dispatch");
  assert.equal(fix?.toolCatalog.securityBoundary, false);
  assert.include(plan.backgroundAssignmentIds, "fix");
  assert.include(fix?.prompt ?? "", "not a security boundary");
  assert.include(fix?.prompt ?? "", "Do not recursively call commander_dispatch");
});

it("creates a retry assignment after failed feedback and merges the prior graph", () => {
  const feedback = [
    {
      assignmentId: "recon",
      status: "failed",
      summary: "The first reproduction used the wrong fixture.",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: "opus",
      changedFiles: ["src/parser.ts"],
      failures: ["fixture mismatch"],
    },
  ];
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback,
      priorGraph: {
        nodes: [{ id: "module:parser", kind: "module", label: "Parser" }],
        edges: [{ from: "module:parser", to: "goal", kind: "informs" }],
      },
    },
    capabilities,
  });

  const retry = plan.assignments.find((assignment) => assignment.id === "recon-retry-1");
  assert.equal(retry?.attempt, 2);
  assert.equal(retry?.supersedes, "recon");
  assert.notEqual(retry?.agent.model, "opus");
  assert.deepEqual(
    CommanderPlanner.readyAssignments(plan, new Set(), 3).map((assignment) => assignment.id),
    ["recon-retry-1"],
  );
  assert.include(
    plan.knowledgeGraph.nodes.map((node) => node.id),
    "module:parser",
  );
  assert.include(retry?.prompt ?? "", "Do not redo covered work:");
  assert.include(retry?.prompt ?? "", "Changed file already covered: src/parser.ts");
  assert.include(
    plan.knowledgeGraph.edges.map((edge) => `${edge.from}->${edge.to}:${edge.kind}`),
    "assignment:recon->file:src/parser.ts:changed",
  );
});

it("rejects self-reported completion without evidence and creates an evidence task", () => {
  const feedback = [
    {
      assignmentId: "recon",
      status: "completed",
      summary: "The parser fails on empty input.",
      tests: ["parser test reproduced the failure"],
    },
    {
      assignmentId: "fix",
      status: "completed",
      summary: "Fixed it.",
    },
  ];
  const plan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test", feedback },
    capabilities,
  });

  assert.equal(CommanderPlanner.acceptedAssignmentIds(plan, feedback).has("fix"), false);
  assert.include(
    plan.assignments.map((assignment) => assignment.id),
    "fix-evidence-1",
  );
  assert.deepEqual(
    CommanderPlanner.readyAssignments(
      plan,
      CommanderPlanner.acceptedAssignmentIds(plan, feedback),
      3,
    ).map((assignment) => assignment.id),
    ["fix-evidence-1"],
  );
});

it("stalls repeated identical errors and does not count waiting for input as stall", () => {
  const repeated = Array.from({ length: 3 }, () => ({
    assignmentId: "recon",
    status: "failed",
    summary: "fixture mismatch",
    failures: ["fixture mismatch"],
  }));
  const stalledPlan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test", feedback: repeated },
    capabilities,
  });
  assert.deepEqual(
    stalledPlan.stalled.map((item) => item.assignmentId),
    ["recon"],
  );
  assert.equal(stalledPlan.stalled[0]?.sameErrorCount, 3);
  assert.notInclude(
    stalledPlan.assignments.map((assignment) => assignment.id),
    "recon-retry-1",
  );
  assert.deepEqual(CommanderPlanner.readyAssignments(stalledPlan, new Set(), 3), []);

  const waitingPlan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        { assignmentId: "recon", status: "needs_input", summary: "Waiting for the fixture name." },
      ],
    },
    capabilities,
  });
  assert.deepEqual(waitingPlan.stalled, []);
  assert.equal(waitingPlan.budget.executionsUsed, 0);
});

it("does not retry an assignment after an external action receipt", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        {
          assignmentId: "recon",
          status: "interrupted",
          summary: "Interrupted after push.",
          externalActions: [{ kind: "git_push", idempotencyKey: "push-1", receipt: "commit-abc" }],
        },
      ],
    },
    capabilities,
  });
  assert.include(plan.stalled[0]?.reason ?? "", "already has receipt");
  assert.notInclude(
    plan.assignments.map((assignment) => assignment.id),
    "recon-retry-1",
  );
});

it("redacts secret-shaped values from plans and knowledge graphs", () => {
  const secret = "sk-testsecret1234567890";
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      context: `Use api_key=${secret} only in the local shell.`,
      feedback: [
        {
          assignmentId: "recon",
          status: "failed",
          summary: `Provider rejected ${secret}`,
          failures: [`token=${secret}`],
        },
      ],
    },
    capabilities,
  });
  const serialized = JSON.stringify(plan);
  assert.notInclude(serialized, secret);
  assert.include(serialized, "[redacted]");
});

it("fails open to rule routing when the tie breaker is broken", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      tieBreaker: {
        providerInstanceId: ProviderInstanceId.make("missing"),
        model: "missing-model",
        confidence: 0.99,
      },
    },
    capabilities,
  });
  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.equal(fix?.agent.driverKind, ProviderDriverKind.make("codex"));
  const routing = plan.decisionRouting.find((item) => item.assignmentId === "fix");
  assert.equal(routing?.source, "fallback");
  assert.notInclude(JSON.stringify(plan.decisionRouting), "Fix the failing parser test");
});

it("keeps context packs isolated between projects", () => {
  const alpha = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      contextPack: {
        repoPath: "/work/alpha",
        branch: "alpha-main",
        allowedScope: ["src/alpha/**"],
        verificationCommands: ["vp test alpha"],
        defaultReviewer: "alpha-reviewer",
      },
    },
    capabilities,
  });
  const beta = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      contextPack: {
        repoPath: "/work/beta",
        branch: "beta-main",
        allowedScope: ["src/beta/**"],
        verificationCommands: ["vp test beta"],
        defaultReviewer: "beta-reviewer",
      },
    },
    capabilities,
  });
  assert.include(alpha.assignments[0]?.prompt ?? "", "/work/alpha");
  assert.include(alpha.assignments[0]?.prompt ?? "", "vp test alpha");
  assert.notInclude(alpha.assignments[0]?.prompt ?? "", "/work/beta");
  assert.include(beta.assignments[0]?.prompt ?? "", "/work/beta");
  assert.notInclude(beta.assignments[0]?.prompt ?? "", "src/alpha");
});

it("does not assign unavailable agents and explains why in the roster", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      agentProfiles: [
        {
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          available: false,
          unavailableReason: "Codex is not logged in.",
          capabilities: ["implementation"],
        },
      ],
    },
    capabilities,
  });
  const fix = plan.assignments.find((assignment) => assignment.id === "fix");
  assert.notEqual(fix?.agent.providerInstanceId, ProviderInstanceId.make("codex"));
  const codex = plan.agentRoster.find((entry) => entry.model === "gpt-5");
  assert.equal(codex?.available, false);
  assert.equal(codex?.unavailableReason, "Codex is not logged in.");
});

it("keeps the commander control surface bounded", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test", dryRun: true },
    capabilities,
  });
  assert.equal(plan.controlSurface.canApprove, false);
  assert.equal(plan.controlSurface.canDelete, false);
  assert.equal(plan.controlSurface.canChangeCredentials, false);
  assert.equal(plan.controlSurface.canChangeSecuritySettings, false);
  assert.equal(plan.controlSurface.dryRunSupported, true);
});

it("caps child approval level at the parent and engine limits", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      approval: {
        requestedLevel: "full-access",
        parentLevel: "approval-required",
        engineCap: "auto",
        levelSource: "parent-thread",
      },
    },
    capabilities,
  });
  assert.equal(plan.approval.effectiveLevel, "approval-required");
  assert.equal(plan.approval.downgraded, true);
  assert.equal(plan.approval.levelSource, "parent-thread");
});

it("rejects playbooks with secret-shaped content and pauses imported routines", () => {
  const rejected = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      playbook: {
        name: "Unsafe",
        promptTemplates: ["Use api_key=sk-testsecret1234567890"],
      },
    },
    capabilities,
  });
  assert.equal(rejected.playbookImport.accepted, false);
  assert.notInclude(JSON.stringify(rejected), "sk-testsecret1234567890");

  const accepted = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      playbook: {
        name: "Parser team",
        roles: ["reviewer"],
        routines: [{ name: "nightly", enabled: true }],
        scripts: [{ name: "setup.sh", content: "echo ok", executable: true }],
      },
    },
    capabilities,
  });
  assert.equal(accepted.playbookImport.accepted, true);
  assert.deepEqual(accepted.playbookImport.routinesPaused, ["nightly"]);
  assert.deepEqual(accepted.playbookImport.scriptsDisabled, ["setup.sh"]);
});

it("creates decision gates, inbox items, and diff feedback assignments", () => {
  const blocked = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        {
          assignmentId: "recon",
          status: "needs_decision",
          summary: "Choose whether to keep the legacy parser fixture.",
        },
      ],
    },
    capabilities,
  });
  assert.equal(blocked.decisionGates[0]?.status, "open");
  assert.equal(blocked.inbox[0]?.status, "needs_decision");
  assert.deepEqual(CommanderPlanner.readyAssignments(blocked, new Set(), 3), []);

  const resolved = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        {
          assignmentId: "recon",
          status: "needs_decision",
          summary: "Choose whether to keep the legacy parser fixture.",
        },
      ],
      decisionResolutions: [
        { gateId: "gate:recon", resolution: "Keep the legacy fixture for this fix." },
      ],
      diffFeedback: [
        {
          assignmentId: "fix",
          file: "src/parser.ts",
          lineStart: 42,
          lineEnd: 48,
          comment: "Empty input still falls through to the legacy branch.",
          severity: "blocking",
        },
      ],
    },
    capabilities,
  });
  assert.equal(resolved.decisionGates[0]?.status, "resolved");
  const diff = resolved.assignments.find((assignment) => assignment.id === "diff-feedback-1");
  assert.include(diff?.prompt ?? "", "src/parser.ts:42-48");
  assert.include(diff?.prompt ?? "", "Empty input still falls through");
  assert.deepEqual(diff?.dependsOn, ["fix"]);
});

it("turns feedback into completed assignments and knowledge graph edges", () => {
  const feedback = [
    {
      assignmentId: "recon",
      status: "completed",
      summary: "The parser fails on empty input.",
      tests: ["parser test reproduced the failure"],
    },
  ];
  const plan = CommanderPlanner.planCommander({
    planInput: { goal: "Fix the failing parser test", feedback },
    capabilities,
  });

  assert.deepEqual(
    CommanderPlanner.readyAssignments(
      plan,
      CommanderPlanner.completedAssignmentIds(feedback),
      3,
    ).map((assignment) => assignment.id),
    ["fix"],
  );
  assert.include(
    plan.knowledgeGraph.edges.map((edge) => `${edge.from}->${edge.to}:${edge.kind}`),
    "feedback:recon:0->assignment:recon:reports_on",
  );
});

it("rejects empty success, routes choices to requester, and reports follow-up guidance", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        { assignmentId: "recon", status: "completed", summary: "  " },
        {
          assignmentId: "fix",
          status: "needs_decision",
          summary: "Keep the legacy fixture?",
          originalRequestId: "req-1",
        },
      ],
      followUps: [
        { assignmentId: "recon", prompt: "Steer.", deliveryMode: "steer" },
        { assignmentId: "ghost", prompt: "Anyone there?", deliveryMode: "interrupt" },
        { assignmentId: "verify", prompt: "Stop.", deliveryMode: "interrupt" },
      ],
    },
    capabilities,
  });
  assert.equal(
    CommanderPlanner.acceptedAssignmentIds(plan, [
      { assignmentId: "recon", status: "completed", summary: "" },
    ]).has("recon"),
    false,
  );
  assert.equal(plan.decisionGates[0]?.routedTo, "requester");
  assert.equal(plan.decisionGates[0]?.originalRequestId, "req-1");
  assert.equal(plan.followUps[0]?.acknowledged, true);
  assert.include(plan.followUps[0]?.guidance ?? "", "current turn");
  assert.equal(plan.followUps[1]?.deliveryOutcome, "rejected_unknown_assignment");
  assert.equal(plan.followUps[1]?.acknowledged, false);
  const replacement = plan.assignments.find((a) => a.id === "verify-followup-1");
  assert.isDefined(replacement);
  assert.notEqual(
    replacement?.dispatchId,
    plan.assignments.find((a) => a.id === "verify")?.dispatchId,
  );
});

it("treats interrupt on a settled assignment as idempotent", () => {
  const plan = CommanderPlanner.planCommander({
    planInput: {
      goal: "Fix the failing parser test",
      feedback: [
        {
          assignmentId: "recon",
          status: "completed",
          summary: "Reproduced.",
          tests: ["parser test failed"],
        },
      ],
      followUps: [{ assignmentId: "recon", prompt: "Stop.", deliveryMode: "interrupt" }],
    },
    capabilities,
  });
  assert.equal(plan.followUps[0]?.deliveryOutcome, "already_settled");
  assert.equal(plan.followUps[0]?.acknowledged, true);
  assert.isUndefined(plan.assignments.find((a) => a.id === "recon-followup-1"));
});
