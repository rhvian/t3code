import { NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpCommanderDispatchResult,
  type OrchestratorMcpCommanderFeedback,
  type OrchestratorMcpCommanderPlanInput,
} from "@t3tools/contracts/orchestratorMcp";
import { OrchestratorToolkit } from "./tools.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../../../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as ThreadHandoff from "../../../peer/handoff/ThreadHandoff.ts";
import { readCaller } from "../../threadAccess.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ToolFailures from "../../ToolFailures.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";
import * as CommanderPlanner from "../../../commander/CommanderPlanner.ts";
import * as CommanderAssignmentStore from "../../../commander/CommanderAssignmentStore.ts";
import { redactCommanderText } from "../../../commander/CommanderSecrets.ts";
import { approvalFileList } from "../../../commander/CommanderKettu.ts";

const hashText = (text: string) => {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
};

const commanderRequestId = (runId: string, assignmentId: string, prompt: string) =>
  `commander:${hashText(runId)}:${assignmentId}:${hashText(prompt)}`;

const commanderRunId = (
  scope: McpInvocationContext.McpThreadInvocationScope,
  input: OrchestratorMcpCommanderPlanInput,
) =>
  input.runId ??
  `commander:${scope.environmentId}:${scope.thread.threadId}:${hashText(
    [input.goal, input.context ?? "", input.constraints ?? "", input.risk ?? ""].join("\0"),
  )}`;

const filterStaleDispatchFeedback = (
  records: ReadonlyArray<CommanderAssignmentStore.CommanderAssignmentRecord>,
  feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
) => {
  const dispatchByAssignment = new Map(
    records.flatMap((record) =>
      record.dispatchId === undefined ? [] : [[record.assignmentId, record.dispatchId] as const],
    ),
  );
  return (feedback ?? []).filter((item) => {
    const current = dispatchByAssignment.get(item.assignmentId);
    return current === undefined || item.dispatchId === undefined || item.dispatchId === current;
  });
};

const mergeFeedback = (
  stored: ReadonlyArray<OrchestratorMcpCommanderFeedback>,
  incoming: ReadonlyArray<OrchestratorMcpCommanderFeedback> | undefined,
) => {
  const byAssignment = new Map<string, OrchestratorMcpCommanderFeedback>();
  for (const item of stored) byAssignment.set(item.assignmentId, item);
  for (const item of incoming ?? []) {
    const prior = byAssignment.get(item.assignmentId);
    const externalByKey = new Map(
      [...(prior?.externalActions ?? []), ...(item.externalActions ?? [])].map((action) => [
        action.idempotencyKey,
        action,
      ]),
    );
    byAssignment.set(item.assignmentId, {
      ...item,
      externalActions: [...externalByKey.values()],
    });
  }
  return [...byAssignment.values()];
};

const derivePerformance = (
  records: ReadonlyArray<CommanderAssignmentStore.CommanderAssignmentRecord>,
): OrchestratorMcpCommanderPlanInput["agentPerformance"] => {
  const byAgent = new Map<
    string,
    {
      providerInstanceId: CommanderAssignmentStore.CommanderAssignmentRecord["agent"]["providerInstanceId"];
      model: string;
      kind: CommanderAssignmentStore.CommanderAssignmentRecord["kind"];
      successes: number;
      failures: number;
      lastOutcome: string;
      scopeTags: Array<string>;
      failureReasons: Array<string>;
    }
  >();
  for (const record of records) {
    if (record.status !== "completed" && record.status !== "failed") continue;
    const key = `${record.agent.providerInstanceId}:${record.agent.model}:${record.kind}`;
    const current = byAgent.get(key) ?? {
      providerInstanceId: record.agent.providerInstanceId,
      model: record.agent.model,
      kind: record.kind,
      successes: 0,
      failures: 0,
      lastOutcome: record.status,
      scopeTags: [],
      failureReasons: [],
    };
    if (record.status === "completed") current.successes += 1;
    if (record.status === "failed") current.failures += 1;
    current.lastOutcome = record.status;
    current.scopeTags.push(
      record.kind,
      ...record.changedFiles.map((file) => file.split("/").slice(0, -1).join("/") || file),
    );
    current.failureReasons.push(...record.failures);
    byAgent.set(key, current);
  }
  return [...byAgent.values()];
};

