import type {
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpCommanderAssignment,
  OrchestratorMcpCommanderFeedback,
  OrchestratorMcpCommanderPlanInput,
  OrchestratorMcpCommanderPlanResult,
  OrchestratorMcpCommanderTaskKind,
  OrchestratorMcpProviderCapability,
  OrchestratorMcpTaskRole,
} from "@t3tools/contracts/orchestratorMcp";

import { hasSecretShape, redactCommanderStrings, redactCommanderText } from "./CommanderSecrets.ts";
import { quotaPauseDecision } from "./CommanderKettu.ts";

interface TaskTemplate {
  readonly id: string;
  readonly title: string;
  readonly kind: OrchestratorMcpCommanderTaskKind;
  readonly role: OrchestratorMcpTaskRole;
  readonly attempt?: number;
  readonly supersedes?: string;
  readonly dependsOn: ReadonlyArray<string>;
  readonly objective: string;
  readonly acceptance: ReadonlyArray<string>;
  readonly verification: ReadonlyArray<string>;
}

type CommanderEffort = "low" | "medium" | "high" | "max";

interface AgentCandidate {
  readonly provider: OrchestratorMcpProviderCapability;
  readonly modelId: string;
  readonly modelLabel: string | undefined;
  readonly modelOptions: ReadonlyArray<{
    readonly id: string;
    readonly values: ReadonlyArray<string | boolean>;
  }>;
  readonly profileId?: string;
  readonly profileName?: string;
  readonly profileNotes?: string;
  readonly systemPrompt?: string;
  readonly modeId?: string;
  readonly thinkingOptionId?: string;
  readonly featureValues: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;
  readonly usageReportIds: ReadonlyArray<string>;
  readonly visibility?: "foreground" | "background";
  readonly hiddenTools: ReadonlyArray<string>;
  readonly capabilities: ReadonlyArray<string>;
  readonly disabledKinds: ReadonlyArray<OrchestratorMcpCommanderTaskKind>;
  readonly available: boolean;
  readonly unavailableReason?: string;
  readonly cost?: number;
  readonly latencyMs?: number;
  readonly supportedEfforts: ReadonlyArray<CommanderEffort>;
  readonly effortOptionId?: string;
  readonly load?: number;
  readonly queueDepth?: number;
  readonly quotaRemaining?: number;
  readonly scopes: ReadonlyArray<string>;
}

const EFFORT_ORDER: ReadonlyArray<CommanderEffort> = ["low", "medium", "high", "max"];

const isCommanderEffort = (value: unknown): value is CommanderEffort =>
  typeof value === "string" && EFFORT_ORDER.includes(value as CommanderEffort);

const requestedEffortFor = (
  kind: OrchestratorMcpCommanderTaskKind,
  risk: OrchestratorMcpCommanderPlanInput["risk"],
): CommanderEffort => {
  if (kind === "research" || kind === "design" || kind === "review") {
    return risk === "high" ? "max" : "high";
  }
  if (kind === "implementation" || kind === "integration") {
    return risk === "high" ? "high" : "medium";
  }
  if (kind === "test") return risk === "high" ? "medium" : "low";
  return risk === "high" ? "medium" : "low";
};

const effectiveEffortFor = (candidate: AgentCandidate, requested: CommanderEffort) => {
  if (candidate.supportedEfforts.length === 0) {
    return { effective: requested, downgraded: false, declared: false };
  }
  if (candidate.supportedEfforts.includes(requested)) {
    return { effective: requested, downgraded: false, declared: true };
  }
  const requestedIndex = EFFORT_ORDER.indexOf(requested);
  const lower = [...candidate.supportedEfforts]
    .filter((effort) => EFFORT_ORDER.indexOf(effort) <= requestedIndex)
    .sort((left, right) => EFFORT_ORDER.indexOf(right) - EFFORT_ORDER.indexOf(left))[0];
  return {
    effective: lower ?? candidate.supportedEfforts[0] ?? requested,
    downgraded: true,
    declared: true,
  };
};

const REPORT_FORMAT = [
  "Outcome: completed, blocked, or failed.",
  "Changed files: every file changed, or none.",
  "Verification: commands run and their results, or why they could not run.",
  "Findings: root cause, design decision, or review result that matters next.",
  "Residual risks: anything unfinished, uncertain, or needing the commander.",
] as const;

const includesAny = (text: string, terms: ReadonlyArray<string>) =>
  terms.some((term) => text.includes(term));

function classifyGoal(goal: string): ReadonlyArray<TaskTemplate> {
  const text = goal.toLowerCase();
  if (includesAny(text, ["bug", "fix", "修复", "报错", "失败", "regression", "crash"])) {
    return [
      {
        id: "recon",
        title: "Reproduce and locate the failure",
        kind: "research",
        role: "research",
        dependsOn: [],
        objective:
          "Reproduce the failure, find the smallest failing path, and identify the likely root cause with file-level evidence.",
        acceptance: [
          "The failure is reproduced or the exact blocker to reproduction is named.",
          "The report names the files, symbols, and commands that prove the root-cause hypothesis.",
        ],
        verification: ["Run the narrowest reproduction or test command that shows the failure."],
      },
      {
        id: "fix",
        title: "Implement the smallest correct fix",
        kind: "implementation",
        role: "implementation",
        dependsOn: ["recon"],
        objective:
          "Implement the smallest fix that addresses the root cause without unrelated refactoring.",
        acceptance: [
          "The fix changes only the behavior needed for the reported failure.",
          "Existing behavior outside the failing path is preserved.",
        ],
        verification: ["Run the reproduction command and the targeted tests for the touched area."],
      },
      {
        id: "verify",
        title: "Verify the fix and check regressions",
        kind: "test",
        role: "test",
        dependsOn: ["fix"],
        objective:
          "Verify the fix independently, run targeted regression checks, and report any remaining risk.",
        acceptance: [
          "The original failure no longer reproduces, or the remaining failure is precisely described.",
          "Targeted tests and type checks for touched code pass or failures are explained.",
        ],
        verification: ["Run targeted tests and type checks for the changed files."],
      },
      {
        id: "review",
        title: "Review the fix for hidden regressions",
        kind: "review",
        role: "review",
        dependsOn: ["verify"],
        objective:
          "Review the diff as an independent reviewer and flag correctness, scope, or test gaps.",
        acceptance: [
          "The review either approves the fix or lists concrete blocking findings.",
          "Any non-blocking risk is separated from required changes.",
        ],
        verification: ["Inspect the diff and the verification evidence before approving."],
      },
    ];
  }

  if (includesAny(text, ["refactor", "重构", "cleanup", "整理", "migrate", "迁移"])) {
    return [
      {
        id: "map",
        title: "Map the current structure and constraints",
        kind: "research",
        role: "research",
        dependsOn: [],
        objective:
          "Map the current modules, dependencies, tests, and constraints that the refactor must preserve.",
        acceptance: [
          "The report names the dependency boundaries and behavior that must not change.",
          "The riskiest coupling points are identified with file evidence.",
        ],
        verification: ["Run or identify the baseline tests that pin current behavior."],
      },
      {
        id: "plan",
        title: "Design the refactor sequence",
        kind: "design",
        role: "design",
        dependsOn: ["map"],
        objective:
          "Design a staged refactor sequence with small reversible steps and verification gates.",
        acceptance: [
          "Each step has a clear scope, dependency order, and rollback point.",
          "The plan avoids behavior changes unless the goal explicitly requires them.",
        ],
        verification: ["Check the plan against the mapped constraints and baseline tests."],
      },
      {
        id: "refactor",
        title: "Execute the refactor",
        kind: "implementation",
        role: "implementation",
        dependsOn: ["plan"],
        objective: "Execute the planned refactor in small steps and keep behavior stable.",
        acceptance: [
          "The structure matches the plan or deviations are explained with evidence.",
          "No unrelated behavior or formatting churn is introduced.",
        ],
        verification: ["Run baseline and targeted tests after each material step."],
      },
      {
        id: "verify",
        title: "Verify behavior stayed stable",
        kind: "test",
        role: "test",
        dependsOn: ["refactor"],
        objective: "Verify behavior, tests, and type safety after the refactor.",
        acceptance: [
          "Baseline behavior checks pass or regressions are isolated.",
          "Type checks for touched packages pass or failures are explained.",
        ],
        verification: ["Run targeted tests and type checks for the refactored area."],
      },
      {
        id: "review",
        title: "Review the refactor diff",
        kind: "review",
        role: "review",
        dependsOn: ["verify"],
        objective: "Review the refactor for accidental behavior changes and missed boundaries.",
        acceptance: [
          "The review approves the refactor or lists concrete blocking findings.",
          "Any follow-up cleanup is separated from required fixes.",
        ],
        verification: ["Inspect the diff against the plan and verification evidence."],
      },
    ];
  }

  if (includesAny(text, ["review", "审查", "audit", "审计", "check", "检查"])) {
    return [
      {
        id: "inspect",
        title: "Inspect the target and collect evidence",
        kind: "review",
        role: "review",
        dependsOn: [],
        objective:
          "Inspect the target, collect concrete evidence, and separate confirmed findings from speculation.",
        acceptance: [
          "Every finding cites a file, command, test, or observed behavior.",
          "Unconfirmed concerns are labeled as such.",
        ],
        verification: ["Run read-only checks or targeted tests that support the findings."],
      },
      {
        id: "report",
        title: "Summarize findings and next actions",
        kind: "documentation",
        role: "general",
        dependsOn: ["inspect"],
        objective:
          "Turn the inspection evidence into a concise decision report with prioritized next actions.",
        acceptance: [
          "The report states what is confirmed, what is uncertain, and what to do next.",
          "No finding is stronger than its evidence.",
        ],
        verification: ["Cross-check the report against the inspection evidence."],
      },
    ];
  }

  if (includesAny(text, ["research", "调研", "investigate", "分析", "compare", "对比"])) {
    return [
      {
        id: "gather",
        title: "Gather evidence",
        kind: "research",
        role: "research",
        dependsOn: [],
        objective: "Gather the relevant code, docs, tests, and prior decisions for the goal.",
        acceptance: [
          "The evidence covers the main options or failure modes.",
          "Sources are named precisely enough for the commander to verify them.",
        ],
        verification: ["Check key claims against primary sources or runnable commands."],
      },
      {
        id: "synthesize",
        title: "Synthesize the decision",
        kind: "general",
        role: "general",
        dependsOn: ["gather"],
        objective:
          "Synthesize the evidence into a recommendation, tradeoffs, and the next concrete action.",
        acceptance: [
          "The recommendation follows from the gathered evidence.",
          "Tradeoffs and unknowns are explicit.",
        ],
        verification: ["Re-check the recommendation against the strongest contrary evidence."],
      },
    ];
  }

  if (includesAny(text, ["doc", "文档", "readme", "guide", "说明"])) {
    return [
      {
        id: "outline",
        title: "Outline the document from source facts",
        kind: "design",
        role: "design",
        dependsOn: [],
        objective: "Outline the document from verified source facts and the reader's task.",
        acceptance: [
          "The outline covers the reader's task without inventing unsupported facts.",
          "Source facts are named for verification.",
        ],
        verification: ["Check outline claims against the source code or docs."],
      },
      {
        id: "write",
        title: "Write the document",
        kind: "documentation",
        role: "general",
        dependsOn: ["outline"],
        objective: "Write the document in the project's voice and keep it task-focused.",
        acceptance: [
          "The document answers the reader's task directly.",
          "Examples and commands match the current code.",
        ],
        verification: ["Run docs checks or verify every command and path named in the document."],
      },
      {
        id: "verify",
        title: "Verify the document against the code",
        kind: "review",
        role: "review",
        dependsOn: ["write"],
        objective: "Verify the document against the code and remove stale or unsupported claims.",
        acceptance: [
          "Every material claim is supported by code, tests, or existing docs.",
          "Stale claims are removed or corrected.",
        ],
        verification: ["Spot-check commands, paths, and behavior claims against the code."],
      },
    ];
  }

  return [
    {
      id: "design",
      title: "Design the implementation path",
      kind: "design",
      role: "design",
      dependsOn: [],
      objective:
        "Inspect the relevant code and design the smallest implementation path that satisfies the goal.",
      acceptance: [
        "The design names the files, boundaries, and verification gates for implementation.",
        "Risks and alternatives are explicit where they affect the path.",
      ],
      verification: ["Check the design against existing code, tests, and constraints."],
    },
    {
      id: "implement",
      title: "Implement the goal",
      kind: "implementation",
      role: "implementation",
      dependsOn: ["design"],
      objective: "Implement the designed change with focused scope and runnable verification.",
      acceptance: [
        "The implementation satisfies the goal and the design's acceptance criteria.",
        "Unrelated changes are avoided or justified.",
      ],
      verification: ["Run targeted tests and type checks for touched code."],
    },
    {
      id: "verify",
      title: "Verify the implementation",
      kind: "test",
      role: "test",
      dependsOn: ["implement"],
      objective: "Verify the implementation independently and report regressions or gaps.",
      acceptance: [
        "Targeted tests pass or failures are isolated and explained.",
        "The goal's acceptance criteria are checked one by one.",
      ],
      verification: ["Run the targeted test and type-check commands for the change."],
    },
    {
      id: "review",
      title: "Review and integrate",
      kind: "review",
      role: "review",
      dependsOn: ["verify"],
      objective:
        "Review the final diff, confirm integration readiness, and summarize residual risk.",
      acceptance: [
        "The review approves integration or lists concrete blocking findings.",
        "The final summary names what changed, what was verified, and what remains risky.",
      ],
      verification: ["Inspect the diff and verification evidence before approving."],
    },
  ];
}

