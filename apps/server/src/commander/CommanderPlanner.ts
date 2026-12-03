import type {
  OrchestratorMcpCapabilitiesResult,
  OrchestratorMcpCommanderAssignment,
  OrchestratorMcpCommanderFeedback,
  OrchestratorMcpCommanderPlanInput,
  OrchestratorMcpCommanderPlanResult,
  OrchestratorMcpCommanderTaskKind,
  OrchestratorMcpProviderCapability,
  OrchestratorMcpTaskRole,
} from "@t3tools/contracts";

interface TaskTemplate {
  readonly id: string;
  readonly title: string;
  readonly kind: OrchestratorMcpCommanderTaskKind;
  readonly role: OrchestratorMcpTaskRole;
  readonly dependsOn: ReadonlyArray<string>;
  readonly objective: string;
  readonly acceptance: ReadonlyArray<string>;
  readonly verification: ReadonlyArray<string>;
}

interface AgentCandidate {
  readonly provider: OrchestratorMcpProviderCapability;
  readonly modelId: string;
  readonly modelLabel: string | undefined;
}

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

function candidates(
  capabilities: OrchestratorMcpCapabilitiesResult,
): ReadonlyArray<AgentCandidate> {
  const all = capabilities.providers.flatMap((provider) =>
    provider.models.map((model) => ({
      provider,
      modelId: model.id,
      modelLabel: model.label,
    })),
  );
  const runnable = all.filter((candidate) => candidate.provider.canRunChildTask);
  return runnable.length > 0 ? runnable : all;
}