const toAssignmentState = (
  record: CommanderAssignmentStore.CommanderAssignmentRecord,
): OrchestratorMcpCommanderDispatchResult["assignments"][number] => ({
  assignmentId: record.assignmentId,
  ...(record.dispatchId === undefined ? {} : { dispatchId: record.dispatchId }),
  status: record.status,
  attempt: record.attempt,
  ...(record.supersedes === undefined ? {} : { supersedes: record.supersedes }),
  ...(record.taskId === undefined ? {} : { taskId: NodeId.make(record.taskId) }),
  ...(record.childThreadId === undefined
    ? {}
    : { childThreadId: ThreadId.make(record.childThreadId) }),
  ...(record.summary === undefined ? {} : { summary: record.summary }),
  ...(record.stallReason === undefined ? {} : { stallReason: record.stallReason }),
  sameErrorCount: record.sameErrorCount,
  ...(record.idempotencyKey === undefined ? {} : { idempotencyKey: record.idempotencyKey }),
  externalActions: [...record.externalActions],
  ...(record.approval === undefined ? {} : { approval: record.approval }),
  ...(record.heartbeatAt === undefined ? {} : { heartbeatAt: record.heartbeatAt }),
  dispatchStatus: record.dispatchStatus,
  releaseState: record.releaseState,
  ...(record.workspaceId === undefined ? {} : { workspaceId: record.workspaceId }),
  workspaceArchivePolicy: record.workspaceArchivePolicy,
  workspaceState: record.workspaceState,
  ...(record.deliveryMode === undefined ? {} : { deliveryMode: record.deliveryMode }),
  ...(record.deliveryOutcome === undefined ? {} : { deliveryOutcome: record.deliveryOutcome }),
  reportAcknowledged: record.dispatchStatus === "settled" && record.summary !== undefined,
  ...(record.permissionState === undefined ? {} : { permissionState: record.permissionState }),
  ...(record.permissionReason === undefined ? {} : { permissionReason: record.permissionReason }),
  visibility: record.visibility,
  toolCatalog: record.toolCatalog,
});

const storeFailure = (error: CommanderAssignmentStore.CommanderAssignmentStoreError) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `Commander assignment store failed during ${error.operation}.`,
  });

// A linked machine with Thread groups on answers with groups; this machine's setting still decides.
const withoutGroup = <T extends { readonly group?: unknown }>({ group: _, ...thread }: T) => thread;

const UNMATCHED_WAIT_CODES = {
  finished: "task_not_found_finished",
  never_listed: "task_not_found_never_listed",
  foreground_subagent: "task_owned_by_foreground_subagent",
} as const;