function toolCatalogPolicy(
  hiddenTools: ReadonlyArray<string>,
): OrchestratorMcpCommanderAssignment["toolCatalog"] {
  const tools = [...hiddenTools];
  return {
    mode: tools.includes("commander_dispatch")
      ? "commander_no_dispatch"
      : tools.length > 0
        ? "custom"
        : "default",
    hiddenTools: tools,
    securityBoundary: false,
  };
}

function candidates(
  capabilities: OrchestratorMcpCapabilitiesResult,
  profiles: OrchestratorMcpCommanderPlanInput["agentProfiles"],
): ReadonlyArray<AgentCandidate> {
  return capabilities.providers.flatMap((provider) =>
    provider.models.map((model) => {
      const profile = (profiles ?? []).find(
        (item) =>
          item.providerInstanceId === provider.providerInstanceId &&
          (item.model === undefined || item.model === model.id),
      );
      const available = provider.canRunChildTask && profile?.available !== false;
      const effortOption = (model.options ?? []).find(
        (option) =>
          /effort|reasoning|thinking/i.test(option.id) ||
          option.values.some((value) => isCommanderEffort(value)),
      );
      const modelEfforts = (effortOption?.values ?? []).filter(isCommanderEffort);
      const supportedEfforts = [...(profile?.supportedEfforts ?? modelEfforts)];
      return {
        provider,
        modelId: model.id,
        modelLabel: model.label,
        modelOptions: (model.options ?? []).map((option) => ({
          id: option.id,
          values: [...option.values],
        })),
        ...(profile?.profileId === undefined ? {} : { profileId: profile.profileId }),
        ...(profile?.name === undefined ? {} : { profileName: profile.name }),
        ...(profile?.notes === undefined ? {} : { profileNotes: profile.notes }),
        ...(profile?.systemPrompt === undefined ? {} : { systemPrompt: profile.systemPrompt }),
        ...(profile?.modeId === undefined ? {} : { modeId: profile.modeId }),
        ...(profile?.thinkingOptionId === undefined
          ? {}
          : { thinkingOptionId: profile.thinkingOptionId }),
        featureValues: [...(profile?.featureValues ?? [])],
        usageReportIds: [...(profile?.usageReportIds ?? [])],
        ...(profile?.visibility === undefined ? {} : { visibility: profile.visibility }),
        hiddenTools: [...(profile?.toolCatalog?.hiddenTools ?? [])],
        capabilities: [...(profile?.capabilities ?? [])],
        disabledKinds: [...(profile?.disabledKinds ?? [])],
        available,
        ...(available
          ? {}
          : {
              unavailableReason:
                profile?.unavailableReason ??
                (provider.constraints.length > 0
                  ? provider.constraints.join("; ")
                  : "Provider cannot run child tasks."),
            }),
        ...(profile?.cost === undefined ? {} : { cost: profile.cost }),
        ...(profile?.latencyMs === undefined ? {} : { latencyMs: profile.latencyMs }),
        supportedEfforts,
        ...(effortOption === undefined ? {} : { effortOptionId: effortOption.id }),
        ...(profile?.load === undefined ? {} : { load: profile.load }),
        ...(profile?.queueDepth === undefined ? {} : { queueDepth: profile.queueDepth }),
        ...(profile?.quotaRemaining === undefined
          ? {}
          : { quotaRemaining: profile.quotaRemaining }),
        scopes: [...(profile?.scopes ?? [])],
      } satisfies AgentCandidate;
    }),
  );
}