function scoreCandidate(
  kind: OrchestratorMcpCommanderTaskKind,
  candidate: AgentCandidate,
  capabilities: OrchestratorMcpCapabilitiesResult,
): number {
  const text =
    `${candidate.provider.driverKind} ${candidate.provider.displayName ?? ""} ${candidate.modelId} ${candidate.modelLabel ?? ""}`.toLowerCase();
  let score = 0;
  if (
    capabilities.inheritedProviderInstanceId === candidate.provider.providerInstanceId &&
    capabilities.inheritedModel === candidate.modelId
  ) {
    score += 8;
  }
  const add = (terms: ReadonlyArray<string>, points: number) => {
    if (includesAny(text, terms)) score += points;
  };
  if (kind === "research" || kind === "design" || kind === "review") {
    add(["opus"], 30);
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
  return score;
}

function chooseAgent(
  kind: OrchestratorMcpCommanderTaskKind,
  capabilities: OrchestratorMcpCapabilitiesResult,
): OrchestratorMcpCommanderAssignment["agent"] | undefined {
  const ranked = candidates(capabilities)
    .map((candidate) => ({
      candidate,
      score: scoreCandidate(kind, candidate, capabilities),
    }))
    .sort((left, right) => right.score - left.score);
  const chosen = ranked[0]?.candidate;
  if (chosen === undefined) return undefined;
  return {
    providerInstanceId: chosen.provider.providerInstanceId,
    driverKind: chosen.provider.driverKind,
    displayName: chosen.provider.displayName,
    model: chosen.modelId,
    reason: `Best available match for ${kind} work from orchestrator_capabilities.`,
  };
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
  const sections = [
    "You are a delegated coding agent working for a local commander. Work only on this assignment.",
    `Goal:\n${input.planInput.goal}`,
    `Assignment: ${input.template.title}\n${input.template.objective}`,
    `Assigned agent: ${input.agent.driverKind}/${input.agent.model}. ${input.agent.reason}`,
  ];
  if (input.planInput.context !== undefined) {
    sections.push(`Context:\n${input.planInput.context}`);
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
      .filter((item) =>
        ["completed", "complete", "passed", "pass", "done", "success"].includes(
          item.status.toLowerCase(),
        ),
      )
      .map((item) => item.assignmentId),
  );
}

export function readyAssignments(
  plan: OrchestratorMcpCommanderPlanResult,
  completed: ReadonlySet<string>,
  maxParallel: number | undefined,
): ReadonlyArray<OrchestratorMcpCommanderAssignment> {
  const limit = Math.min(8, Math.max(1, maxParallel ?? 3));
  return plan.assignments
    .filter((assignment) => !completed.has(assignment.id))
    .filter((assignment) => assignment.dependsOn.every((dependency) => completed.has(dependency)))
    .slice(0, limit);
}

export function planCommander(input: {
  readonly planInput: OrchestratorMcpCommanderPlanInput;
  readonly capabilities: OrchestratorMcpCapabilitiesResult;
}): OrchestratorMcpCommanderPlanResult {
  const templates = classifyGoal(input.planInput.goal);
  const assignments = templates.flatMap((template) => {
    const agent = chooseAgent(template.kind, input.capabilities);
    if (agent === undefined) return [];
    return [
      {
        id: template.id,
        title: template.title,
        kind: template.kind,
        role: template.role,
        dependsOn: [...template.dependsOn],
        agent,
        isolation:
          template.kind === "implementation" && input.planInput.risk === "high"
            ? "worktree"
            : "shared",
        prompt: buildPrompt({ planInput: input.planInput, template, agent }),
        acceptance: [...template.acceptance],
        verification: [...template.verification],
        reportFormat: [...REPORT_FORMAT],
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
  const knowledgeNodes = (input.planInput.knowledge ?? []).map((item) => ({
    id: `knowledge:${item.id}`,
    kind: item.kind,
    label: item.label,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
  }));
  const feedbackNodes = (input.planInput.feedback ?? []).map((item, index) => ({
    id: `feedback:${item.assignmentId}:${index}`,
    kind: "feedback",
    label: `${item.assignmentId}: ${item.status}`,
    detail: item.summary,
  }));
  const assignmentIds = new Set(assignments.map((assignment) => assignment.id));
  return {
    goal: input.planInput.goal,
    summary:
      assignments.length === 0
        ? "No provider model is available for commander dispatch."
        : `${assignments.length} assignments in ${waves.length} waves. Dispatch ready assignments, collect feedback, then replan with the updated knowledge graph.`,
    assignments,
    waves,
    knowledgeGraph: {
      nodes: [
        { id: "goal", kind: "goal", label: input.planInput.goal },
        ...assignments.map((assignment) => ({
          id: `assignment:${assignment.id}`,
          kind: "assignment",
          label: assignment.title,
          detail: assignment.kind,
        })),
        ...agentNodes.values(),
        ...knowledgeNodes,
        ...feedbackNodes,
      ],
      edges: [
        ...assignments.map((assignment) => ({
          from: "goal",
          to: `assignment:${assignment.id}`,
          kind: "decomposes_to",
        })),
        ...assignments.map((assignment) => ({
          from: `assignment:${assignment.id}`,
          to: `agent:${assignment.agent.providerInstanceId}:${assignment.agent.model}`,
          kind: "assigned_to",
        })),
        ...assignments.flatMap((assignment) =>
          assignment.dependsOn.map((dependency) => ({
            from: `assignment:${assignment.id}`,
            to: `assignment:${dependency}`,
            kind: "depends_on",
          })),
        ),
        ...knowledgeNodes.map((node) => ({ from: node.id, to: "goal", kind: "informs" })),
        ...(input.planInput.feedback ?? []).flatMap((item, index) =>
          assignmentIds.has(item.assignmentId)
            ? [
                {
                  from: `feedback:${item.assignmentId}:${index}`,
                  to: `assignment:${item.assignmentId}`,
                  kind: "reports_on",
                },
              ]
            : [],
        ),
      ],
    },
    nextActions:
      assignments.length === 0
        ? ["Connect or enable a provider model that can run child tasks, then plan again."]
        : [
            "Dispatch the ready wave with commander_dispatch or delegate_task.",
            "Collect each result with task_status and feed status, changed files, tests, and failures back into commander_plan.",
            "Replan before dispatching dependent work when feedback changes the root cause, scope, or risk.",
          ],
  };
}