const handlers = {
  orchestrator_capabilities: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.capabilities(scope, input);
    }),
  ),
  delegate_task: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.delegateTask(scope, input);
    }),
  ),
  commander_inbox: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const store = yield* CommanderAssignmentStore.CommanderAssignmentStore;
      const now = DateTime.formatIso(yield* DateTime.now);
      const messages =
        input.action === "post"
          ? yield* store
              .inboxPost({
                id: `inbox:${hashText(`${input.from ?? "agent"}\0${input.text ?? ""}\0${now}`)}`,
                from: input.from ?? "agent",
                kind: input.kind ?? "report",
                text: input.text ?? "",
                now,
              })
              .pipe(Effect.mapError(storeFailure))
          : input.action === "list"
            ? yield* store.inboxList().pipe(Effect.mapError(storeFailure))
            : yield* store
                .inboxTransition({
                  id: input.messageId ?? "",
                  status: input.action === "answer" ? "answered" : "archived",
                  now,
                })
                .pipe(Effect.mapError(storeFailure));
      return {
        messages: messages.map((message) => ({ ...message })),
        pendingCount: messages.filter((message) => message.status === "pending").length,
      };
    }),
  ),
  commander_approval_preview: McpToolAccess.readsAsCaller((input) =>
    Effect.sync(() => {
      const files = approvalFileList(input.toolName, input.toolInput);
      return { reads: [...files.reads], writes: [...files.writes] };
    }),
  ),
  commander_plan: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const capabilities = yield* service.capabilities(scope, {});
      return CommanderPlanner.planCommander({ planInput: input, capabilities });
    }),
  ),
  commander_dispatch: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const store = yield* CommanderAssignmentStore.CommanderAssignmentStore;
      const threadScope = yield* McpInvocationContext.requireThreadScope(
        scope,
        "commander_dispatch",
      );
      const callerAssignment = yield* store
        .getAssignmentByChildThread(threadScope.thread.threadId)
        .pipe(Effect.mapError(storeFailure));
      if (callerAssignment?.toolCatalog.hiddenTools.includes("commander_dispatch") === true) {
        return yield* new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "commander_dispatch is hidden for this worker by tool catalog shaping.",
        });
      }
      const capabilities = yield* service.capabilities(scope, {});
      const runId = commanderRunId(threadScope, input);
      const now = DateTime.formatIso(yield* DateTime.now);
      if (input.dryRun === true) {
        const plan = CommanderPlanner.planCommander({
          planInput: { ...input, runId },
          capabilities,
        });
        const completed = CommanderPlanner.acceptedAssignmentIds(plan, input.feedback);
        const ready = CommanderPlanner.readyAssignments(plan, completed, input.maxParallel);
        return {
          runId,
          dryRun: true,
          plan,
          assignments: plan.assignments.map((assignment) => ({
            assignmentId: assignment.id,
            dispatchId: assignment.dispatchId,
            status: completed.has(assignment.id) ? "completed" : "planned",
            attempt: assignment.attempt,
            ...(assignment.supersedes === undefined ? {} : { supersedes: assignment.supersedes }),
            dispatchStatus: completed.has(assignment.id) ? "settled" : "planned",
            releaseState: completed.has(assignment.id) ? "released" : "retained",
            workspaceId: assignment.workspace.id,
            workspaceArchivePolicy: assignment.workspace.archivePolicy,
            workspaceState:
              completed.has(assignment.id) &&
              assignment.workspace.archivePolicy === "archive_on_completion"
                ? "archived"
                : "retained",
            visibility: assignment.visibility,
            toolCatalog: assignment.toolCatalog,
            ...(plan.followUps.find((item) => item.assignmentId === assignment.id) === undefined
              ? {}
              : {
                  deliveryMode: plan.followUps.find((item) => item.assignmentId === assignment.id)
                    ?.deliveryMode,
                  deliveryOutcome: plan.followUps.find(
                    (item) => item.assignmentId === assignment.id,
                  )?.deliveryOutcome,
                }),
            ...(plan.pendingPermissions.find((item) => item.assignmentId === assignment.id) ===
            undefined
              ? {}
              : {
                  permissionState: plan.pendingPermissions.find(
                    (item) => item.assignmentId === assignment.id,
                  )?.status,
                  permissionReason: plan.pendingPermissions.find(
                    (item) => item.assignmentId === assignment.id,
                  )?.reason,
                }),
          })),
          dispatched: [],
          deferred: ready.map((assignment) => assignment.id),
          failures: [],
        };
      }
      yield* store
        .ensureRun({
          runId,
          environmentId: scope.environmentId,
          parentThreadId: threadScope.thread.threadId,
          goal: input.goal,
          ...(input.context === undefined ? {} : { context: input.context }),
          ...(input.constraints === undefined ? {} : { constraints: input.constraints }),
          workspace: {
            metadata: {
              ...(input.workspace?.issues === undefined || input.workspace.issues.length === 0
                ? {}
                : { issues: input.workspace.issues.join(",") }),
              ...(input.workspace?.summary === undefined
                ? {}
                : { summary: input.workspace.summary }),
              ...(input.workspace?.notes === undefined ? {} : { notes: input.workspace.notes }),
              ...input.workspace?.custom,
            },
            archivePolicy:
              input.workspace?.archiveOnFinish === false ? "retain" : "archive_on_completion",
          },
          now,
        })
        .pipe(Effect.mapError(storeFailure));
      const storedBefore = yield* store.listAssignments(runId).pipe(Effect.mapError(storeFailure));
      const feedback = mergeFeedback(
        CommanderAssignmentStore.feedbackFromRecords(storedBefore),
        filterStaleDispatchFeedback(storedBefore, input.feedback),
      );
      const planInput: OrchestratorMcpCommanderPlanInput = {
        ...input,
        runId,
        feedback,
        ...(input.agentPerformance === undefined
          ? { agentPerformance: derivePerformance(storedBefore) }
          : {}),
      };
      const plan = CommanderPlanner.planCommander({ planInput, capabilities });
      yield* store
        .upsertAssignments({ runId, assignments: plan.assignments, approval: plan.approval, now })
        .pipe(Effect.mapError(storeFailure));
      yield* store.recordFeedback({ runId, feedback, now }).pipe(Effect.mapError(storeFailure));
      yield* store
        .markStalled({ runId, stalled: plan.stalled, now })
        .pipe(Effect.mapError(storeFailure));
      yield* store
        .recordFollowUps({ runId, followUps: plan.followUps, now })
        .pipe(Effect.mapError(storeFailure));
      yield* store
        .recordPendingPermissions({ runId, pendingPermissions: plan.pendingPermissions, now })
        .pipe(Effect.mapError(storeFailure));
      yield* store
        .upsertSchedules({ runId, schedules: plan.schedules, now })
        .pipe(Effect.mapError(storeFailure));
      yield* store
        .upsertHeartbeats({ runId, heartbeats: plan.heartbeats, now })
        .pipe(Effect.mapError(storeFailure));
      for (const heartbeat of input.dispatchHeartbeats ?? []) {
        yield* store
          .recordHeartbeat({
            runId,
            assignmentId: heartbeat.assignmentId,
            dispatchId: heartbeat.dispatchId,
            heartbeatAt: heartbeat.heartbeatAt,
            ...(heartbeat.summary === undefined ? {} : { summary: heartbeat.summary }),
            now,
          })
          .pipe(Effect.mapError(storeFailure));
      }
      const afterHeartbeats = yield* store
        .listAssignments(runId)
        .pipe(Effect.mapError(storeFailure));
      const nowMs = Date.parse(now);
      const staleHeartbeats = afterHeartbeats.flatMap((record) => {
        if (record.status !== "dispatched" || record.heartbeatAt === undefined) return [];
        const heartbeatMs = Date.parse(record.heartbeatAt);
        if (!Number.isFinite(nowMs) || !Number.isFinite(heartbeatMs)) return [];
        return nowMs - heartbeatMs > 15 * 60_000
          ? [
              {
                assignmentId: record.assignmentId,
                reason: "Heartbeat is stale; worker may be stalled or disconnected.",
                sameErrorCount: record.sameErrorCount,
              },
            ]
          : [];
      });
      if (staleHeartbeats.length > 0) {
        yield* store
          .markStalled({ runId, stalled: staleHeartbeats, now })
          .pipe(Effect.mapError(storeFailure));
      }
      const stored = yield* store.listAssignments(runId).pipe(Effect.mapError(storeFailure));
      const storedById = new Map(stored.map((record) => [record.assignmentId, record]));
      const completed = CommanderPlanner.acceptedAssignmentIds(plan, feedback);
      const dispatchedBefore = stored.filter((record) => record.taskId !== undefined).length;
      const remainingDispatches = Math.max(0, plan.budget.maxDispatches - dispatchedBefore);
      const ready = CommanderPlanner.readyAssignments(plan, completed, input.maxParallel)
        .filter((assignment) => storedById.get(assignment.id)?.status !== "stalled")
        .filter((assignment) => storedById.get(assignment.id)?.permissionState === undefined)
        .slice(0, remainingDispatches);
      const dispatchedResults: Array<OrchestratorMcpCommanderDispatchResult["dispatched"][number]> =
        [];
      const failures: Array<{ readonly assignmentId: string; readonly message: string }> = [];
      for (const assignment of ready) {
        const idempotencyKey = commanderRequestId(runId, assignment.id, assignment.prompt);
        const byKey = yield* store
          .findByIdempotencyKey({ runId, idempotencyKey })
          .pipe(Effect.mapError(storeFailure));
        const existing = byKey ?? storedById.get(assignment.id);
        if (existing?.taskId !== undefined && existing.status === "dispatched") {
          dispatchedResults.push({
            assignmentId: assignment.id,
            dispatchId: assignment.dispatchId,
            taskId: NodeId.make(existing.taskId),
            childThreadId:
              existing.childThreadId === undefined ? null : ThreadId.make(existing.childThreadId),
            status:
              existing.summary === "queued" ||
              existing.summary === "starting" ||
              existing.summary === "running" ||
              existing.summary === "waiting" ||
              existing.summary === "completed" ||
              existing.summary === "failed" ||
              existing.summary === "cancelled" ||
              existing.summary === "interrupted"
                ? existing.summary
                : "queued",
          });
          continue;
        }
        const result = yield* service
          .delegateTask(scope, {
            task: assignment.prompt,
            target: {
              providerInstanceId: assignment.agent.providerInstanceId,
              model: assignment.agent.model,
              ...(assignment.agent.options === undefined
                ? {}
                : { options: [...assignment.agent.options] }),
            },
            title: assignment.title,
            role: assignment.role,
            isolation: assignment.isolation,
            mode: "async",
            runtimeMode: plan.approval.effectiveLevel,
            clientRequestId: idempotencyKey,
          })
          .pipe(Effect.result);
        if (Result.isSuccess(result)) {
          const status = result.success.status;
          if (status === "outcome_unknown") {
            return yield* new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "An asynchronous delegation unexpectedly returned a wait timeout.",
            });
          }
          dispatchedResults.push({
            assignmentId: assignment.id,
            dispatchId: assignment.dispatchId,
            taskId: result.success.taskId,
            childThreadId: result.success.childThreadId,
            status,
          });
          yield* store
            .recordDispatch({
              runId,
              assignmentId: assignment.id,
              taskId: result.success.taskId,
              childThreadId: result.success.childThreadId,
              status,
              idempotencyKey,
              now,
            })
            .pipe(Effect.mapError(storeFailure));
        } else {
          failures.push({
            assignmentId: assignment.id,
            message: redactCommanderText(result.failure.message),
          });
          yield* store
            .recordDispatchFailure({
              runId,
              assignmentId: assignment.id,
              message: result.failure.message,
              now,
            })
            .pipe(Effect.mapError(storeFailure));
        }
      }
      const dispatchedIds = new Set(dispatchedResults.map((item) => item.assignmentId));
      const assignments = yield* store.listAssignments(runId).pipe(Effect.mapError(storeFailure));
      return {
        runId,
        dryRun: false,
        plan,
        assignments: assignments.map(toAssignmentState),
        dispatched: dispatchedResults,
        deferred: plan.assignments
          .filter(
            (assignment) => !completed.has(assignment.id) && !dispatchedIds.has(assignment.id),
          )
          .map((assignment) => assignment.id),
        failures,
      };
    }),
  ),
  task_status: McpToolAccess.actsAsCaller(({ taskId }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.taskStatus(scope, taskId);
    }),
  ),
  task_cancel: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.cancelTask(scope, input);
    }),
  ),
  t3_workflow_stop: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const { threads } = yield* readCaller();
        return yield* threads.stopWorkflow(input).pipe(
          Effect.as({}),
          Effect.mapError(
            (cause) =>
              new OrchestratorMcpFailure({
                code:
                  cause.reason === "unavailable" || cause.reason === "stop-failed"
                    ? "orchestration_error"
                    : "invalid_request",
                message: cause.message,
              }),
          ),
        );
      }),
  ),
  // Claude can start a turn by itself before T3 starts its run, so a live-run check would refuse the mark.
  t3_background_wait: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, threads } = yield* readCaller();
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "t3_background_wait");
      return yield* threads
        .awaitBackgroundTasks({
          threadId: caller.thread.threadId,
          taskIds: input.taskIds,
          awaited: input.waiting ?? true,
          needsUserAction: input.needsUserAction === true,
        })
        .pipe(
          Effect.mapError((cause) => {
            const failure = new OrchestratorMcpFailure({
              code:
                cause.reason === "unmatched" && cause.unmatchedKind !== "foreground_subagent"
                  ? "task_not_found"
                  : cause.reason === "unmatched" ||
                      cause.reason === "unsupported" ||
                      cause.reason === "user_action_unsupported"
                    ? "invalid_request"
                    : "orchestration_error",
              message: cause.message,
            });
            // Analytics also learns why nothing matched.
            return cause.unmatchedKind === undefined
              ? failure
              : Object.defineProperty(failure, ToolFailures.FailureCode, {
                  value: UNMATCHED_WAIT_CODES[cause.unmatchedKind],
                });
          }),
        );
    }),
  ),
  schedule_task: McpToolAccess.either(
    (input) => input.scheduledTaskId === undefined,
    McpToolAccess.startsThreads(
      () => ({}),
      ({ prompt, schedule, ...input }) =>
        Effect.gen(function* () {
          if (prompt === undefined || schedule === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "A new scheduled task needs `prompt` and `schedule`.",
            });
          }
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service.scheduleTask(scope, { ...input, prompt, schedule });
        }),
      // A scheduled run starts long after its caller, with nothing to carry the link.
      { refused: "schedule tasks in this environment" },
    ),
    McpToolAccess.writes(
      ({
        scheduledTaskId,
        prompt,
        title,
        schedule,
        enabled,
        freshSession,
        bindToCurrentThread,
        sendMode,
      }) =>
        Effect.gen(function* () {
          if (scheduledTaskId === undefined) return yield* Effect.die("unreachable");
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service.updateScheduledTask(scope, {
            scheduledTaskId,
            prompt,
            title,
            schedule,
            enabled,
            freshSession,
            bindToCurrentThread,
            sendMode,
          });
        }),
    ),
  ),
  list_scheduled_tasks: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.listScheduledTasks(scope, input);
    }),
  ),
  delete_scheduled_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.deleteScheduledTask(scope, input);
    }),
  ),
  request_secret: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.requestSecret(scope, input);
    }),
  ),
  create_threads: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.createThreads(scope, input);
    }),
  ),
  t3_thread_list: McpToolAccess.afterForwarding(
    McpToolAccess.readsHistory((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.listThreads(scope, input);
      }),
    ),
    (_input, _environmentId, listed) =>
      Effect.map(McpInvocationContext.McpInvocationContext, (scope) => ({
        ...listed,
        threads: listed.threads.map((thread) => {
          const row = OrchestratorMcpService.threadListRowFor(scope, listed.projectId, thread);
          return scope.threadGroups === true ? row : withoutGroup(row);
        }),
      })),
  ),
  t3_thread_read: McpToolAccess.afterForwarding(
    McpToolAccess.readsHistory((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.readThread(scope, input);
      }),
    ),
    (input, _environmentId, read) =>
      Effect.map(McpInvocationContext.McpInvocationContext, (scope) => {
        const page = OrchestratorMcpService.threadReadPageFor(scope, input, read);
        return scope.threadGroups === true ? page : { ...page, thread: withoutGroup(page.thread) };
      }),
  ),
  t3_thread_update: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* ThreadMetadataMcpService.ThreadMetadataMcpService;
        return yield* service.update(scope, input);
      }),
  ),
  t3_thread_send: McpToolAccess.afterForwarding(
    McpToolAccess.writesThreads(
      (input) => [input.threadId],
      (input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          return yield* service.sendToThread(scope, input);
        }),
    ),
    // There the thread's parent is here, so only this side can make a follow-up a task.
    (input, environmentId, sent) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const remote = yield* RemoteDelegation.RemoteDelegation;
        return yield* remote.followUp(scope, environmentId, input, sent);
      }),
  ),
  t3_thread_wait: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.waitForThread(scope, input);
    }),
  ),
  t3_thread_handoff: McpToolAccess.writesThreads(
    () => [],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const handoff = yield* ThreadHandoff.ThreadHandoff;
        // An agent only asks: the user confirms in the thread and picks the machine.
        const proposed = yield* handoff
          .propose(scope, {
            environmentId: input.environmentId,
            projectId: input.projectId,
            continuationPrompt: input.continuationPrompt,
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code:
                    error.reason === "not_found"
                      ? "thread_not_found"
                      : error.reason === "refused"
                        ? "invalid_request"
                        : "orchestration_error",
                  message: error.message,
                }),
            ),
          );
        return {
          state: "proposed" as const,
          environmentId: proposed.environmentId ?? null,
          label: proposed.label ?? null,
          message: `The user was asked to confirm the move${
            proposed.label === undefined ? "" : ` to ${proposed.label}`
          } in a card. End your turn: the thread moves if they accept and stays here if they decline. Do not ask again.`,
        };
      }),
  ),
  t3_environment_links: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const forwarding = yield* PeerForwarding.PeerForwarding;
      return yield* forwarding.links(scope);
    }),
  ),
  // A link lets every agent here reach the other environment, so it is an
  // environment setting: full access, and never for linked work.
  t3_environment_link: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const requests = yield* PeerLinkRequests.PeerLinkRequests;
      return yield* requests.request(scope, input);
    }),
  ),
  t3_environment_unlink: McpToolAccess.writesEnvironment(({ environmentId }) =>
    Effect.gen(function* () {
      const links = yield* PeerLinks.PeerLinks;
      const result = yield* links
        .unlink(environmentId)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      return { environmentId, ...result };
    }),
  ),
  t3_thread_interrupt: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.interruptThread(scope, input);
      }),
  ),
  t3_thread_force_stop: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.forceStopThread(scope, input);
      }),
  ),
} satisfies McpToolAccess.Handlers<typeof OrchestratorToolkit.tools>;

export const layer = McpToolAccess.toLayer(OrchestratorToolkit, handlers);