function agentRoster(
  capabilities: OrchestratorMcpCapabilitiesResult,
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["agentRoster"] {
  return candidates(capabilities, planInput.agentProfiles).map((candidate) => {
    const performance = (planInput.agentPerformance ?? []).filter(
      (item) =>
        item.providerInstanceId === candidate.provider.providerInstanceId &&
        item.model === candidate.modelId,
    );
    return {
      ...(candidate.profileId === undefined ? {} : { profileId: candidate.profileId }),
      ...(candidate.profileName === undefined ? {} : { profileName: candidate.profileName }),
      ...(candidate.profileNotes === undefined ? {} : { profileNotes: candidate.profileNotes }),
      ...(candidate.systemPrompt === undefined ? {} : { systemPrompt: candidate.systemPrompt }),
      ...(candidate.modeId === undefined ? {} : { modeId: candidate.modeId }),
      ...(candidate.thinkingOptionId === undefined
        ? {}
        : { thinkingOptionId: candidate.thinkingOptionId }),
      featureValues: [...candidate.featureValues],
      usageReportIds: [...candidate.usageReportIds],
      visibility: candidate.visibility ?? planInput.visibility ?? "foreground",
      toolCatalog: toolCatalogPolicy(candidate.hiddenTools),
      providerInstanceId: candidate.provider.providerInstanceId,
      driverKind: candidate.provider.driverKind,
      displayName: candidate.provider.displayName,
      model: candidate.modelId,
      capabilities: [...candidate.capabilities],
      available: candidate.available,
      ...(candidate.unavailableReason === undefined
        ? {}
        : { unavailableReason: candidate.unavailableReason }),
      ...(candidate.cost === undefined ? {} : { cost: candidate.cost }),
      ...(candidate.latencyMs === undefined ? {} : { latencyMs: candidate.latencyMs }),
      supportedEfforts: [...candidate.supportedEfforts],
      ...(candidate.load === undefined ? {} : { load: candidate.load }),
      ...(candidate.queueDepth === undefined ? {} : { queueDepth: candidate.queueDepth }),
      ...(candidate.quotaRemaining === undefined
        ? {}
        : { quotaRemaining: candidate.quotaRemaining }),
      scopes: [...candidate.scopes],
      successes: performance.reduce((sum, item) => sum + item.successes, 0),
      failures: performance.reduce((sum, item) => sum + item.failures, 0),
      ...(performance.find((item) => item.lastOutcome !== undefined)?.lastOutcome === undefined
        ? {}
        : {
            lastOutcome: performance.find((item) => item.lastOutcome !== undefined)?.lastOutcome,
          }),
    };
  });
}

function discoverySnapshot(
  capabilities: OrchestratorMcpCapabilitiesResult,
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["discovery"] {
  const allCandidates = candidates(capabilities, planInput.agentProfiles);
  return {
    capturedAt: planInput.discoveryCapturedAt ?? "capabilities-snapshot",
    source: planInput.discoverySource ?? "orchestrator_capabilities",
    credentialProbe: false,
    providers: capabilities.providers.map((provider) => ({
      providerInstanceId: provider.providerInstanceId,
      driverKind: provider.driverKind,
      displayName: provider.displayName,
      available: provider.canRunChildTask,
      ...(provider.canRunChildTask
        ? {}
        : {
            unavailableReason:
              provider.constraints.length > 0
                ? provider.constraints.join("; ")
                : "Provider cannot run child tasks.",
          }),
      runtimeModes: [...(provider.runtimeModes ?? [])],
      constraints: [...provider.constraints],
      ...(provider.omittedModels === undefined ? {} : { omittedModels: provider.omittedModels }),
      models: provider.models.map((model) => {
        const candidate = allCandidates.find(
          (item) =>
            item.provider.providerInstanceId === provider.providerInstanceId &&
            item.modelId === model.id,
        );
        return {
          id: model.id,
          ...(model.label === undefined ? {} : { label: model.label }),
          options: (model.options ?? []).map((option) => ({
            id: option.id,
            values: [...option.values],
            ...(option.default === undefined ? {} : { default: option.default }),
          })),
          supportedEfforts: [...(candidate?.supportedEfforts ?? [])],
          usageReportIds: [...(candidate?.usageReportIds ?? [])],
        };
      }),
    })),
  };
}

function workspaceMetadata(planInput: OrchestratorMcpCommanderPlanInput): Record<string, string> {
  const workspace = planInput.workspace;
  const metadata: Record<string, string> = {};
  if (workspace?.issues !== undefined && workspace.issues.length > 0) {
    metadata.issues = workspace.issues.join(",");
  }
  if (workspace?.summary !== undefined) metadata.summary = workspace.summary;
  if (workspace?.notes !== undefined) metadata.notes = workspace.notes;
  for (const [key, value] of Object.entries(workspace?.custom ?? {})) {
    metadata[key] = value;
  }
  return metadata;
}

function workspaceState(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["workspace"] {
  const stalled = stalledAssignments(planInput);
  const openGates = decisionGates(planInput).filter((gate) => gate.status === "open");
  const retainReason =
    planInput.workspace?.archiveOnFinish === false
      ? "archiveOnFinish is disabled for this run."
      : stalled.length > 0
        ? "Run has stalled assignments; retain the workspace for debugging."
        : openGates.length > 0
          ? "Run has open decision gates; retain the workspace until the decision is resolved."
          : undefined;
  return {
    id: planInput.runId ?? "planned",
    metadata: workspaceMetadata(planInput),
    archivePolicy: retainReason === undefined ? "archive_on_completion" : "retain",
    ...(retainReason === undefined ? {} : { retainReason }),
    archived: false,
  };
}

function assignmentWorkspace(
  planInput: OrchestratorMcpCommanderPlanInput,
  template: TaskTemplate,
  isolation: "shared" | "worktree",
): OrchestratorMcpCommanderAssignment["workspace"] {
  const stalled = new Set(stalledAssignments(planInput).map((item) => item.assignmentId));
  const openGates = new Set(
    decisionGates(planInput)
      .filter((gate) => gate.status === "open")
      .map((gate) => gate.assignmentId),
  );
  return {
    id: planInput.runId ?? "planned",
    isolation,
    archivePolicy:
      planInput.workspace?.archiveOnFinish === false ||
      stalled.has(template.id) ||
      openGates.has(template.id)
        ? "retain"
        : "archive_on_completion",
  };
}

function performanceScore(
  kind: OrchestratorMcpCommanderTaskKind,
  candidate: AgentCandidate,
  performance: OrchestratorMcpCommanderPlanInput["agentPerformance"],
  scopeTerms: ReadonlyArray<string>,
): number {
  let score = 0;
  for (const entry of performance ?? []) {
    if (entry.providerInstanceId !== candidate.provider.providerInstanceId) continue;
    if (entry.model !== candidate.modelId) continue;
    if (entry.kind !== undefined && entry.kind !== kind) continue;
    const total = entry.successes + entry.failures;
    if (total > 0) score += Math.round((entry.successes / total) * 24);
    score += Math.min(entry.successes, 5) * 2;
    score -= Math.min(entry.failures, 5) * 4;
    const entryScopes = (entry.scopeTags ?? []).map((tag) => tag.toLowerCase());
    if (entryScopes.some((tag) => scopeTerms.includes(tag))) score += 10;
    if ((entry.failureReasons?.length ?? 0) > 0 && entry.failures > entry.successes) score -= 6;
    if (
      entry.lastOutcome !== undefined &&
      ["failed", "failure", "blocked", "error"].includes(entry.lastOutcome.toLowerCase())
    ) {
      score -= 8;
    }
  }
  return score;
}

function scoreCandidate(
  kind: OrchestratorMcpCommanderTaskKind,
  candidate: AgentCandidate,
  capabilities: OrchestratorMcpCapabilitiesResult,
  performance: OrchestratorMcpCommanderPlanInput["agentPerformance"],
  scopeTerms: ReadonlyArray<string>,
  risk: OrchestratorMcpCommanderPlanInput["risk"],
): number {
  const text =
    `${candidate.provider.driverKind} ${candidate.provider.displayName ?? ""} ${candidate.modelId} ${candidate.modelLabel ?? ""}`.toLowerCase();
  let score = 0;
  if (
    capabilities.inheritedProviderInstanceId === candidate.provider.providerInstanceId &&
    capabilities.inheritedModel === candidate.modelId
  ) {
    score += 4;
  }
  const add = (terms: ReadonlyArray<string>, points: number) => {
    if (includesAny(text, terms)) score += points;
  };
  if (kind === "research" || kind === "design" || kind === "review") {
    add(["opus"], 36);
    add(["gpt-5", "gpt5"], 24);
    add(["sonnet"], 22);
    add(["max", "pro"], 16);
    add(["thinking", "reasoning"], 12);
    add(["claude"], 10);
    add(["codex"], 8);
  } else if (kind === "implementation" || kind === "integration") {
    add(["codex"], 24);
    add(["claude"], 18);
    add(["sonnet"], 18);
    add(["gpt"], 16);
    add(["opus"], 12);
    add(["cursor", "opencode"], 10);
  } else if (kind === "test") {
    add(["codex"], 18);
    add(["haiku", "mini", "flash", "lite"], 14);
    add(["sonnet"], 12);
    add(["claude"], 8);
  } else {
    add(["sonnet"], 12);
    add(["haiku", "mini", "flash", "lite"], 8);
    add(["claude", "codex"], 6);
  }
  const tags = candidate.capabilities.map((tag) => tag.toLowerCase());
  if (tags.includes(kind)) score += 24;
  const relatedTags: Record<OrchestratorMcpCommanderTaskKind, ReadonlyArray<string>> = {
    research: ["reasoning", "debugging", "analysis"],
    design: ["reasoning", "architecture", "planning"],
    implementation: ["coding", "debugging", "patch"],
    test: ["testing", "verification", "debugging"],
    review: ["review", "reasoning", "testing"],
    integration: ["coding", "integration", "testing"],
    documentation: ["writing", "documentation"],
    general: ["general", "coding"],
  };
  if (relatedTags[kind].some((tag) => tags.includes(tag))) score += 12;
  const scopeMatches = candidate.scopes.filter((scope) =>
    scopeTerms.includes(scope.toLowerCase()),
  ).length;
  score += Math.min(20, scopeMatches * 10);
  const profileText =
    `${candidate.profileName ?? ""} ${candidate.profileNotes ?? ""}`.toLowerCase();
  if (profileText.length > 0) {
    if (profileText.includes(kind)) score += 18;
    if (relatedTags[kind].some((tag) => profileText.includes(tag))) score += 10;
    if (scopeTerms.some((term) => term.length > 2 && profileText.includes(term))) score += 6;
  }
  const requestedEffort = requestedEffortFor(kind, risk);
  const effort = effectiveEffortFor(candidate, requestedEffort);
  if (effort.declared && !effort.downgraded) score += 4;
  if (effort.downgraded) score -= 8;
  if (candidate.load !== undefined) score -= Math.min(20, Math.max(0, candidate.load / 5));
  if (candidate.queueDepth !== undefined) score -= Math.min(15, candidate.queueDepth * 3);
  if (candidate.quotaRemaining !== undefined && candidate.quotaRemaining < 10) score -= 12;
  if (candidate.cost !== undefined) score -= Math.min(10, Math.max(0, candidate.cost));
  if (candidate.latencyMs !== undefined) score -= Math.min(10, candidate.latencyMs / 1000);
  return score + performanceScore(kind, candidate, performance, scopeTerms);
}

const hashText = (text: string) => {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
};

const dispatchIdFor = (planInput: OrchestratorMcpCommanderPlanInput, template: TaskTemplate) =>
  `dispatch:${hashText(planInput.runId ?? planInput.goal)}:${template.id}:${template.attempt ?? 1}`;

const heartbeatIntervalMinutesFor = (template: TaskTemplate) =>
  template.kind === "test" || template.kind === "documentation" ? 10 : 5;

const workerContractFor = (template: TaskTemplate) => ({
  completion:
    "Send exactly one completion report for this dispatch. Include outcome, what changed, what was verified, and what remains.",
  ask: "When blocked by a decision, secret, destructive action, or scope expansion, stop and ask the commander instead of guessing.",
  heartbeat: `During long active work, report heartbeat at least every ${heartbeatIntervalMinutesFor(template)} minutes with the current step and blocker, if any.`,
  evidence: [
    "Changed files or an explicit none.",
    "Verification commands and results, or why they could not run.",
    "Concrete evidence for findings: file, test, log, or observed behavior.",
  ],
});

const agentSpecificBrief = (
  template: TaskTemplate,
  agent: OrchestratorMcpCommanderAssignment["agent"],
) => {
  if (template.kind === "implementation" || template.kind === "integration") {
    return "Implementation brief: make the smallest correct patch, keep scope tight, and prove it with targeted verification.";
  }
  if (template.kind === "research" || template.kind === "design") {
    return "Research brief: separate confirmed evidence from speculation, check the strongest contrary evidence, and name the next concrete action.";
  }
  if (template.kind === "review") {
    return "Review brief: inspect the diff independently, cite file and line evidence for blocking findings, and separate required fixes from optional risk.";
  }
  if (template.kind === "test") {
    return "Test brief: run the narrowest meaningful checks first, report exact commands, and isolate regressions from pre-existing failures.";
  }
  return `Agent brief: work as ${agent.driverKind}/${agent.model} on this assignment only and keep the report decision-ready.`;
};

function chooseAgent(input: {
  readonly kind: OrchestratorMcpCommanderTaskKind;
  readonly capabilities: OrchestratorMcpCapabilitiesResult;
  readonly performance: OrchestratorMcpCommanderPlanInput["agentPerformance"];
  readonly profiles: OrchestratorMcpCommanderPlanInput["agentProfiles"];
  readonly tieBreaker: OrchestratorMcpCommanderPlanInput["tieBreaker"];
  readonly contextHash: string;
  readonly scopeTerms: ReadonlyArray<string>;
  readonly risk: OrchestratorMcpCommanderPlanInput["risk"];
  readonly visibility: OrchestratorMcpCommanderPlanInput["visibility"];
  readonly exclude?: { readonly providerInstanceId: string; readonly model: string } | undefined;
}):
  | {
      readonly agent: OrchestratorMcpCommanderAssignment["agent"];
      readonly score: number;
      readonly margin: number;
      readonly source: "rules" | "tie_breaker" | "fallback";
      readonly contextHash: string;
    }
  | undefined {
  const ranked = candidates(input.capabilities, input.profiles)
    .filter((candidate) => candidate.available && !candidate.disabledKinds.includes(input.kind))
    .map((candidate) => ({
      candidate,
      score: scoreCandidate(
        input.kind,
        candidate,
        input.capabilities,
        input.performance,
        input.scopeTerms,
        input.risk,
      ),
    }))
    .sort((left, right) => right.score - left.score);
  const eligible = ranked.filter(
    (entry) =>
      input.exclude === undefined ||
      entry.candidate.provider.providerInstanceId !== input.exclude.providerInstanceId ||
      entry.candidate.modelId !== input.exclude.model,
  );
  const ruleChoice = eligible[0] ?? ranked[0];
  if (ruleChoice === undefined) return undefined;
  const margin = ruleChoice.score - (eligible[1]?.score ?? ruleChoice.score);
  let chosen = ruleChoice;
  let source: "rules" | "tie_breaker" | "fallback" = "rules";
  if (input.tieBreaker !== undefined) {
    const preferred = eligible.find(
      (entry) =>
        (input.tieBreaker?.providerInstanceId === undefined ||
          entry.candidate.provider.providerInstanceId === input.tieBreaker.providerInstanceId) &&
        (input.tieBreaker?.model === undefined ||
          entry.candidate.modelId === input.tieBreaker.model),
    );
    if (
      preferred !== undefined &&
      (input.tieBreaker.confidence ?? 0) >= 0.6 &&
      margin <= 10 &&
      preferred !== ruleChoice
    ) {
      chosen = preferred;
      source = "tie_breaker";
    } else if (preferred === undefined || (input.tieBreaker.confidence ?? 0) < 0.6) {
      source = "fallback";
    }
  }
  const candidate = chosen.candidate;
  const requestedEffort = requestedEffortFor(input.kind, input.risk);
  const effort = effectiveEffortFor(candidate, requestedEffort);
  const loadNote =
    candidate.load === undefined && candidate.queueDepth === undefined
      ? "load not declared"
      : `load ${candidate.load ?? "unknown"}, queue ${candidate.queueDepth ?? 0}`;
  const runtimeModes = candidate.provider.runtimeModes ?? [];
  const requestedModeId = candidate.modeId;
  const effectiveModeId =
    requestedModeId === undefined
      ? undefined
      : runtimeModes.length === 0 || runtimeModes.some((mode) => mode === requestedModeId)
        ? requestedModeId
        : input.capabilities.runtimeMode;
  const modeDowngraded =
    requestedModeId !== undefined &&
    effectiveModeId !== undefined &&
    effectiveModeId !== requestedModeId;
  const thinkingOption =
    candidate.thinkingOptionId === undefined
      ? undefined
      : candidate.modelOptions.find((option) => option.id === candidate.thinkingOptionId);
  const thinkingOptionId =
    thinkingOption !== undefined && thinkingOption.values.includes(effort.effective)
      ? thinkingOption.id
      : candidate.effortOptionId;
  const supportedFeatures = candidate.featureValues.filter((feature) => {
    const option = candidate.modelOptions.find((item) => item.id === feature.id);
    return option !== undefined && option.values.includes(feature.value);
  });
  const optionById = new Map<string, { readonly id: string; readonly value: string | boolean }>();
  for (const feature of supportedFeatures) optionById.set(feature.id, feature);
  if (thinkingOptionId !== undefined) {
    optionById.set(thinkingOptionId, { id: thinkingOptionId, value: effort.effective });
  }
  const options = [...optionById.values()];
  const profileText =
    `${candidate.profileName ?? ""} ${candidate.profileNotes ?? ""}`.toLowerCase();
  const profileMatches =
    candidate.profileId !== undefined &&
    (profileText.includes(input.kind) || candidate.capabilities.includes(input.kind));
  const fallbackReason =
    candidate.profileId === undefined
      ? "No agent profile matched this provider/model; commander used capability and performance scoring."
      : profileMatches
        ? undefined
        : "Selected profile did not declare this task kind in notes or capabilities; commander kept it only because its overall score won.";
  const profileNote =
    candidate.profileId === undefined
      ? "no profile"
      : `profile ${candidate.profileName ?? candidate.profileId}${profileMatches ? " matched" : " fallback"}`;
  return {
    score: chosen.score,
    margin,
    source,
    contextHash: input.contextHash,
    agent: {
      ...(candidate.profileId === undefined ? {} : { profileId: candidate.profileId }),
      ...(candidate.profileName === undefined ? {} : { profileName: candidate.profileName }),
      ...(candidate.profileNotes === undefined ? {} : { profileNotes: candidate.profileNotes }),
      ...(candidate.systemPrompt === undefined ? {} : { systemPrompt: candidate.systemPrompt }),
      ...(requestedModeId === undefined ? {} : { requestedModeId }),
      ...(effectiveModeId === undefined ? {} : { effectiveModeId }),
      ...(requestedModeId === undefined ? {} : { modeDowngraded }),
      ...(thinkingOptionId === undefined ? {} : { thinkingOptionId }),
      featureValues: supportedFeatures,
      usageReportIds: [...candidate.usageReportIds],
      ...(fallbackReason === undefined ? {} : { fallbackReason }),
      visibility: candidate.visibility ?? input.visibility ?? "foreground",
      toolCatalog: toolCatalogPolicy(candidate.hiddenTools),
      providerInstanceId: candidate.provider.providerInstanceId,
      driverKind: candidate.provider.driverKind,
      displayName: candidate.provider.displayName,
      model: candidate.modelId,
      reason: `Score ${chosen.score} for ${input.kind} work from capability tags, scope match, ${profileNote}, ${loadNote}, effort ${requestedEffort}->${effort.effective}${effort.downgraded ? " (host downgrade)" : ""}${modeDowngraded ? `, mode ${requestedModeId}->${effectiveModeId} (host downgrade)` : ""}, and recorded agent performance; routing source ${source}, margin ${margin}.`,
      requestedEffort,
      effectiveEffort: effort.effective,
      effortDowngraded: effort.downgraded,
      ...(options.length === 0 ? {} : { options }),
    },
  };
}

const failedFeedbackByAssignment = (
  feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
) =>
  new Map(
    (feedback ?? [])
      .filter((item) =>
        ["failed", "failure", "blocked", "error", "errored"].includes(item.status.toLowerCase()),
      )
      .map((item) => [item.assignmentId, item]),
  );

const isCompletedStatus = (status: string) =>
  ["completed", "complete", "passed", "pass", "done", "success"].includes(status.toLowerCase());

function evidenceSufficient(
  kind: OrchestratorMcpCommanderTaskKind,
  feedback: OrchestratorMcpCommanderFeedback,
): boolean {
  if (!isCompletedStatus(feedback.status)) return false;
  const hasReceipt = (feedback.externalActions ?? []).some(
    (action) => action.receipt !== undefined && action.receipt.trim().length > 0,
  );
  // Empty success (e.g. every input rejected upstream) is not completion.
  if (feedback.summary.trim().length === 0 && !hasReceipt) return false;
  if (hasReceipt) return true;
  const changed = feedback.changedFiles?.length ?? 0;
  const tests = feedback.tests?.length ?? 0;
  const evidence = feedback.evidence?.length ?? 0;
  if (kind === "implementation" || kind === "integration") {
    return changed > 0 && tests + evidence > 0;
  }
  if (kind === "test") return tests + evidence > 0;
  return changed + tests + evidence > 0;
}

const completedFeedbackByAssignment = (
  feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
) =>
  new Map(
    (feedback ?? [])
      .filter((item) => isCompletedStatus(item.status))
      .map((item) => [item.assignmentId, item]),
  );

const waitingStatuses = new Set([
  "blocked",
  "waiting",
  "needs_input",
  "needs-input",
  "needs_decision",
  "needs-decision",
  "input",
]);
const failedStatuses = new Set(["failed", "failure", "blocked", "error", "errored"]);

const errorSignature = (item: OrchestratorMcpCommanderFeedback) =>
  [...(item.failures ?? []), item.summary]
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 160);

function commanderBudgetState(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["budget"] {
  const budget = {
    maxDispatches: planInput.budget?.maxDispatches ?? 24,
    maxExecutions: planInput.budget?.maxExecutions ?? 24,
    maxWakes: planInput.budget?.maxWakes ?? 24,
    maxSameError: planInput.budget?.maxSameError ?? 3,
  };
  const feedback = planInput.feedback ?? [];
  const executionsUsed = feedback.filter(
    (item) => !waitingStatuses.has(item.status.toLowerCase()),
  ).length;
  const wakesUsed = feedback.length;
  const exhausted = executionsUsed >= budget.maxExecutions || wakesUsed >= budget.maxWakes;
  return {
    ...budget,
    executionsUsed,
    wakesUsed,
    exhausted,
    ...(exhausted
      ? {
          reason:
            executionsUsed >= budget.maxExecutions
              ? `Execution budget exhausted (${executionsUsed}/${budget.maxExecutions}).`
              : `Wake budget exhausted (${wakesUsed}/${budget.maxWakes}).`,
        }
      : {}),
  };
}

function stalledAssignments(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["stalled"] {
  const budget = commanderBudgetState(planInput);
  const byAssignment = new Map<string, Array<OrchestratorMcpCommanderFeedback>>();
  for (const item of planInput.feedback ?? []) {
    const items = byAssignment.get(item.assignmentId) ?? [];
    items.push(item);
    byAssignment.set(item.assignmentId, items);
  }
  const stalled: Array<OrchestratorMcpCommanderPlanResult["stalled"][number]> = [];
  const permissionWaiting = new Set(
    (planInput.pendingPermissions ?? []).map((item) => item.assignmentId),
  );
  for (const [assignmentId, items] of byAssignment) {
    if (permissionWaiting.has(assignmentId)) continue;
    const latest = items[items.length - 1];
    if (latest === undefined || waitingStatuses.has(latest.status.toLowerCase())) continue;
    const externalReceipt = items
      .flatMap((item) => item.externalActions ?? [])
      .find((action) => action.receipt !== undefined);
    if (
      externalReceipt !== undefined &&
      ["failed", "failure", "error", "errored", "interrupted"].includes(latest.status.toLowerCase())
    ) {
      stalled.push({
        assignmentId,
        reason: `External action ${externalReceipt.kind} already has receipt ${externalReceipt.receipt}; not rerunning it.`,
        sameErrorCount: 0,
        waitingForInput: false,
      });
      continue;
    }
    const signature = errorSignature(latest);
    const sameErrorCount = items.filter(
      (item) => failedStatuses.has(item.status.toLowerCase()) && errorSignature(item) === signature,
    ).length;
    if (sameErrorCount >= budget.maxSameError) {
      stalled.push({
        assignmentId,
        reason: `Same error repeated ${sameErrorCount} times; stopping this node instead of retrying.`,
        sameErrorCount,
        waitingForInput: false,
      });
    } else if (budget.exhausted && failedStatuses.has(latest.status.toLowerCase())) {
      stalled.push({
        assignmentId,
        reason: budget.reason ?? "Commander budget exhausted.",
        sameErrorCount,
        waitingForInput: false,
      });
    }
  }
  return stalled;
}

function decisionGates(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["decisionGates"] {
  const resolutions = new Map(
    (planInput.decisionResolutions ?? []).map((item) => [item.gateId, item.resolution]),
  );
  const gates = new Map<string, OrchestratorMcpCommanderPlanResult["decisionGates"][number]>();
  for (const item of planInput.feedback ?? []) {
    if (!waitingStatuses.has(item.status.toLowerCase())) continue;
    const id = `gate:${item.assignmentId}`;
    const resolution = resolutions.get(id);
    gates.set(id, {
      id,
      assignmentId: item.assignmentId,
      question: `需要你决定：${item.summary}`,
      options: ["按 commander 默认方案继续", "停止这个 assignment", "重新规划这一支"],
      status: resolution === undefined ? "open" : "resolved",
      ...(resolution === undefined ? {} : { resolution }),
      routedTo: "requester" as const,
      ...(item.originalRequestId === undefined
        ? {}
        : { originalRequestId: item.originalRequestId }),
    });
  }
  for (const item of stalledAssignments(planInput)) {
    if (!item.waitingForInput) continue;
    const id = `gate:${item.assignmentId}`;
    if (gates.has(id)) continue;
    const resolution = resolutions.get(id);
    gates.set(id, {
      id,
      assignmentId: item.assignmentId,
      question: `需要你决定：${item.reason}`,
      options: ["按 commander 默认方案继续", "停止这个 assignment", "重新规划这一支"],
      status: resolution === undefined ? "open" : "resolved",
      ...(resolution === undefined ? {} : { resolution }),
    });
  }
  return [...gates.values()];
}

function followUpStates(
  planInput: OrchestratorMcpCommanderPlanInput,
  assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>,
): OrchestratorMcpCommanderPlanResult["followUps"] {
  const byId = new Map(assignments.map((assignment) => [assignment.id, assignment]));
  const settled = new Set(
    (planInput.feedback ?? [])
      .filter((item) =>
        [
          "completed",
          "complete",
          "passed",
          "pass",
          "done",
          "success",
          "failed",
          "failure",
          "error",
          "errored",
        ].includes(item.status.toLowerCase()),
      )
      .map((item) => item.assignmentId),
  );
  const guidanceFor = (outcome: string) =>
    outcome === "queued"
      ? "Queued for the worker's next turn; no action needed unless it stalls."
      : outcome === "steered"
        ? "Delivered into the current turn; wait for the worker's next report before steering again."
        : outcome === "interrupted"
          ? "Worker stopped; a fresh dispatch watermark starts with the follow-up assignment, prior evidence is not inherited."
          : outcome === "restarted"
            ? "Worker restarted under a fresh dispatch watermark; prior evidence is not inherited."
            : outcome === "already_settled"
              ? "Assignment already settled; stop is idempotent and changed nothing. Review its report instead."
              : outcome === "rejected_unknown_assignment"
                ? "No such assignment in this run; the reply was dropped. Check the assignment id and run."
                : "Stale dispatch; the reply was dropped. Re-plan from the current dispatch id.";
  const states: Array<OrchestratorMcpCommanderPlanResult["followUps"][number]> = [];
  for (const item of planInput.followUps ?? []) {
    const assignment = byId.get(item.assignmentId);
    const deliveryMode = item.deliveryMode ?? "queue";
    if (assignment === undefined) {
      states.push({
        assignmentId: item.assignmentId,
        dispatchId: item.dispatchId ?? "unknown",
        deliveryMode,
        deliveryOutcome: "rejected_unknown_assignment",
        prompt: item.prompt,
        acknowledged: false,
        guidance: guidanceFor("rejected_unknown_assignment"),
      });
      continue;
    }
    if (item.dispatchId !== undefined && item.dispatchId !== assignment.dispatchId) {
      states.push({
        assignmentId: item.assignmentId,
        dispatchId: item.dispatchId,
        deliveryMode,
        deliveryOutcome: "rejected_stale_dispatch",
        prompt: item.prompt,
        acknowledged: false,
        guidance: guidanceFor("rejected_stale_dispatch"),
      });
      continue;
    }
    if (
      (deliveryMode === "interrupt" || deliveryMode === "restart") &&
      settled.has(item.assignmentId)
    ) {
      states.push({
        assignmentId: item.assignmentId,
        dispatchId: assignment.dispatchId,
        deliveryMode,
        deliveryOutcome: "already_settled",
        prompt: item.prompt,
        acknowledged: true,
        guidance: guidanceFor("already_settled"),
      });
      continue;
    }
    const replacement = byId.get(`${item.assignmentId}-followup-1`);
    const deliveryOutcome =
      deliveryMode === "queue"
        ? ("queued" as const)
        : deliveryMode === "steer"
          ? ("steered" as const)
          : deliveryMode === "interrupt"
            ? ("interrupted" as const)
            : ("restarted" as const);
    states.push({
      assignmentId: item.assignmentId,
      dispatchId:
        (deliveryMode === "interrupt" || deliveryMode === "restart") && replacement !== undefined
          ? replacement.dispatchId
          : assignment.dispatchId,
      deliveryMode,
      deliveryOutcome,
      prompt: item.prompt,
      acknowledged: true,
      guidance: guidanceFor(deliveryOutcome),
      ...((deliveryMode === "interrupt" || deliveryMode === "restart") && replacement !== undefined
        ? { supersedes: item.assignmentId }
        : {}),
    });
  }
  return states;
}

function pendingPermissionStates(
  planInput: OrchestratorMcpCommanderPlanInput,
  assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>,
  approval: OrchestratorMcpCommanderPlanResult["approval"],
): OrchestratorMcpCommanderPlanResult["pendingPermissions"] {
  const byId = new Map(assignments.map((assignment) => [assignment.id, assignment]));
  return (planInput.pendingPermissions ?? []).flatMap((item) => {
    const assignment = byId.get(item.assignmentId);
    if (assignment === undefined) return [];
    const effectiveLevel = item.effectiveLevel ?? approval.effectiveLevel;
    return [
      {
        assignmentId: item.assignmentId,
        dispatchId: item.dispatchId ?? assignment.dispatchId,
        requestedLevel: item.requestedLevel,
        effectiveLevel,
        reason: item.reason,
        ...(item.expiresAt === undefined ? {} : { expiresAt: item.expiresAt }),
        status:
          runtimeRank[item.requestedLevel] > runtimeRank[effectiveLevel]
            ? ("above_cap" as const)
            : ("waiting" as const),
      },
    ];
  });
}

function scheduleStates(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["schedules"] {
  return (planInput.schedules ?? []).map((item) => {
    const enabled = item.enabled ?? true;
    return {
      id: item.id,
      cron: item.cron,
      enabled,
      nextRunId: `${planInput.runId ?? "planned"}:schedule:${item.id}:1`,
      status:
        item.maxRuns !== undefined && item.maxRuns <= 0
          ? ("exhausted" as const)
          : !enabled
            ? ("disabled" as const)
            : item.quota !== undefined &&
                quotaPauseDecision(
                  {
                    usedPercent: item.quota.usedPercent,
                    resetsAt: item.quota.resetsAt ?? null,
                    readAt: item.quota.readAt,
                  },
                  planInput.discoveryCapturedAt === undefined
                    ? Date.parse(item.quota.readAt)
                    : Date.parse(planInput.discoveryCapturedAt),
                ).pause
              ? ("paused_quota" as const)
              : ("scheduled" as const),
      archiveOnFinish: item.archiveOnFinish ?? true,
    };
  });
}

function heartbeatStates(
  planInput: OrchestratorMcpCommanderPlanInput,
  assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>,
): OrchestratorMcpCommanderPlanResult["heartbeats"] {
  const byId = new Map(assignments.map((assignment) => [assignment.id, assignment]));
  const states: Array<OrchestratorMcpCommanderPlanResult["heartbeats"][number]> = [];
  for (const item of planInput.heartbeats ?? []) {
    const assignment = byId.get(item.assignmentId);
    if (assignment === undefined) continue;
    const maxWakes = item.maxWakes ?? 12;
    const wakeCount = item.wakeCount ?? 0;
    const status =
      item.dispatchId !== undefined && item.dispatchId !== assignment.dispatchId
        ? ("rejected_stale_dispatch" as const)
        : wakeCount >= maxWakes
          ? ("exhausted" as const)
          : item.expiresAt !== undefined &&
              planInput.discoveryCapturedAt !== undefined &&
              item.expiresAt <= planInput.discoveryCapturedAt
            ? ("expired" as const)
            : ("active" as const);
    states.push({
      id: item.id,
      assignmentId: item.assignmentId,
      dispatchId: item.dispatchId ?? assignment.dispatchId,
      cron: item.cron,
      prompt: item.prompt,
      status,
      ...(item.expiresAt === undefined ? {} : { expiresAt: item.expiresAt }),
      maxWakes,
      wakeCount,
    });
  }
  return states;
}

function commanderInbox(input: {
  readonly planInput: OrchestratorMcpCommanderPlanInput;
  readonly assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>;
  readonly gates: OrchestratorMcpCommanderPlanResult["decisionGates"];
  readonly stalled: OrchestratorMcpCommanderPlanResult["stalled"];
  readonly approval: OrchestratorMcpCommanderPlanResult["approval"];
}): OrchestratorMcpCommanderPlanResult["inbox"] {
  const inbox: Array<OrchestratorMcpCommanderPlanResult["inbox"][number]> = [];
  for (const gate of input.gates) {
    if (gate.status !== "open") continue;
    inbox.push({
      assignmentId: gate.assignmentId,
      status: "needs_decision",
      question: gate.question,
      options: [...gate.options],
      impact: "决定前，这个 assignment 和依赖它的后续工作不会继续派发。",
      defaultAction: "按 commander 默认方案继续",
    });
  }
  for (const permission of pendingPermissionStates(
    input.planInput,
    input.assignments,
    input.approval,
  )) {
    inbox.push({
      assignmentId: permission.assignmentId,
      status: "permission_waiting",
      question: `这个 assignment 正在等待权限：${permission.reason}`,
      options: ["等待用户批准", "按更低权限继续", "停止这一支"],
      impact: "权限等待不计入停滞；批准前，这个 assignment 不会继续派发。",
      defaultAction:
        permission.status === "above_cap" ? "等待用户批准，不能自动批准" : "等待宿主批准",
    });
  }
  const kindById = new Map(input.assignments.map((assignment) => [assignment.id, assignment.kind]));
  for (const item of input.planInput.feedback ?? []) {
    const kind = kindById.get(item.assignmentId);
    if (kind === undefined || !isCompletedStatus(item.status)) continue;
    if (evidenceSufficient(kind, item)) continue;
    inbox.push({
      assignmentId: item.assignmentId,
      status: "needs_evidence",
      question: "这个 assignment 自报完成，但证据还不够。先补证据，不要直接验收。",
      options: ["补齐 diff/测试证据", "重新派发验证", "停止验收"],
      impact: "证据补齐前，下游 assignment 不会被当作已完成依赖。",
      defaultAction: "补齐 diff/测试证据",
    });
  }
  for (const item of input.stalled) {
    inbox.push({
      assignmentId: item.assignmentId,
      status: "stalled",
      question: `这个 assignment 已停滞：${item.reason}`,
      options: ["换代理重试", "缩小范围后重试", "停止这一支"],
      impact: "停滞节点不会继续自动重试，避免重复烧预算。",
      defaultAction: "缩小范围后重试",
    });
  }
  const accepted = acceptedAssignmentIds(
    { assignments: input.assignments } as OrchestratorMcpCommanderPlanResult,
    input.planInput.feedback,
  );
  for (const assignment of input.assignments) {
    if (assignment.kind !== "review") continue;
    if (!assignment.dependsOn.every((dependency) => accepted.has(dependency))) continue;
    inbox.push({
      assignmentId: assignment.id,
      status: "ready_for_review",
      question: "前置工作已有证据，可以进入审查。",
      options: ["开始审查", "先补更多证据", "停止这一支"],
      impact: "审查会基于已验收证据判断是否可集成。",
      defaultAction: "开始审查",
    });
  }
  return inbox;
}

function templatesWithRetries(
  planInput: OrchestratorMcpCommanderPlanInput,
): ReadonlyArray<TaskTemplate> {
  const base = classifyGoal(planInput.goal);
  const failed = failedFeedbackByAssignment(planInput.feedback);
  const completed = completedFeedbackByAssignment(planInput.feedback);
  const stalled = new Set(stalledAssignments(planInput).map((item) => item.assignmentId));
  const retryIdByOriginal = new Map<string, string>();
  const retries: Array<TaskTemplate> = [];
  for (const template of base) {
    const completedFeedback = completed.get(template.id);
    if (completedFeedback !== undefined && !evidenceSufficient(template.kind, completedFeedback)) {
      const evidenceId = `${template.id}-evidence-1`;
      retryIdByOriginal.set(template.id, evidenceId);
      retries.push({
        id: evidenceId,
        title: `Collect evidence for: ${template.title}`,
        kind: "test",
        role: "test",
        attempt: 2,
        supersedes: template.id,
        dependsOn: [...template.dependsOn],
        objective:
          "The previous attempt reported completion without enough observed evidence. Collect only the missing diff, changed-file, test, or tool evidence for the uncovered scope; do not redo work that evidence already covers.",
        acceptance: [
          "The report names the observed diff or changed files for the claimed work.",
          "The report names test commands and results, or the exact blocker to running them.",
          "Only uncovered scope is reworked; covered work is not repeated.",
        ],
        verification: ["Run the narrowest tests or checks that prove the claimed completion."],
      });
      continue;
    }
    const feedback = failed.get(template.id);
    if (feedback === undefined || stalled.has(template.id)) continue;
    const retryId = `${template.id}-retry-1`;
    retryIdByOriginal.set(template.id, retryId);
    retries.push({
      ...template,
      id: retryId,
      title: `Retry: ${template.title}`,
      attempt: 2,
      supersedes: template.id,
      objective: `${template.objective} The previous attempt failed: ${feedback.summary} Change the approach, address the failure directly, and do not repeat the same failing path.`,
      acceptance: [
        ...template.acceptance,
        "The retry explains what changed from the failed attempt and why the failure should not recur.",
      ],
    });
  }
  const rewritten = base.map((template) => ({
    ...template,
    dependsOn: template.dependsOn.map(
      (dependency) => retryIdByOriginal.get(dependency) ?? dependency,
    ),
  }));
  const baseIds = new Set(base.map((template) => template.id));
  const followUpTemplates = (planInput.followUps ?? []).flatMap((item) => {
    if (item.deliveryMode !== "interrupt" && item.deliveryMode !== "restart") return [];
    const template = base.find((candidate) => candidate.id === item.assignmentId);
    if (template === undefined || retryIdByOriginal.has(template.id)) return [];
    // Stop/interrupt on an already-settled assignment is idempotent: no replacement dispatch.
    if (completed.has(template.id) || failed.has(template.id)) return [];
    const followUpId = `${template.id}-followup-1`;
    retryIdByOriginal.set(template.id, followUpId);
    return [
      {
        ...template,
        id: followUpId,
        title: `Follow-up: ${template.title}`,
        attempt: 2,
        supersedes: template.id,
        objective: `${template.objective} Commander follow-up (${item.deliveryMode}): ${item.prompt} The previous dispatch is superseded; do not inherit its evidence coverage.`,
        acceptance: [
          ...template.acceptance,
          "The follow-up prompt is addressed with fresh evidence for the new dispatch.",
        ],
      } satisfies TaskTemplate,
    ];
  });
  const diffTemplates = (planInput.diffFeedback ?? []).map((item, index) => {
    const lineRange =
      item.lineStart === undefined
        ? item.file
        : `${item.file}:${item.lineStart}${item.lineEnd === undefined ? "" : `-${item.lineEnd}`}`;
    return {
      id: `diff-feedback-${index + 1}`,
      title: `Fix diff feedback in ${lineRange}`,
      kind: item.severity === "non_blocking" ? ("review" as const) : ("implementation" as const),
      role: item.severity === "non_blocking" ? ("review" as const) : ("implementation" as const),
      dependsOn:
        item.assignmentId !== undefined && baseIds.has(item.assignmentId)
          ? [retryIdByOriginal.get(item.assignmentId) ?? item.assignmentId]
          : [],
      objective: `Address this diff feedback only in ${lineRange}: ${item.comment} Keep the change scoped to the named file and line range unless evidence shows the root cause is adjacent.`,
      acceptance: [
        `The feedback in ${lineRange} is addressed or proven not applicable with evidence.`,
        "No unrelated files or behavior are changed.",
      ],
      verification: ["Run targeted tests or checks for the named file and line range."],
    } satisfies TaskTemplate;
  });
  const rewrittenFollowUps = rewritten.map((template) => ({
    ...template,
    dependsOn: template.dependsOn.map(
      (dependency) => retryIdByOriginal.get(dependency) ?? dependency,
    ),
  }));
  return [...rewrittenFollowUps, ...retries, ...followUpTemplates, ...diffTemplates];
}

function bulletList(items: ReadonlyArray<string>): string {
  return items.map((item) => `- ${item}`).join("\n");
}

function buildPrompt(input: {
  readonly planInput: OrchestratorMcpCommanderPlanInput;
  readonly template: TaskTemplate;
  readonly agent: OrchestratorMcpCommanderAssignment["agent"];
}): string {
  const knowledge = (input.planInput.knowledge ?? []).slice(0, 8);
  const feedback = (input.planInput.feedback ?? []).slice(0, 8);
  const dispatchId = dispatchIdFor(input.planInput, input.template);
  const contract = workerContractFor(input.template);
  const sections = [
    "You are a delegated coding agent working for a local commander. Work only on this assignment.",
    `Run: ${input.planInput.runId ?? "planned"}\nAssignment ID: ${input.template.id}\nDispatch ID: ${dispatchId}`,
    `Goal:\n${input.planInput.goal}`,
    `Assignment: ${input.template.title}\n${input.template.objective}`,
    `Assigned agent: ${input.agent.driverKind}/${input.agent.model}. ${input.agent.reason}`,
    ...(input.agent.systemPrompt === undefined
      ? []
      : [`Profile system prompt:\n${input.agent.systemPrompt}`]),
    ...(input.agent.profileNotes === undefined
      ? []
      : [`Profile selection notes:\n${input.agent.profileNotes}`]),
    agentSpecificBrief(input.template, input.agent),
    `Visibility: ${input.agent.visibility}. Tool catalog shaping: hidden tools ${input.agent.toolCatalog.hiddenTools.length === 0 ? "none" : input.agent.toolCatalog.hiddenTools.join(", ")}. This is catalog shaping only, not a security boundary.${input.agent.toolCatalog.hiddenTools.includes("commander_dispatch") ? " Do not recursively call commander_dispatch." : ""}`,
    `Worker contract:\n- Completion: ${contract.completion}\n- Ask: ${contract.ask}\n- Heartbeat: ${contract.heartbeat}\n- Evidence:\n${bulletList(contract.evidence)}`,
  ];
  if (input.planInput.context !== undefined) {
    sections.push(`Context:\n${input.planInput.context}`);
  }
  const pack = input.planInput.contextPack;
  if (pack !== undefined) {
    const lines = [
      pack.repoPath === undefined ? undefined : `Working folder: ${pack.repoPath}`,
      pack.branch === undefined ? undefined : `Branch: ${pack.branch}`,
      pack.worktree === undefined ? undefined : `Worktree: ${pack.worktree ? "yes" : "no"}`,
      pack.instructions === undefined ? undefined : `Project instructions: ${pack.instructions}`,
      pack.allowedScope === undefined || pack.allowedScope.length === 0
        ? undefined
        : `Allowed scope:\n${bulletList(pack.allowedScope)}`,
      pack.verificationCommands === undefined || pack.verificationCommands.length === 0
        ? undefined
        : `Verification commands:\n${bulletList(pack.verificationCommands)}`,
      pack.defaultReviewer === undefined ? undefined : `Default reviewer: ${pack.defaultReviewer}`,
      pack.agentRoster === undefined || pack.agentRoster.length === 0
        ? undefined
        : `Agent roster: ${pack.agentRoster.join(", ")}`,
    ].filter((line): line is string => line !== undefined);
    if (lines.length > 0) sections.push(`Context pack:\n${lines.join("\n")}`);
  }
  const metadata = workspaceMetadata(input.planInput);
  if (Object.keys(metadata).length > 0) {
    sections.push(
      `Workspace metadata:\n${bulletList(
        Object.entries(metadata).map(([key, value]) => `${key}: ${value}`),
      )}`,
    );
  }
  if (knowledge.length > 0) {
    sections.push(
      `Knowledge graph hints:\n${bulletList(
        knowledge.map((item) =>
          item.detail === undefined
            ? `${item.kind}: ${item.label}`
            : `${item.kind}: ${item.label}: ${item.detail}`,
        ),
      )}`,
    );
  }
  if (feedback.length > 0) {
    sections.push(
      `Prior feedback to use:\n${bulletList(
        feedback.map((item) => `${item.assignmentId} (${item.status}): ${item.summary}`),
      )}`,
    );
  }
  if (input.template.supersedes !== undefined) {
    const failed = feedback.find((item) => item.assignmentId === input.template.supersedes);
    if (failed !== undefined) {
      const covered = [
        ...(failed.changedFiles ?? []).map((file) => `Changed file already covered: ${file}`),
        ...(failed.tests ?? []).map((test) => `Test already covered: ${test}`),
        ...(failed.evidence ?? []).map((item) => `Evidence already covered: ${item}`),
      ];
      sections.push(
        `Retry context:\nPrevious assignment ${failed.assignmentId} ended as ${failed.status}: ${failed.summary}`,
      );
      if (covered.length > 0) {
        sections.push(
          `Do not redo covered work:\n${bulletList(covered)}\nOnly fill the uncovered scope or fix the named failure.`,
        );
      }
    }
  }
  if (input.planInput.playbook !== undefined) {
    const preview = playbookImport(input.planInput).preview;
    if (preview.length > 0) sections.push(`Playbook preview:\n${bulletList(preview)}`);
  }
  if (input.planInput.constraints !== undefined) {
    sections.push(`Constraints:\n${input.planInput.constraints}`);
  }
  sections.push(
    `Acceptance criteria:\n${bulletList(input.template.acceptance)}`,
    `Verification:\n${bulletList(input.template.verification)}`,
    `Report format:\n${bulletList(REPORT_FORMAT)}`,
    "Stop and report blocked when the assignment needs a decision, secret, destructive action, or scope expansion that the commander did not authorize.",
  );
  return sections.join("\n\n");
}

function wavesFor(assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>) {
  const remaining = new Map(assignments.map((assignment) => [assignment.id, assignment]));
  const done = new Set<string>();
  const waves: Array<ReadonlyArray<string>> = [];
  while (remaining.size > 0) {
    const wave = [...remaining.values()]
      .filter((assignment) => assignment.dependsOn.every((dependency) => done.has(dependency)))
      .map((assignment) => assignment.id);
    if (wave.length === 0) {
      waves.push([...remaining.keys()]);
      break;
    }
    waves.push(wave);
    for (const id of wave) {
      done.add(id);
      remaining.delete(id);
    }
  }
  return waves;
}

export function completedAssignmentIds(
  feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
): ReadonlySet<string> {
  return new Set(
    (feedback ?? [])
      .filter(
        (item) =>
          isCompletedStatus(item.status) &&
          (item.changedFiles?.length ?? 0) +
            (item.tests?.length ?? 0) +
            (item.evidence?.length ?? 0) >
            0,
      )
      .map((item) => item.assignmentId),
  );
}

export function acceptedAssignmentIds(
  plan: OrchestratorMcpCommanderPlanResult,
  feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
): ReadonlySet<string> {
  const kindById = new Map(plan.assignments.map((assignment) => [assignment.id, assignment.kind]));
  return new Set(
    (feedback ?? [])
      .filter((item) => {
        const kind = kindById.get(item.assignmentId);
        return kind !== undefined && evidenceSufficient(kind, item);
      })
      .map((item) => item.assignmentId),
  );
}

export function readyAssignments(
  plan: OrchestratorMcpCommanderPlanResult,
  completed: ReadonlySet<string>,
  maxParallel: number | undefined,
): ReadonlyArray<OrchestratorMcpCommanderAssignment> {
  const limit = Math.min(8, Math.max(1, maxParallel ?? 3));
  if (plan.budget.exhausted) return [];
  const superseded = new Set(
    plan.assignments.flatMap((assignment) =>
      assignment.supersedes === undefined ? [] : [assignment.supersedes],
    ),
  );
  const stalled = new Set(plan.stalled.map((item) => item.assignmentId));
  const openGates = new Set(
    plan.decisionGates.filter((gate) => gate.status === "open").map((gate) => gate.assignmentId),
  );
  const permissionWaiting = new Set(plan.pendingPermissions.map((item) => item.assignmentId));
  return plan.assignments
    .filter(
      (assignment) =>
        !completed.has(assignment.id) &&
        !superseded.has(assignment.id) &&
        !stalled.has(assignment.id) &&
        !openGates.has(assignment.id) &&
        !permissionWaiting.has(assignment.id),
    )
    .filter((assignment) => assignment.dependsOn.every((dependency) => completed.has(dependency)))
    .slice(0, limit);
}

const runtimeRank = {
  "approval-required": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
} as const;

function approvalState(
  planInput: OrchestratorMcpCommanderPlanInput,
  capabilities: OrchestratorMcpCapabilitiesResult,
): OrchestratorMcpCommanderPlanResult["approval"] {
  const requestedLevel = planInput.approval?.requestedLevel ?? capabilities.runtimeMode;
  const parentLevel = planInput.approval?.parentLevel ?? capabilities.runtimeMode;
  const engineCap = planInput.approval?.engineCap ?? "full-access";
  const levels = [requestedLevel, parentLevel, engineCap];
  const effectiveLevel = levels.reduce((lowest, level) =>
    runtimeRank[level] < runtimeRank[lowest] ? level : lowest,
  );
  const downgraded = effectiveLevel !== requestedLevel;
  return {
    requestedLevel,
    effectiveLevel,
    levelSource: planInput.approval?.levelSource ?? "inherited",
    engineCap,
    downgraded,
    reason: downgraded
      ? `Requested ${requestedLevel} exceeds the parent or engine cap; using ${effectiveLevel}.`
      : `Requested ${requestedLevel} is within the parent and engine caps.`,
  };
}

function playbookImport(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanResult["playbookImport"] {
  const playbook = planInput.playbook;
  if (playbook === undefined) {
    return {
      accepted: true,
      rejectedReasons: [],
      preview: [],
      routinesPaused: [],
      scriptsDisabled: [],
    };
  }
  const texts = [
    playbook.name,
    ...(playbook.roles ?? []),
    ...(playbook.promptTemplates ?? []),
    ...(playbook.verificationCommands ?? []),
    ...(playbook.routines ?? []).map((routine) => routine.name),
    ...(playbook.scripts ?? []).flatMap((script) => [script.name, script.content ?? ""]),
  ];
  const rejectedReasons = texts.some(hasSecretShape)
    ? ["Playbook contains secret-shaped content; import rejected."]
    : [];
  const accepted = rejectedReasons.length === 0;
  return {
    accepted,
    rejectedReasons,
    preview: accepted
      ? [
          `Playbook: ${redactCommanderText(playbook.name)}`,
          ...(playbook.roles ?? []).map((role) => `Role: ${redactCommanderText(role)}`),
          ...(playbook.promptTemplates ?? []).map(
            (template) => `Prompt template: ${redactCommanderText(template)}`,
          ),
          ...(playbook.verificationCommands ?? []).map(
            (command) => `Verification: ${redactCommanderText(command)}`,
          ),
        ]
      : [],
    routinesPaused: (playbook.routines ?? []).map((routine) => redactCommanderText(routine.name)),
    scriptsDisabled: (playbook.scripts ?? []).map((script) => redactCommanderText(script.name)),
  };
}

function sanitizePlanInput(
  planInput: OrchestratorMcpCommanderPlanInput,
): OrchestratorMcpCommanderPlanInput {
  const importState = playbookImport(planInput);
  return {
    ...planInput,
    ...(planInput.playbook === undefined || !importState.accepted
      ? { playbook: undefined }
      : {
          playbook: {
            name: redactCommanderText(planInput.playbook.name),
            roles: [...redactCommanderStrings(planInput.playbook.roles)],
            promptTemplates: [...redactCommanderStrings(planInput.playbook.promptTemplates)],
            verificationCommands: [
              ...redactCommanderStrings(planInput.playbook.verificationCommands),
            ],
            routines: (planInput.playbook.routines ?? []).map((routine) => ({
              name: redactCommanderText(routine.name),
              enabled: false,
            })),
            scripts: (planInput.playbook.scripts ?? []).map((script) => ({
              name: redactCommanderText(script.name),
              executable: false,
            })),
          },
        }),
    ...(planInput.discoveryCapturedAt === undefined
      ? {}
      : { discoveryCapturedAt: redactCommanderText(planInput.discoveryCapturedAt) }),
    ...(planInput.discoverySource === undefined
      ? {}
      : { discoverySource: redactCommanderText(planInput.discoverySource) }),
    goal: redactCommanderText(planInput.goal),
    ...(planInput.context === undefined ? {} : { context: redactCommanderText(planInput.context) }),
    ...(planInput.constraints === undefined
      ? {}
      : { constraints: redactCommanderText(planInput.constraints) }),
    feedback: (planInput.feedback ?? []).map((item) => ({
      ...item,
      summary: redactCommanderText(item.summary),
      changedFiles: [...redactCommanderStrings(item.changedFiles)],
      tests: [...redactCommanderStrings(item.tests)],
      evidence: [...redactCommanderStrings(item.evidence)],
      failures: [...redactCommanderStrings(item.failures)],
      externalActions: (item.externalActions ?? []).map((action) => ({
        ...action,
        ...(action.receipt === undefined ? {} : { receipt: redactCommanderText(action.receipt) }),
      })),
    })),
    ...(planInput.workspace === undefined
      ? {}
      : {
          workspace: {
            issues: [...redactCommanderStrings(planInput.workspace.issues)],
            ...(planInput.workspace.summary === undefined
              ? {}
              : { summary: redactCommanderText(planInput.workspace.summary) }),
            ...(planInput.workspace.notes === undefined
              ? {}
              : { notes: redactCommanderText(planInput.workspace.notes) }),
            custom: Object.fromEntries(
              Object.entries(planInput.workspace.custom ?? {}).map(([key, value]) => [
                redactCommanderText(key),
                redactCommanderText(value),
              ]),
            ),
            ...(planInput.workspace.archiveOnFinish === undefined
              ? {}
              : { archiveOnFinish: planInput.workspace.archiveOnFinish }),
          },
        }),
    agentProfiles: (planInput.agentProfiles ?? []).map((profile) => ({
      ...profile,
      ...(profile.profileId === undefined
        ? {}
        : { profileId: redactCommanderText(profile.profileId) }),
      ...(profile.name === undefined ? {} : { name: redactCommanderText(profile.name) }),
      ...(profile.notes === undefined ? {} : { notes: redactCommanderText(profile.notes) }),
      ...(profile.systemPrompt === undefined
        ? {}
        : { systemPrompt: redactCommanderText(profile.systemPrompt) }),
      ...(profile.modeId === undefined ? {} : { modeId: redactCommanderText(profile.modeId) }),
      ...(profile.thinkingOptionId === undefined
        ? {}
        : { thinkingOptionId: redactCommanderText(profile.thinkingOptionId) }),
      featureValues: (profile.featureValues ?? []).map((feature) => ({
        id: redactCommanderText(feature.id),
        value:
          typeof feature.value === "string" ? redactCommanderText(feature.value) : feature.value,
      })),
      usageReportIds: [...redactCommanderStrings(profile.usageReportIds)],
      ...(profile.toolCatalog === undefined
        ? {}
        : {
            toolCatalog: {
              hiddenTools: [...redactCommanderStrings(profile.toolCatalog.hiddenTools)],
            },
          }),
      capabilities: [...redactCommanderStrings(profile.capabilities)],
      scopes: [...redactCommanderStrings(profile.scopes)],
      ...(profile.unavailableReason === undefined
        ? {}
        : { unavailableReason: redactCommanderText(profile.unavailableReason) }),
    })),
    agentPerformance: (planInput.agentPerformance ?? []).map((entry) => ({
      ...entry,
      scopeTags: [...redactCommanderStrings(entry.scopeTags)],
      failureReasons: [...redactCommanderStrings(entry.failureReasons)],
    })),
    diffFeedback: (planInput.diffFeedback ?? []).map((item) => ({
      ...item,
      file: redactCommanderText(item.file),
      comment: redactCommanderText(item.comment),
    })),
    decisionResolutions: (planInput.decisionResolutions ?? []).map((item) => ({
      ...item,
      resolution: redactCommanderText(item.resolution),
    })),
    followUps: (planInput.followUps ?? []).map((item) => ({
      ...item,
      prompt: redactCommanderText(item.prompt),
    })),
    pendingPermissions: (planInput.pendingPermissions ?? []).map((item) => ({
      ...item,
      reason: redactCommanderText(item.reason),
    })),
    schedules: (planInput.schedules ?? []).map((item) => ({
      ...item,
      ...(item.goal === undefined ? {} : { goal: redactCommanderText(item.goal) }),
      ...(item.prompt === undefined ? {} : { prompt: redactCommanderText(item.prompt) }),
    })),
    heartbeats: (planInput.heartbeats ?? []).map((item) => ({
      ...item,
      prompt: redactCommanderText(item.prompt),
    })),
    knowledge: (planInput.knowledge ?? []).map((item) => ({
      ...item,
      label: redactCommanderText(item.label),
      ...(item.detail === undefined ? {} : { detail: redactCommanderText(item.detail) }),
    })),
    ...(planInput.contextPack === undefined
      ? {}
      : {
          contextPack: {
            ...(planInput.contextPack.repoPath === undefined
              ? {}
              : { repoPath: redactCommanderText(planInput.contextPack.repoPath) }),
            ...(planInput.contextPack.branch === undefined
              ? {}
              : { branch: redactCommanderText(planInput.contextPack.branch) }),
            ...(planInput.contextPack.worktree === undefined
              ? {}
              : { worktree: planInput.contextPack.worktree }),
            ...(planInput.contextPack.instructions === undefined
              ? {}
              : { instructions: redactCommanderText(planInput.contextPack.instructions) }),
            allowedScope: [...redactCommanderStrings(planInput.contextPack.allowedScope)],
            verificationCommands: [
              ...redactCommanderStrings(planInput.contextPack.verificationCommands),
            ],
            ...(planInput.contextPack.defaultReviewer === undefined
              ? {}
              : { defaultReviewer: redactCommanderText(planInput.contextPack.defaultReviewer) }),
            agentRoster: [...redactCommanderStrings(planInput.contextPack.agentRoster)],
          },
        }),
    ...(planInput.priorGraph === undefined
      ? {}
      : {
          priorGraph: {
            nodes: planInput.priorGraph.nodes.map((node) => ({
              ...node,
              label: redactCommanderText(node.label),
              ...(node.detail === undefined ? {} : { detail: redactCommanderText(node.detail) }),
            })),
            edges: planInput.priorGraph.edges,
          },
        }),
  };
}

export function planCommander(input: {
  readonly planInput: OrchestratorMcpCommanderPlanInput;
  readonly capabilities: OrchestratorMcpCapabilitiesResult;
}): OrchestratorMcpCommanderPlanResult {
  const planInput = sanitizePlanInput(input.planInput);
  const templates = templatesWithRetries(planInput);
  const failed = failedFeedbackByAssignment(planInput.feedback);
  const agentScores = new Map<string, OrchestratorMcpCommanderPlanResult["agentScores"][number]>();
  const decisionRouting: Array<OrchestratorMcpCommanderPlanResult["decisionRouting"][number]> = [];
  const assignments = templates.flatMap((template) => {
    const failedFeedback =
      template.supersedes === undefined ? undefined : failed.get(template.supersedes);
    const scopeTerms = [
      ...`${planInput.goal} ${planInput.context ?? ""}`.toLowerCase().split(/[^a-z0-9_-]+/),
      ...(planInput.contextPack?.allowedScope ?? []).map((scope) => scope.toLowerCase()),
      ...(planInput.knowledge ?? []).flatMap((item) => [
        item.id.toLowerCase(),
        item.label.toLowerCase(),
      ]),
    ].filter((term) => term.length > 0);
    const chosen = chooseAgent({
      kind: template.kind,
      capabilities: input.capabilities,
      performance: planInput.agentPerformance,
      profiles: planInput.agentProfiles,
      tieBreaker: planInput.tieBreaker,
      contextHash: hashText(`${planInput.goal}\0${template.id}\0${template.kind}`),
      scopeTerms,
      risk: planInput.risk,
      visibility: planInput.visibility,
      exclude:
        failedFeedback?.providerInstanceId === undefined || failedFeedback.model === undefined
          ? undefined
          : { providerInstanceId: failedFeedback.providerInstanceId, model: failedFeedback.model },
    });
    if (chosen === undefined) return [];
    const agent = chosen.agent;
    agentScores.set(`${template.kind}:${agent.providerInstanceId}:${agent.model}`, {
      providerInstanceId: agent.providerInstanceId,
      model: agent.model,
      kind: template.kind,
      score: chosen.score,
      reason: agent.reason,
    });
    decisionRouting.push({
      assignmentId: template.id,
      providerInstanceId: agent.providerInstanceId,
      model: agent.model,
      score: chosen.score,
      margin: chosen.margin,
      source: chosen.source,
      contextHash: chosen.contextHash,
      latencyMs: 0,
    });
    const isolation =
      template.kind === "implementation" &&
      (planInput.risk === "high" || planInput.contextPack?.worktree === true)
        ? ("worktree" as const)
        : ("shared" as const);
    return [
      {
        id: template.id,
        dispatchId: dispatchIdFor(planInput, template),
        title: template.title,
        kind: template.kind,
        role: template.role,
        attempt: template.attempt ?? 1,
        ...(template.supersedes === undefined ? {} : { supersedes: template.supersedes }),
        dependsOn: [...template.dependsOn],
        agent,
        isolation,
        visibility: agent.visibility,
        toolCatalog: agent.toolCatalog,
        workspace: assignmentWorkspace(planInput, template, isolation),
        prompt: buildPrompt({ planInput: planInput, template, agent }),
        acceptance: [...template.acceptance],
        verification: [
          ...template.verification,
          ...(planInput.contextPack?.verificationCommands ?? []),
        ],
        reportFormat: [...REPORT_FORMAT],
        heartbeatIntervalMinutes: heartbeatIntervalMinutesFor(template),
        workerContract: workerContractFor(template),
      } satisfies OrchestratorMcpCommanderAssignment,
    ];
  });
  const waves = wavesFor(assignments);
  const agentNodes = new Map<
    string,
    OrchestratorMcpCommanderPlanResult["knowledgeGraph"]["nodes"][number]
  >();
  for (const assignment of assignments) {
    const id = `agent:${assignment.agent.providerInstanceId}:${assignment.agent.model}`;
    agentNodes.set(id, {
      id,
      kind: "agent",
      label: `${assignment.agent.driverKind}/${assignment.agent.model}`,
      detail: assignment.agent.reason,
    });
  }
  const knowledgeNodes = (planInput.knowledge ?? []).map((item) => ({
    id: `knowledge:${item.id}`,
    kind: item.kind,
    label: item.label,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
  }));
  const feedbackNodes = (planInput.feedback ?? []).map((item, index) => ({
    id: `feedback:${item.assignmentId}:${index}`,
    kind: "feedback",
    label: `${item.assignmentId}: ${item.status}`,
    detail: item.summary,
  }));
  const artifactNodes = (planInput.feedback ?? []).flatMap((item) => [
    ...(item.changedFiles ?? []).map((file) => ({
      id: `file:${file}`,
      kind: "file",
      label: file,
    })),
    ...(item.tests ?? []).map((test, index) => ({
      id: `test:${item.assignmentId}:${index}`,
      kind: "test",
      label: test,
    })),
    ...(item.failures ?? []).map((failure, index) => ({
      id: `failure:${item.assignmentId}:${index}`,
      kind: "failure",
      label: failure,
    })),
  ]);
  const priorNodes = planInput.priorGraph?.nodes ?? [];
  const priorEdges = planInput.priorGraph?.edges ?? [];
  const nodeById = new Map<
    string,
    OrchestratorMcpCommanderPlanResult["knowledgeGraph"]["nodes"][number]
  >();
  for (const node of [
    ...priorNodes,
    { id: "goal", kind: "goal", label: planInput.goal },
    ...assignments.map((assignment) => ({
      id: `assignment:${assignment.id}`,
      kind: "assignment",
      label: assignment.title,
      detail: assignment.kind,
    })),
    ...agentNodes.values(),
    ...knowledgeNodes,
    ...feedbackNodes,
    ...artifactNodes,
  ]) {
    nodeById.set(node.id, node);
  }
  const edgeByKey = new Map<
    string,
    OrchestratorMcpCommanderPlanResult["knowledgeGraph"]["edges"][number]
  >();
  const addEdge = (edge: OrchestratorMcpCommanderPlanResult["knowledgeGraph"]["edges"][number]) =>
    edgeByKey.set(`${edge.from}->${edge.to}:${edge.kind}`, edge);
  for (const edge of priorEdges) addEdge(edge);
  const assignmentIds = new Set(assignments.map((assignment) => assignment.id));
  for (const assignment of assignments) {
    addEdge({ from: "goal", to: `assignment:${assignment.id}`, kind: "decomposes_to" });
    addEdge({
      from: `assignment:${assignment.id}`,
      to: `agent:${assignment.agent.providerInstanceId}:${assignment.agent.model}`,
      kind: "assigned_to",
    });
    for (const dependency of assignment.dependsOn) {
      addEdge({
        from: `assignment:${assignment.id}`,
        to: `assignment:${dependency}`,
        kind: "depends_on",
      });
    }
    if (assignment.supersedes !== undefined) {
      addEdge({
        from: `assignment:${assignment.id}`,
        to: `assignment:${assignment.supersedes}`,
        kind: "supersedes",
      });
    }
  }
  for (const node of knowledgeNodes) addEdge({ from: node.id, to: "goal", kind: "informs" });
  (planInput.feedback ?? []).forEach((item, index) => {
    if (!assignmentIds.has(item.assignmentId)) return;
    addEdge({
      from: `feedback:${item.assignmentId}:${index}`,
      to: `assignment:${item.assignmentId}`,
      kind: "reports_on",
    });
    for (const file of item.changedFiles ?? []) {
      addEdge({ from: `assignment:${item.assignmentId}`, to: `file:${file}`, kind: "changed" });
    }
    (item.tests ?? []).forEach((_, testIndex) =>
      addEdge({
        from: `assignment:${item.assignmentId}`,
        to: `test:${item.assignmentId}:${testIndex}`,
        kind: "verified_by",
      }),
    );
    (item.failures ?? []).forEach((_, failureIndex) =>
      addEdge({
        from: `failure:${item.assignmentId}:${failureIndex}`,
        to: `assignment:${item.assignmentId}`,
        kind: "blocks",
      }),
    );
  });
  return {
    goal: planInput.goal,
    summary:
      assignments.length === 0
        ? "No provider model is available for commander dispatch."
        : `${assignments.length} assignments in ${waves.length} waves. Dispatch ready assignments, collect feedback, then replan with the updated knowledge graph.`,
    assignments,
    dispatches: assignments.map((assignment) => ({
      dispatchId: assignment.dispatchId,
      assignmentId: assignment.id,
      attempt: assignment.attempt,
      status: "planned" as const,
      heartbeatIntervalMinutes: assignment.heartbeatIntervalMinutes,
      releasePolicy:
        assignment.kind === "review"
          ? ("retain_for_debug" as const)
          : ("release_on_completion" as const),
    })),
    agentScores: [...agentScores.values()],
    waves,
    knowledgeGraph: {
      nodes: [...nodeById.values()],
      edges: [...edgeByKey.values()],
    },
    nextActions:
      assignments.length === 0
        ? ["Connect or enable a provider model that can run child tasks, then plan again."]
        : [
            "Dispatch the ready wave with commander_dispatch or delegate_task.",
            "Collect each result with task_status and feed status, changed files, tests, failures, agent performance, and the returned knowledgeGraph back into commander_plan as priorGraph.",
            "Failed assignments produce retry assignments unless the node is stalled by repeated errors or budget exhaustion.",
          ],
    budget: commanderBudgetState(planInput),
    stalled: stalledAssignments(planInput),
    decisionGates: decisionGates(planInput),
    inbox: commanderInbox({
      planInput,
      assignments,
      gates: decisionGates(planInput),
      stalled: stalledAssignments(planInput),
      approval: approvalState(planInput, input.capabilities),
    }),
    followUps: followUpStates(planInput, assignments),
    pendingPermissions: pendingPermissionStates(
      planInput,
      assignments,
      approvalState(planInput, input.capabilities),
    ),
    schedules: scheduleStates(planInput),
    heartbeats: heartbeatStates(planInput, assignments),
    backgroundAssignmentIds: assignments
      .filter((assignment) => assignment.visibility === "background")
      .map((assignment) => assignment.id),
    decisionRouting,
    contextPack: planInput.contextPack ?? {},
    agentRoster: agentRoster(input.capabilities, planInput),
    discovery: discoverySnapshot(input.capabilities, planInput),
    workspace: workspaceState(planInput),
    controlSurface: {
      canPlan: true,
      canDispatch: true,
      canApprove: false,
      canDelete: false,
      canChangeCredentials: false,
      canChangeSecuritySettings: false,
      dryRunSupported: true,
    },
    approval: approvalState(planInput, input.capabilities),
    playbookImport: playbookImport(input.planInput),
  };
}
