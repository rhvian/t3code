import type {
  OrchestratorMcpCommanderAgent,
  OrchestratorMcpCommanderApprovalState,
  OrchestratorMcpCommanderAssignment,
  OrchestratorMcpCommanderExternalAction,
  OrchestratorMcpCommanderFeedback,
  OrchestratorMcpCommanderFollowUp,
  OrchestratorMcpCommanderHeartbeat,
  OrchestratorMcpCommanderPendingPermission,
  OrchestratorMcpCommanderSchedule,
  OrchestratorMcpCommanderTaskKind,
  OrchestratorMcpCommanderToolCatalogPolicy,
  OrchestratorMcpTaskRole,
} from "@t3tools/contracts/orchestratorMcp";
import { OrchestratorMcpCommanderToolCatalogPolicy as ToolCatalogPolicySchema } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { redactCommanderStrings, redactCommanderText } from "./CommanderSecrets.ts";
import { inboxPost, inboxTransition, type InboxMessage } from "./CommanderKettu.ts";

export class CommanderAssignmentStoreError extends Schema.TaggedError<CommanderAssignmentStoreError>()(
  "CommanderAssignmentStoreError",
  {
    operation: Schema.String,
    cause: Schema.Unknown,
  },
) {}

export interface CommanderAssignmentRecord {
  readonly runId: string;
  readonly assignmentId: string;
  readonly dispatchId?: string;
  readonly title: string;
  readonly kind: OrchestratorMcpCommanderTaskKind;
  readonly role: OrchestratorMcpTaskRole;
  readonly attempt: number;
  readonly supersedes?: string;
  readonly dependsOn: ReadonlyArray<string>;
  readonly agent: OrchestratorMcpCommanderAgent;
  readonly isolation: "shared" | "worktree";
  readonly prompt: string;
  readonly acceptance: ReadonlyArray<string>;
  readonly verification: ReadonlyArray<string>;
  readonly reportFormat: ReadonlyArray<string>;
  readonly status: string;
  readonly taskId?: string;
  readonly childThreadId?: string;
  readonly summary?: string;
  readonly changedFiles: ReadonlyArray<string>;
  readonly tests: ReadonlyArray<string>;
  readonly evidence: ReadonlyArray<string>;
  readonly failures: ReadonlyArray<string>;
  readonly stallReason?: string;
  readonly sameErrorCount: number;
  readonly idempotencyKey?: string;
  readonly externalActions: ReadonlyArray<OrchestratorMcpCommanderExternalAction>;
  readonly approval?: OrchestratorMcpCommanderApprovalState;
  readonly heartbeatAt?: string;
  readonly dispatchStatus: string;
  readonly releaseState: string;
  readonly workspaceId?: string;
  readonly workspaceArchivePolicy: string;
  readonly workspaceState: string;
  readonly deliveryMode?: string;
  readonly deliveryOutcome?: string;
  readonly permissionState?: string;
  readonly permissionReason?: string;
  readonly visibility: string;
  readonly toolCatalog: OrchestratorMcpCommanderToolCatalogPolicy;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const AssignmentDbRow = Schema.Struct({
  runId: Schema.String,
  assignmentId: Schema.String,
  dispatchId: Schema.NullOr(Schema.String),
  title: Schema.String,
  kind: Schema.String,
  role: Schema.String,
  attempt: Schema.Number,
  supersedes: Schema.NullOr(Schema.String),
  dependsOn: Schema.fromJsonString(Schema.Array(Schema.String)),
  agent: Schema.fromJsonString(Schema.Unknown),
  isolation: Schema.String,
  prompt: Schema.String,
  acceptance: Schema.fromJsonString(Schema.Array(Schema.String)),
  verification: Schema.fromJsonString(Schema.Array(Schema.String)),
  reportFormat: Schema.fromJsonString(Schema.Array(Schema.String)),
  status: Schema.String,
  taskId: Schema.NullOr(Schema.String),
  childThreadId: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  changedFiles: Schema.fromJsonString(Schema.Array(Schema.String)),
  tests: Schema.fromJsonString(Schema.Array(Schema.String)),
  evidence: Schema.fromJsonString(Schema.Array(Schema.String)),
  failures: Schema.fromJsonString(Schema.Array(Schema.String)),
  stallReason: Schema.NullOr(Schema.String),
  sameErrorCount: Schema.Number,
  idempotencyKey: Schema.NullOr(Schema.String),
  externalActions: Schema.fromJsonString(Schema.Array(Schema.Unknown)),
  approval: Schema.NullOr(Schema.fromJsonString(Schema.Unknown)),
  heartbeatAt: Schema.NullOr(Schema.String),
  dispatchStatus: Schema.String,
  releaseState: Schema.String,
  workspaceId: Schema.NullOr(Schema.String),
  workspaceArchivePolicy: Schema.String,
  workspaceState: Schema.String,
  deliveryMode: Schema.NullOr(Schema.String),
  deliveryOutcome: Schema.NullOr(Schema.String),
  permissionState: Schema.NullOr(Schema.String),
  permissionReason: Schema.NullOr(Schema.String),
  visibility: Schema.String,
  toolCatalog: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const toRecord = (row: typeof AssignmentDbRow.Type): CommanderAssignmentRecord => ({
  runId: row.runId,
  assignmentId: row.assignmentId,
  ...(row.dispatchId === null ? {} : { dispatchId: row.dispatchId }),
  title: row.title,
  kind: row.kind as OrchestratorMcpCommanderTaskKind,
  role: row.role as OrchestratorMcpTaskRole,
  attempt: row.attempt,
  ...(row.supersedes === null ? {} : { supersedes: row.supersedes }),
  dependsOn: row.dependsOn,
  agent: row.agent as OrchestratorMcpCommanderAgent,
  isolation: row.isolation === "worktree" ? "worktree" : "shared",
  prompt: row.prompt,
  acceptance: row.acceptance,
  verification: row.verification,
  reportFormat: row.reportFormat,
  status: row.status,
  ...(row.taskId === null ? {} : { taskId: row.taskId }),
  ...(row.childThreadId === null ? {} : { childThreadId: row.childThreadId }),
  ...(row.summary === null ? {} : { summary: row.summary }),
  changedFiles: row.changedFiles,
  tests: row.tests,
  evidence: row.evidence,
  failures: row.failures,
  ...(row.stallReason === null ? {} : { stallReason: row.stallReason }),
  sameErrorCount: row.sameErrorCount,
  ...(row.idempotencyKey === null ? {} : { idempotencyKey: row.idempotencyKey }),
  externalActions: row.externalActions as ReadonlyArray<OrchestratorMcpCommanderExternalAction>,
  ...(row.approval === null
    ? {}
    : { approval: row.approval as OrchestratorMcpCommanderApprovalState }),
  ...(row.heartbeatAt === null ? {} : { heartbeatAt: row.heartbeatAt }),
  dispatchStatus: row.dispatchStatus,
  releaseState: row.releaseState,
  ...(row.workspaceId === null ? {} : { workspaceId: row.workspaceId }),
  workspaceArchivePolicy: row.workspaceArchivePolicy,
  workspaceState: row.workspaceState,
  ...(row.deliveryMode === null ? {} : { deliveryMode: row.deliveryMode }),
  ...(row.deliveryOutcome === null ? {} : { deliveryOutcome: row.deliveryOutcome }),
  ...(row.permissionState === null ? {} : { permissionState: row.permissionState }),
  ...(row.permissionReason === null ? {} : { permissionReason: row.permissionReason }),
  visibility: row.visibility,
  toolCatalog:
    row.toolCatalog === "{}"
      ? { mode: "default" as const, hiddenTools: [], securityBoundary: false as const }
      : decodeToolCatalog(row.toolCatalog),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const encodeStringArray = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeUnknown = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeStringRecord = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeToolCatalog = Schema.decodeSync(Schema.fromJsonString(ToolCatalogPolicySchema));

const hasEvidence = (item: OrchestratorMcpCommanderFeedback) =>
  (item.changedFiles?.length ?? 0) > 0 ||
  (item.tests?.length ?? 0) > 0 ||
  (item.evidence?.length ?? 0) > 0 ||
  (item.externalActions ?? []).some(
    (action) => action.receipt !== undefined && action.receipt.trim().length > 0,
  );

const normalizeStatus = (status: string) => {
  const lower = status.toLowerCase();
  if (["completed", "complete", "passed", "pass", "done", "success"].includes(lower)) {
    return "completed";
  }
  if (["failed", "failure", "error", "errored"].includes(lower)) return "failed";
  if (["blocked", "waiting", "needs_input"].includes(lower)) return "blocked";
  return lower;
};

export function feedbackFromRecords(
  records: ReadonlyArray<CommanderAssignmentRecord>,
): ReadonlyArray<OrchestratorMcpCommanderFeedback> {
  return records.flatMap((record) =>
    record.summary === undefined
      ? []
      : [
          {
            assignmentId: record.assignmentId,
            ...(record.dispatchId === undefined ? {} : { dispatchId: record.dispatchId }),
            status: record.status,
            summary: record.summary,
            providerInstanceId: record.agent.providerInstanceId,
            model: record.agent.model,
            changedFiles: [...record.changedFiles],
            tests: [...record.tests],
            evidence: [...record.evidence],
            failures: [...record.failures],
            externalActions: [...record.externalActions],
            acknowledged: record.dispatchStatus === "settled",
          },
        ],
  );
}

export class CommanderAssignmentStore extends Context.Service<
  CommanderAssignmentStore,
  {
    readonly ensureRun: (input: {
      readonly runId: string;
      readonly environmentId: string;
      readonly parentThreadId: string;
      readonly goal: string;
      readonly context?: string;
      readonly constraints?: string;
      readonly workspace?: {
        readonly metadata: Readonly<Record<string, string>>;
        readonly archivePolicy: string;
      };
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly getRunWorkspace: (runId: string) => Effect.Effect<
      | {
          readonly runId: string;
          readonly metadata: Readonly<Record<string, string>>;
          readonly archivePolicy: string;
          readonly archivedAt?: string;
        }
      | undefined,
      CommanderAssignmentStoreError
    >;
    readonly listAssignments: (
      runId: string,
    ) => Effect.Effect<ReadonlyArray<CommanderAssignmentRecord>, CommanderAssignmentStoreError>;
    readonly getAssignmentByChildThread: (
      childThreadId: string,
    ) => Effect.Effect<CommanderAssignmentRecord | undefined, CommanderAssignmentStoreError>;
    readonly upsertAssignments: (input: {
      readonly runId: string;
      readonly assignments: ReadonlyArray<OrchestratorMcpCommanderAssignment>;
      readonly approval?: OrchestratorMcpCommanderApprovalState;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly recordFeedback: (input: {
      readonly runId: string;
      readonly feedback: ReadonlyArray<OrchestratorMcpCommanderFeedback>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly recordDispatch: (input: {
      readonly runId: string;
      readonly assignmentId: string;
      readonly taskId: string;
      readonly childThreadId: string | null;
      readonly status: string;
      readonly idempotencyKey?: string;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly recordHeartbeat: (input: {
      readonly runId: string;
      readonly assignmentId: string;
      readonly dispatchId: string;
      readonly heartbeatAt: string;
      readonly summary?: string;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly findByIdempotencyKey: (input: {
      readonly runId: string;
      readonly idempotencyKey: string;
    }) => Effect.Effect<CommanderAssignmentRecord | undefined, CommanderAssignmentStoreError>;
    readonly recordExternalAction: (input: {
      readonly runId: string;
      readonly assignmentId: string;
      readonly action: OrchestratorMcpCommanderExternalAction;
      readonly now: string;
    }) => Effect.Effect<OrchestratorMcpCommanderExternalAction, CommanderAssignmentStoreError>;
    readonly recordDispatchFailure: (input: {
      readonly runId: string;
      readonly assignmentId: string;
      readonly message: string;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly markStalled: (input: {
      readonly runId: string;
      readonly stalled: ReadonlyArray<{
        readonly assignmentId: string;
        readonly reason: string;
        readonly sameErrorCount: number;
      }>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly recordFollowUps: (input: {
      readonly runId: string;
      readonly followUps: ReadonlyArray<OrchestratorMcpCommanderFollowUp>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly recordPendingPermissions: (input: {
      readonly runId: string;
      readonly pendingPermissions: ReadonlyArray<OrchestratorMcpCommanderPendingPermission>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly upsertSchedules: (input: {
      readonly runId: string;
      readonly schedules: ReadonlyArray<OrchestratorMcpCommanderSchedule>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly upsertHeartbeats: (input: {
      readonly runId: string;
      readonly heartbeats: ReadonlyArray<OrchestratorMcpCommanderHeartbeat>;
      readonly now: string;
    }) => Effect.Effect<void, CommanderAssignmentStoreError>;
    readonly listSchedules: (
      runId: string,
    ) => Effect.Effect<
      ReadonlyArray<OrchestratorMcpCommanderSchedule>,
      CommanderAssignmentStoreError
    >;
    readonly listHeartbeats: (
      runId: string,
    ) => Effect.Effect<
      ReadonlyArray<OrchestratorMcpCommanderHeartbeat>,
      CommanderAssignmentStoreError
    >;
    readonly inboxList: () => Effect.Effect<
      ReadonlyArray<InboxMessage>,
      CommanderAssignmentStoreError
    >;
    readonly inboxPost: (input: {
      readonly id: string;
      readonly from: string;
      readonly kind: "report" | "question";
      readonly text: string;
      readonly now: string;
    }) => Effect.Effect<ReadonlyArray<InboxMessage>, CommanderAssignmentStoreError>;
    readonly inboxTransition: (input: {
      readonly id: string;
      readonly status: "answered" | "archived";
      readonly now: string;
    }) => Effect.Effect<ReadonlyArray<InboxMessage>, CommanderAssignmentStoreError>;
  }
>()("t3/commander/CommanderAssignmentStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listRows = SqlSchema.findAll({
    Request: Schema.Struct({ runId: Schema.String }),
    Result: AssignmentDbRow,
    execute: ({ runId }) => sql`
      SELECT
        run_id AS "runId",
        assignment_id AS "assignmentId",
        dispatch_id AS "dispatchId",
        title AS "title",
        kind AS "kind",
        role AS "role",
        attempt AS "attempt",
        supersedes AS "supersedes",
        depends_on AS "dependsOn",
        agent AS "agent",
        isolation AS "isolation",
        prompt AS "prompt",
        acceptance AS "acceptance",
        verification AS "verification",
        report_format AS "reportFormat",
        status AS "status",
        task_id AS "taskId",
        child_thread_id AS "childThreadId",
        summary AS "summary",
        changed_files AS "changedFiles",
        tests AS "tests",
        evidence AS "evidence",
        failures AS "failures",
        stall_reason AS "stallReason",
        same_error_count AS "sameErrorCount",
        idempotency_key AS "idempotencyKey",
        external_actions AS "externalActions",
        approval AS "approval",
        heartbeat_at AS "heartbeatAt",
        dispatch_status AS "dispatchStatus",
        release_state AS "releaseState",
        workspace_id AS "workspaceId",
        workspace_archive_policy AS "workspaceArchivePolicy",
        workspace_state AS "workspaceState",
        delivery_mode AS "deliveryMode",
        delivery_outcome AS "deliveryOutcome",
        permission_state AS "permissionState",
        permission_reason AS "permissionReason",
        visibility,
        tool_catalog AS "toolCatalog",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM commander_assignments
      WHERE run_id = ${runId}
      ORDER BY attempt, assignment_id
    `,
  });

  const mapError = (operation: string) => (cause: unknown) =>
    new CommanderAssignmentStoreError({ operation, cause });

  const loadInbox = () =>
    sql<InboxMessage>`
      SELECT message_id AS "id", sender AS "from", kind, text, status, repeats,
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM commander_inbox ORDER BY created_at, message_id
    `.pipe(
      // Older builds stored the sender verbatim.
      Effect.map((rows) =>
        rows.map((row) => ({
          ...row,
          from: redactCommanderText(row.from),
          text: redactCommanderText(row.text),
        })),
      ),
      Effect.mapError(mapError("inboxList")),
    );

  const event = (input: {
    readonly runId: string;
    readonly assignmentId: string;
    readonly eventType: string;
    readonly detail: string;
    readonly now: string;
  }) => sql`
    INSERT INTO commander_assignment_events (run_id, assignment_id, event_type, detail, created_at)
    VALUES (${input.runId}, ${input.assignmentId}, ${input.eventType}, ${redactCommanderText(input.detail)}, ${input.now})
  `;

  return CommanderAssignmentStore.of({
    ensureRun: Effect.fn("CommanderAssignmentStore.ensureRun")(function (input) {
      const metadata = Object.fromEntries(
        Object.entries(input.workspace?.metadata ?? {}).map(([key, value]) => [
          redactCommanderText(key),
          redactCommanderText(value),
        ]),
      );
      return sql`
        INSERT INTO commander_runs (
          run_id, environment_id, parent_thread_id, goal, context, constraints, workspace_metadata, workspace_archive_policy, created_at, updated_at
        )
        VALUES (
          ${input.runId}, ${input.environmentId}, ${input.parentThreadId}, ${redactCommanderText(input.goal)},
          ${input.context === undefined ? null : redactCommanderText(input.context)}, ${input.constraints === undefined ? null : redactCommanderText(input.constraints)}, ${encodeUnknown(metadata)}, ${input.workspace?.archivePolicy ?? "retain"}, ${input.now}, ${input.now}
        )
        ON CONFLICT (run_id) DO UPDATE SET
          goal = excluded.goal,
          context = excluded.context,
          constraints = excluded.constraints,
          workspace_metadata = excluded.workspace_metadata,
          workspace_archive_policy = excluded.workspace_archive_policy,
          updated_at = excluded.updated_at
      `.pipe(Effect.mapError(mapError("ensureRun")), Effect.asVoid);
    }),

    getRunWorkspace: Effect.fn("CommanderAssignmentStore.getRunWorkspace")(function (runId) {
      return sql`
        SELECT
          run_id AS "runId",
          workspace_metadata AS "metadata",
          workspace_archive_policy AS "archivePolicy",
          workspace_archived_at AS "archivedAt"
        FROM commander_runs
        WHERE run_id = ${runId}
      `.pipe(
        Effect.map((rows) => {
          const row = rows[0] as
            | {
                readonly runId: string;
                readonly metadata: string;
                readonly archivePolicy: string;
                readonly archivedAt: string | null;
              }
            | undefined;
          if (row === undefined) return undefined;
          return {
            runId: row.runId,
            metadata: decodeStringRecord(row.metadata),
            archivePolicy: row.archivePolicy,
            ...(row.archivedAt === null ? {} : { archivedAt: row.archivedAt }),
          };
        }),
        Effect.mapError(mapError("getRunWorkspace")),
      );
    }),

    listAssignments: Effect.fn("CommanderAssignmentStore.listAssignments")(function (runId) {
      return listRows({ runId }).pipe(
        Effect.map((rows) => rows.map(toRecord)),
        Effect.mapError(mapError("listAssignments")),
      );
    }),

    getAssignmentByChildThread: Effect.fn("CommanderAssignmentStore.getAssignmentByChildThread")(
      function (childThreadId) {
        return sql`
          SELECT run_id AS "runId"
          FROM commander_assignments
          WHERE child_thread_id = ${childThreadId}
          LIMIT 1
        `.pipe(
          Effect.flatMap((rows) => {
            const runId = (rows[0] as { readonly runId: string } | undefined)?.runId;
            if (runId === undefined) return Effect.undefined;
            return listRows({ runId }).pipe(
              Effect.map((assignmentRows) =>
                assignmentRows
                  .map(toRecord)
                  .find((record) => record.childThreadId === childThreadId),
              ),
            );
          }),
          Effect.mapError(mapError("getAssignmentByChildThread")),
        );
      },
    ),

    upsertAssignments: Effect.fn("CommanderAssignmentStore.upsertAssignments")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.assignments,
            (assignment) => sql`
              INSERT INTO commander_assignments (
                run_id, assignment_id, dispatch_id, title, kind, role, attempt, supersedes, depends_on,
                agent, isolation, prompt, acceptance, verification, report_format, status,
                changed_files, tests, evidence, failures, approval, dispatch_status, release_state, workspace_id, workspace_archive_policy, workspace_state, visibility, tool_catalog, created_at, updated_at
              )
              VALUES (
                ${input.runId}, ${assignment.id}, ${assignment.dispatchId}, ${redactCommanderText(assignment.title)}, ${assignment.kind},
                ${assignment.role}, ${assignment.attempt}, ${assignment.supersedes ?? null},
                ${encodeStringArray(assignment.dependsOn)}, ${encodeUnknown(assignment.agent)},
                ${assignment.isolation}, ${redactCommanderText(assignment.prompt)}, ${encodeStringArray(redactCommanderStrings(assignment.acceptance))},
                ${encodeStringArray(redactCommanderStrings(assignment.verification))}, ${encodeStringArray(redactCommanderStrings(assignment.reportFormat))},
                'planned', '[]', '[]', '[]', '[]', ${input.approval === undefined ? null : encodeUnknown(input.approval)}, 'planned', 'retained', ${assignment.workspace.id}, ${assignment.workspace.archivePolicy}, 'retained', ${assignment.visibility}, ${encodeUnknown(assignment.toolCatalog)}, ${input.now}, ${input.now}
              )
              ON CONFLICT (run_id, assignment_id) DO UPDATE SET
                dispatch_id = excluded.dispatch_id,
                title = excluded.title,
                kind = excluded.kind,
                role = excluded.role,
                attempt = excluded.attempt,
                supersedes = excluded.supersedes,
                depends_on = excluded.depends_on,
                agent = excluded.agent,
                isolation = excluded.isolation,
                prompt = excluded.prompt,
                acceptance = excluded.acceptance,
                verification = excluded.verification,
                report_format = excluded.report_format,
                approval = excluded.approval,
                workspace_id = excluded.workspace_id,
                workspace_archive_policy = excluded.workspace_archive_policy,
                visibility = excluded.visibility,
                tool_catalog = excluded.tool_catalog,
                workspace_state = CASE
                  WHEN commander_assignments.status = 'completed' AND excluded.workspace_archive_policy = 'archive_on_completion'
                  THEN 'archived'
                  ELSE commander_assignments.workspace_state
                END,
                dispatch_status = CASE
                  WHEN commander_assignments.dispatch_id = excluded.dispatch_id
                  THEN commander_assignments.dispatch_status
                  ELSE 'planned'
                END,
                heartbeat_at = CASE
                  WHEN commander_assignments.dispatch_id = excluded.dispatch_id
                  THEN commander_assignments.heartbeat_at
                  ELSE NULL
                END,
                status = CASE
                  WHEN commander_assignments.dispatch_id = excluded.dispatch_id AND commander_assignments.status IN ('dispatched', 'completed', 'failed', 'blocked', 'stalled')
                  THEN commander_assignments.status
                  ELSE 'planned'
                END,
                updated_at = excluded.updated_at
            `,
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("upsertAssignments")), Effect.asVoid);
    }),

    recordFeedback: Effect.fn("CommanderAssignmentStore.recordFeedback")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.feedback,
            (item) =>
              Effect.gen(function* () {
                const rows = yield* listRows({ runId: input.runId });
                const record = rows
                  .map(toRecord)
                  .find((candidate) => candidate.assignmentId === item.assignmentId);
                if (record === undefined) {
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "rejected_unknown_assignment",
                    detail: item.summary,
                    now: input.now,
                  });
                  return;
                }
                if (
                  item.dispatchId !== undefined &&
                  record?.dispatchId !== undefined &&
                  item.dispatchId !== record.dispatchId
                ) {
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "rejected_stale_dispatch",
                    detail: `${item.dispatchId} != ${record.dispatchId}`,
                    now: input.now,
                  });
                  return;
                }
                if (item.status.toLowerCase() === "heartbeat") {
                  yield* sql`
                    UPDATE commander_assignments
                    SET
                      status = CASE WHEN status = 'planned' THEN 'dispatched' ELSE status END,
                      summary = ${redactCommanderText(item.summary)},
                      heartbeat_at = ${item.heartbeatAt ?? input.now},
                      dispatch_status = 'active',
                      updated_at = ${input.now}
                    WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                  `;
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "heartbeat",
                    detail: item.summary,
                    now: input.now,
                  });
                  return;
                }
                const normalized = normalizeStatus(item.status);
                const emptySuccess =
                  normalized === "completed" &&
                  item.summary.trim().length === 0 &&
                  !hasEvidence(item);
                const nextStatus =
                  normalized === "completed" && (!hasEvidence(item) || emptySuccess)
                    ? "needs_evidence"
                    : normalized;
                const clearStall = nextStatus === "completed";
                yield* sql`
                  UPDATE commander_assignments
                  SET
                    status = ${nextStatus},
                    summary = ${redactCommanderText(item.summary)},
                    changed_files = ${encodeStringArray(redactCommanderStrings(item.changedFiles))},
                    tests = ${encodeStringArray(redactCommanderStrings(item.tests))},
                    evidence = ${encodeStringArray(redactCommanderStrings(item.evidence))},
                    failures = ${encodeStringArray(
                      redactCommanderStrings(
                        emptySuccess
                          ? [
                              ...(item.failures ?? []),
                              "Empty success report: no summary or evidence; not accepted as completed.",
                            ]
                          : (item.failures ?? []),
                      ),
                    )},
                    external_actions = ${encodeUnknown((item.externalActions ?? []).map((action) => ({ ...action, ...(action.receipt === undefined ? {} : { receipt: redactCommanderText(action.receipt) }) })))},
                    stall_reason = CASE WHEN ${clearStall ? 1 : 0} = 1 THEN NULL ELSE stall_reason END,
                    same_error_count = CASE WHEN ${clearStall ? 1 : 0} = 1 THEN 0 ELSE same_error_count END,
                    dispatch_status = 'settled',
                    release_state = CASE WHEN ${nextStatus} = 'completed' THEN 'released' ELSE 'retained' END,
                    workspace_state = CASE WHEN ${nextStatus} = 'completed' AND workspace_archive_policy = 'archive_on_completion' THEN 'archived' ELSE 'retained' END,
                    updated_at = ${input.now}
                  WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                `;
                yield* event({
                  runId: input.runId,
                  assignmentId: item.assignmentId,
                  eventType: "feedback",
                  detail: `${item.status}: ${item.summary}`,
                  now: input.now,
                });
              }),
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("recordFeedback")), Effect.asVoid);
    }),

    recordDispatch: Effect.fn("CommanderAssignmentStore.recordDispatch")(function (input) {
      return sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`
              UPDATE commander_assignments
              SET
                status = 'dispatched',
                task_id = ${input.taskId},
                child_thread_id = ${input.childThreadId},
                idempotency_key = ${input.idempotencyKey ?? null},
                summary = ${input.status},
                heartbeat_at = ${input.now},
                dispatch_status = 'active',
                release_state = 'retained',
                updated_at = ${input.now}
              WHERE run_id = ${input.runId} AND assignment_id = ${input.assignmentId}
            `;
            yield* event({
              runId: input.runId,
              assignmentId: input.assignmentId,
              eventType: "dispatched",
              detail: `${input.taskId}:${input.status}`,
              now: input.now,
            });
          }),
        )
        .pipe(Effect.mapError(mapError("recordDispatch")), Effect.asVoid);
    }),

    recordHeartbeat: Effect.fn("CommanderAssignmentStore.recordHeartbeat")(function (input) {
      return sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* listRows({ runId: input.runId });
            const record = rows
              .map(toRecord)
              .find((candidate) => candidate.assignmentId === input.assignmentId);
            if (record?.dispatchId !== undefined && record.dispatchId !== input.dispatchId) {
              yield* event({
                runId: input.runId,
                assignmentId: input.assignmentId,
                eventType: "rejected_stale_dispatch",
                detail: `${input.dispatchId} != ${record.dispatchId}`,
                now: input.now,
              });
              return;
            }
            yield* sql`
              UPDATE commander_assignments
              SET
                status = CASE WHEN status = 'planned' THEN 'dispatched' ELSE status END,
                summary = ${input.summary === undefined ? "heartbeat" : redactCommanderText(input.summary)},
                heartbeat_at = ${input.heartbeatAt},
                dispatch_status = 'active',
                updated_at = ${input.now}
              WHERE run_id = ${input.runId} AND assignment_id = ${input.assignmentId}
            `;
            yield* event({
              runId: input.runId,
              assignmentId: input.assignmentId,
              eventType: "heartbeat",
              detail: input.summary ?? input.heartbeatAt,
              now: input.now,
            });
          }),
        )
        .pipe(Effect.mapError(mapError("recordHeartbeat")), Effect.asVoid);
    }),

    findByIdempotencyKey: Effect.fn("CommanderAssignmentStore.findByIdempotencyKey")(
      function (input) {
        return listRows({ runId: input.runId }).pipe(
          Effect.map((rows) =>
            rows.map(toRecord).find((record) => record.idempotencyKey === input.idempotencyKey),
          ),
          Effect.mapError(mapError("findByIdempotencyKey")),
        );
      },
    ),

    recordExternalAction: Effect.fn("CommanderAssignmentStore.recordExternalAction")(
      function (input) {
        return Effect.gen(function* () {
          const rows = yield* listRows({ runId: input.runId });
          const record = rows
            .map(toRecord)
            .find((item) => item.assignmentId === input.assignmentId);
          const existing = record?.externalActions.find(
            (action) => action.idempotencyKey === input.action.idempotencyKey,
          );
          if (existing !== undefined) return existing;
          const next = [...(record?.externalActions ?? []), input.action];
          yield* sql`
            UPDATE commander_assignments
            SET external_actions = ${encodeUnknown(next)}, updated_at = ${input.now}
            WHERE run_id = ${input.runId} AND assignment_id = ${input.assignmentId}
          `;
          yield* event({
            runId: input.runId,
            assignmentId: input.assignmentId,
            eventType: "external_action",
            detail: `${input.action.kind}:${input.action.idempotencyKey}:${input.action.receipt ?? ""}`,
            now: input.now,
          });
          return input.action;
        }).pipe(Effect.mapError(mapError("recordExternalAction")));
      },
    ),

    recordDispatchFailure: Effect.fn("CommanderAssignmentStore.recordDispatchFailure")(
      function (input) {
        return sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`
                UPDATE commander_assignments
                SET
                  status = 'blocked',
                  summary = ${input.message},
                  failures = ${encodeStringArray([input.message])},
                  updated_at = ${input.now}
                WHERE run_id = ${input.runId} AND assignment_id = ${input.assignmentId}
              `;
              yield* event({
                runId: input.runId,
                assignmentId: input.assignmentId,
                eventType: "dispatch_failed",
                detail: input.message,
                now: input.now,
              });
            }),
          )
          .pipe(Effect.mapError(mapError("recordDispatchFailure")), Effect.asVoid);
      },
    ),

    markStalled: Effect.fn("CommanderAssignmentStore.markStalled")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.stalled,
            (item) =>
              Effect.gen(function* () {
                yield* sql`
                  UPDATE commander_assignments
                  SET
                    status = 'stalled',
                    summary = ${item.reason},
                    stall_reason = ${item.reason},
                    same_error_count = ${item.sameErrorCount},
                    dispatch_status = 'stalled',
                    release_state = CASE WHEN task_id IS NULL AND child_thread_id IS NULL THEN 'released' ELSE 'retained' END,
                    updated_at = ${input.now}
                  WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                `;
                yield* event({
                  runId: input.runId,
                  assignmentId: item.assignmentId,
                  eventType: "stalled",
                  detail: item.reason,
                  now: input.now,
                });
              }),
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("markStalled")), Effect.asVoid);
    }),

    recordFollowUps: Effect.fn("CommanderAssignmentStore.recordFollowUps")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.followUps,
            (item) =>
              Effect.gen(function* () {
                if (
                  item.deliveryOutcome === "rejected_stale_dispatch" ||
                  item.deliveryOutcome === "rejected_unknown_assignment"
                ) {
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "followup_rejected_stale_dispatch",
                    detail: item.prompt,
                    now: input.now,
                  });
                  return;
                }
                const rows = yield* listRows({ runId: input.runId });
                const existing = rows
                  .map(toRecord)
                  .find((candidate) => candidate.assignmentId === item.assignmentId);
                if (existing === undefined) {
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "followup_rejected_unknown_assignment",
                    detail: item.prompt,
                    now: input.now,
                  });
                  return;
                }
                if (
                  item.deliveryOutcome === "already_settled" ||
                  ((item.deliveryMode === "interrupt" || item.deliveryMode === "restart") &&
                    (existing.dispatchStatus === "settled" ||
                      existing.dispatchStatus === "superseded" ||
                      existing.status === "completed" ||
                      existing.status === "failed"))
                ) {
                  // Idempotent stop: record exists, no live runtime to stop, status untouched.
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "followup_already_settled",
                    detail: `${item.deliveryMode}:${item.prompt}`,
                    now: input.now,
                  });
                  return;
                }
                if (item.deliveryMode === "interrupt" || item.deliveryMode === "restart") {
                  yield* sql`
                    UPDATE commander_assignments
                    SET
                      status = 'blocked',
                      summary = ${redactCommanderText(item.prompt)},
                      dispatch_status = 'superseded',
                      delivery_mode = ${item.deliveryMode},
                      delivery_outcome = ${item.deliveryOutcome},
                      updated_at = ${input.now}
                    WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                  `;
                } else {
                  yield* sql`
                    UPDATE commander_assignments
                    SET
                      delivery_mode = ${item.deliveryMode},
                      delivery_outcome = ${item.deliveryOutcome},
                      updated_at = ${input.now}
                    WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                  `;
                }
                yield* event({
                  runId: input.runId,
                  assignmentId: item.assignmentId,
                  eventType: "followup",
                  detail: `${item.deliveryMode}:${item.deliveryOutcome}:${item.prompt}`,
                  now: input.now,
                });
              }),
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("recordFollowUps")), Effect.asVoid);
    }),

    recordPendingPermissions: Effect.fn("CommanderAssignmentStore.recordPendingPermissions")(
      function (input) {
        return sql
          .withTransaction(
            Effect.forEach(
              input.pendingPermissions,
              (item) =>
                Effect.gen(function* () {
                  yield* sql`
                    UPDATE commander_assignments
                    SET
                      status = CASE WHEN status = 'completed' THEN status ELSE 'blocked' END,
                      permission_state = ${item.status},
                      permission_reason = ${redactCommanderText(item.reason)},
                      updated_at = ${input.now}
                    WHERE run_id = ${input.runId} AND assignment_id = ${item.assignmentId}
                  `;
                  yield* event({
                    runId: input.runId,
                    assignmentId: item.assignmentId,
                    eventType: "pending_permission",
                    detail: `${item.status}:${item.requestedLevel}:${item.reason}`,
                    now: input.now,
                  });
                }),
              { discard: true },
            ),
          )
          .pipe(Effect.mapError(mapError("recordPendingPermissions")), Effect.asVoid);
      },
    ),

    upsertSchedules: Effect.fn("CommanderAssignmentStore.upsertSchedules")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.schedules,
            (item) =>
              sql`
                INSERT INTO commander_schedules (
                  run_id, schedule_id, cron, enabled, next_run_id, status, archive_on_finish, created_at, updated_at
                )
                VALUES (
                  ${input.runId}, ${item.id}, ${item.cron}, ${item.enabled ? 1 : 0}, ${item.nextRunId}, ${item.status}, ${item.archiveOnFinish ? 1 : 0}, ${input.now}, ${input.now}
                )
                ON CONFLICT (run_id, schedule_id) DO UPDATE SET
                  cron = excluded.cron,
                  enabled = excluded.enabled,
                  next_run_id = excluded.next_run_id,
                  status = excluded.status,
                  archive_on_finish = excluded.archive_on_finish,
                  updated_at = excluded.updated_at
              `,
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("upsertSchedules")), Effect.asVoid);
    }),

    upsertHeartbeats: Effect.fn("CommanderAssignmentStore.upsertHeartbeats")(function (input) {
      return sql
        .withTransaction(
          Effect.forEach(
            input.heartbeats,
            (item) =>
              sql`
                INSERT INTO commander_heartbeats (
                  run_id, heartbeat_id, assignment_id, dispatch_id, cron, prompt, status, expires_at, max_wakes, wake_count, created_at, updated_at
                )
                VALUES (
                  ${input.runId}, ${item.id}, ${item.assignmentId}, ${item.dispatchId}, ${item.cron}, ${redactCommanderText(item.prompt)}, ${item.status}, ${item.expiresAt ?? null}, ${item.maxWakes}, ${item.wakeCount}, ${input.now}, ${input.now}
                )
                ON CONFLICT (run_id, heartbeat_id) DO UPDATE SET
                  assignment_id = excluded.assignment_id,
                  dispatch_id = excluded.dispatch_id,
                  cron = excluded.cron,
                  prompt = excluded.prompt,
                  status = excluded.status,
                  expires_at = excluded.expires_at,
                  max_wakes = excluded.max_wakes,
                  wake_count = excluded.wake_count,
                  updated_at = excluded.updated_at
              `,
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(mapError("upsertHeartbeats")), Effect.asVoid);
    }),

    listSchedules: Effect.fn("CommanderAssignmentStore.listSchedules")(function (runId) {
      return sql`
        SELECT
          schedule_id AS "id",
          cron,
          enabled,
          next_run_id AS "nextRunId",
          status,
          archive_on_finish AS "archiveOnFinish"
        FROM commander_schedules
        WHERE run_id = ${runId}
        ORDER BY schedule_id
      `.pipe(
        Effect.map((rows) =>
          (
            rows as ReadonlyArray<{
              readonly id: string;
              readonly cron: string;
              readonly enabled: number;
              readonly nextRunId: string;
              readonly status: OrchestratorMcpCommanderSchedule["status"];
              readonly archiveOnFinish: number;
            }>
          ).map((row) => ({
            id: row.id,
            cron: row.cron,
            enabled: row.enabled === 1,
            nextRunId: row.nextRunId,
            status: row.status,
            archiveOnFinish: row.archiveOnFinish === 1,
          })),
        ),
        Effect.mapError(mapError("listSchedules")),
      );
    }),

    listHeartbeats: Effect.fn("CommanderAssignmentStore.listHeartbeats")(function (runId) {
      return sql`
        SELECT
          heartbeat_id AS "id",
          assignment_id AS "assignmentId",
          dispatch_id AS "dispatchId",
          cron,
          prompt,
          status,
          expires_at AS "expiresAt",
          max_wakes AS "maxWakes",
          wake_count AS "wakeCount"
        FROM commander_heartbeats
        WHERE run_id = ${runId}
        ORDER BY heartbeat_id
      `.pipe(
        Effect.map((rows) =>
          (
            rows as ReadonlyArray<{
              readonly id: string;
              readonly assignmentId: string;
              readonly dispatchId: string;
              readonly cron: string;
              readonly prompt: string;
              readonly status: OrchestratorMcpCommanderHeartbeat["status"];
              readonly expiresAt: string | null;
              readonly maxWakes: number;
              readonly wakeCount: number;
            }>
          ).map((row) => ({
            id: row.id,
            assignmentId: row.assignmentId,
            dispatchId: row.dispatchId,
            cron: row.cron,
            prompt: row.prompt,
            status: row.status,
            ...(row.expiresAt === null ? {} : { expiresAt: row.expiresAt }),
            maxWakes: row.maxWakes,
            wakeCount: row.wakeCount,
          })),
        ),
        Effect.mapError(mapError("listHeartbeats")),
      );
    }),

    inboxList: Effect.fn("CommanderAssignmentStore.inboxList")(function () {
      return loadInbox();
    }),

    inboxPost: Effect.fn("CommanderAssignmentStore.inboxPost")(function (input) {
      return Effect.gen(function* () {
        const current = yield* loadInbox();
        const next = inboxPost(current, {
          id: input.id,
          from: redactCommanderText(input.from),
          kind: input.kind,
          text: redactCommanderText(input.text),
          createdAt: input.now,
        });
        yield* sql`DELETE FROM commander_inbox`.pipe(Effect.mapError(mapError("inboxPost")));
        for (const message of next) {
          yield* sql`
            INSERT INTO commander_inbox (message_id, sender, kind, text, status, repeats, created_at, updated_at)
            VALUES (${message.id}, ${message.from}, ${message.kind}, ${message.text}, ${message.status}, ${message.repeats}, ${message.createdAt}, ${message.updatedAt})
          `.pipe(Effect.mapError(mapError("inboxPost")));
        }
        return next;
      }).pipe(sql.withTransaction, Effect.mapError(mapError("inboxPost")));
    }),

    inboxTransition: Effect.fn("CommanderAssignmentStore.inboxTransition")(function (input) {
      return Effect.gen(function* () {
        const current = yield* loadInbox();
        const next = inboxTransition(current, input.id, input.status, input.now);
        yield* sql`
          UPDATE commander_inbox SET status = ${input.status}, updated_at = ${input.now}
          WHERE message_id = ${input.id} AND status = 'pending'
        `.pipe(Effect.mapError(mapError("inboxTransition")));
        return next;
      });
    }),
  });
});

export const layer = Layer.effect(CommanderAssignmentStore, make);
