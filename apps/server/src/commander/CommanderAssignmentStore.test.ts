import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import Migration0186 from "../persistence/Migrations/186_CommanderAssignments.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as CommanderAssignmentStore from "./CommanderAssignmentStore.ts";

const layer = it.layer(
  CommanderAssignmentStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
);

const assignment = {
  id: "recon",
  dispatchId: "dispatch:run-1:recon:1",
  title: "Reproduce and locate the failure",
  kind: "research" as const,
  role: "research" as const,
  attempt: 1,
  dependsOn: [],
  agent: {
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    driverKind: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    model: "opus",
    reason: "Research work matches the strongest reasoning model.",
    requestedEffort: "high" as const,
    effectiveEffort: "high" as const,
    effortDowngraded: false,
    visibility: "background" as const,
    toolCatalog: {
      mode: "commander_no_dispatch" as const,
      hiddenTools: ["commander_dispatch"],
      securityBoundary: false as const,
    },
  },
  isolation: "shared" as const,
  visibility: "background" as const,
  toolCatalog: {
    mode: "commander_no_dispatch" as const,
    hiddenTools: ["commander_dispatch"],
    securityBoundary: false as const,
  },
  workspace: {
    id: "run-1",
    isolation: "shared" as const,
    archivePolicy: "archive_on_completion" as const,
  },
  prompt: "Find the failure.",
  acceptance: ["The failure is reproduced."],
  verification: ["Run the reproduction."],
  reportFormat: ["Outcome: completed, blocked, or failed."],
  heartbeatIntervalMinutes: 5,
  workerContract: {
    completion: "Send exactly one completion report for this dispatch.",
    ask: "Ask the commander when blocked.",
    heartbeat: "Report heartbeat during long active work.",
    evidence: ["Changed files or an explicit none."],
  },
};

layer("CommanderAssignmentStore", (it) => {
  it.effect("redacts senders and bodies before storing and collapsing inbox reports", () =>
    Effect.gen(function* () {
      const store = yield* CommanderAssignmentStore.CommanderAssignmentStore;
      const sql = yield* SqlClient.SqlClient;
      const post = {
        id: "report",
        from: "token=fakeSender",
        text: "password=fakeBody",
        kind: "report" as const,
        now: "2026-12-03T00:00:00.000Z",
      };
      yield* store.inboxPost(post);
      const reports = yield* store.inboxPost({ ...post, id: "repeat" });
      assert.equal(reports.length, 1);
      assert.equal(reports[0]?.repeats, 2);
      const [row] = yield* sql`SELECT sender, text FROM commander_inbox WHERE message_id='report'`;
      assert.equal(row?.sender, "token=[redacted]");
      assert.equal(row?.text, "password=[redacted]");
      yield* store.inboxTransition({ id: "report", status: "answered", now: post.now });
      assert.equal((yield* store.inboxList())[0]?.status, "answered");
    }),
  );

  it.effect("persists assignments, dispatch receipts, and feedback", () =>
    Effect.gen(function* () {
      yield* Migration0186;
      const store = yield* CommanderAssignmentStore.CommanderAssignmentStore;
      const now = "2026-12-03T00:00:00.000Z";

      yield* store.ensureRun({
        runId: "run-1",
        environmentId: "env-1",
        parentThreadId: "thread-1",
        goal: "Fix the failing parser test",
        workspace: {
          metadata: { issues: "parser-123", summary: "Parser empty input" },
          archivePolicy: "archive_on_completion",
        },
        now,
      });
      const runWorkspace = yield* store.getRunWorkspace("run-1");
      assert.equal(runWorkspace?.metadata.issues, "parser-123");
      assert.equal(runWorkspace?.archivePolicy, "archive_on_completion");
      yield* store.upsertAssignments({
        runId: "run-1",
        assignments: [assignment],
        approval: {
          requestedLevel: "full-access",
          effectiveLevel: "approval-required",
          levelSource: "parent-thread",
          engineCap: "auto",
          downgraded: true,
          reason:
            "Requested full-access exceeds the parent or engine cap; using approval-required.",
        },
        now,
      });
      yield* store.recordDispatch({
        runId: "run-1",
        assignmentId: "recon",
        taskId: "task-1",
        childThreadId: "thread-child-1",
        status: "running",
        idempotencyKey: "dispatch-1",
        now,
      });
      const byKey = yield* store.findByIdempotencyKey({
        runId: "run-1",
        idempotencyKey: "dispatch-1",
      });
      assert.equal(byKey?.taskId, "task-1");
      const firstReceipt = yield* store.recordExternalAction({
        runId: "run-1",
        assignmentId: "recon",
        action: { kind: "git_push", idempotencyKey: "push-1", receipt: "commit-abc" },
        now,
      });
      const duplicateReceipt = yield* store.recordExternalAction({
        runId: "run-1",
        assignmentId: "recon",
        action: { kind: "git_push", idempotencyKey: "push-1", receipt: "commit-other" },
        now,
      });
      assert.equal(firstReceipt.receipt, "commit-abc");
      assert.equal(duplicateReceipt.receipt, "commit-abc");

      const dispatched = yield* store.listAssignments("run-1");
      assert.equal(dispatched[0]?.status, "dispatched");
      assert.equal(dispatched[0]?.taskId, "task-1");
      assert.equal(dispatched[0]?.childThreadId, "thread-child-1");
      assert.equal(dispatched[0]?.approval?.effectiveLevel, "approval-required");
      assert.equal(dispatched[0]?.approval?.downgraded, true);
      assert.equal(dispatched[0]?.dispatchId, "dispatch:run-1:recon:1");
      assert.equal(dispatched[0]?.dispatchStatus, "active");
      assert.equal(dispatched[0]?.heartbeatAt, now);

      yield* store.recordHeartbeat({
        runId: "run-1",
        assignmentId: "recon",
        dispatchId: "dispatch:run-1:recon:1",
        heartbeatAt: "2026-12-03T00:05:00.000Z",
        summary: "Still reproducing.",
        now: "2026-12-03T00:05:00.000Z",
      });
      const heartbeat = yield* store.listAssignments("run-1");
      assert.equal(heartbeat[0]?.heartbeatAt, "2026-12-03T00:05:00.000Z");
      assert.equal(heartbeat[0]?.summary, "Still reproducing.");

      yield* store.recordFollowUps({
        runId: "run-1",
        followUps: [
          {
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:1",
            deliveryMode: "steer",
            deliveryOutcome: "steered",
            prompt: "Check empty input first.",
          },
        ],
        now,
      });
      yield* store.recordPendingPermissions({
        runId: "run-1",
        pendingPermissions: [
          {
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:1",
            requestedLevel: "full-access",
            effectiveLevel: "approval-required",
            reason: "Needs approval.",
            status: "above_cap",
          },
        ],
        now,
      });
      const followUpState = yield* store.listAssignments("run-1");
      assert.equal(followUpState[0]?.deliveryMode, "steer");
      assert.equal(followUpState[0]?.deliveryOutcome, "steered");
      assert.equal(followUpState[0]?.permissionState, "above_cap");
      assert.equal(followUpState[0]?.status, "blocked");

      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          {
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:0",
            status: "completed",
            summary: "Old attempt finished late.",
            evidence: ["stale evidence"],
          },
        ],
        now,
      });
      const staleRejected = yield* store.listAssignments("run-1");
      assert.equal(staleRejected[0]?.status, "blocked");
      assert.equal(staleRejected[0]?.summary, "Still reproducing.");

      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          {
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:1",
            status: "completed",
            summary: "The parser fails on empty input.",
            changedFiles: ["src/parser.ts"],
            tests: ["parser reproduction failed as expected"],
            evidence: ["diff shows parser empty-input guard"],
          },
        ],
        now,
      });

      yield* store.upsertSchedules({
        runId: "run-1",
        schedules: [
          {
            id: "nightly",
            cron: "0 2 * * *",
            enabled: true,
            nextRunId: "run-1:schedule:nightly:1",
            status: "scheduled",
            archiveOnFinish: true,
          },
        ],
        now,
      });
      yield* store.upsertHeartbeats({
        runId: "run-1",
        heartbeats: [
          {
            id: "recon-heartbeat",
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:1",
            cron: "*/10 * * * *",
            prompt: "Continue recon.",
            status: "active",
            maxWakes: 3,
            wakeCount: 1,
          },
        ],
        now,
      });
      const schedules = yield* store.listSchedules("run-1");
      assert.equal(schedules[0]?.nextRunId, "run-1:schedule:nightly:1");
      const heartbeats = yield* store.listHeartbeats("run-1");
      assert.equal(heartbeats[0]?.assignmentId, "recon");
      assert.equal(heartbeats[0]?.wakeCount, 1);

      const completed = yield* store.listAssignments("run-1");
      assert.equal(completed[0]?.status, "completed");
      assert.deepEqual(
        CommanderAssignmentStore.feedbackFromRecords(completed).map((item) => item.summary),
        ["The parser fails on empty input."],
      );
      assert.deepEqual(completed[0]?.evidence, ["diff shows parser empty-input guard"]);
      assert.equal(completed[0]?.dispatchStatus, "settled");
      assert.equal(completed[0]?.releaseState, "released");
      assert.equal(completed[0]?.workspaceId, "run-1");
      assert.equal(completed[0]?.workspaceState, "archived");
      assert.equal(completed[0]?.visibility, "background");
      assert.equal(completed[0]?.toolCatalog.mode, "commander_no_dispatch");
      const byChild = yield* store.getAssignmentByChildThread("thread-child-1");
      assert.equal(byChild?.assignmentId, "recon");

      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          {
            assignmentId: "recon",
            status: "completed",
            summary: "Done, trust me. api_key=sk-testsecret1234567890",
          },
        ],
        now,
      });
      const needsEvidence = yield* store.listAssignments("run-1");
      assert.equal(needsEvidence[0]?.status, "needs_evidence");
      assert.notInclude(needsEvidence[0]?.summary ?? "", "sk-testsecret1234567890");

      yield* store.markStalled({
        runId: "run-1",
        stalled: [
          {
            assignmentId: "recon",
            reason: "Same error repeated 3 times; stopping this node instead of retrying.",
            sameErrorCount: 3,
          },
        ],
        now,
      });

      const stalled = yield* store.listAssignments("run-1");
      assert.equal(stalled[0]?.status, "stalled");
      assert.equal(stalled[0]?.sameErrorCount, 3);
      assert.include(stalled[0]?.stallReason ?? "", "Same error repeated");
      // Empty success is not completion; unknown reports are dropped.
      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          { assignmentId: "recon", status: "completed", summary: "" },
          { assignmentId: "ghost", status: "completed", summary: "Done." },
        ],
        now,
      });
      const emptySuccess = yield* store.listAssignments("run-1");
      assert.equal(emptySuccess[0]?.status, "needs_evidence");
      assert.include(emptySuccess[0]?.failures.join(" ") ?? "", "Empty success");

      // Idempotent stop on a settled assignment leaves status untouched.
      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          {
            assignmentId: "recon",
            status: "completed",
            summary: "Reproduced.",
            evidence: ["parser test failed"],
          },
        ],
        now,
      });
      yield* store.recordFollowUps({
        runId: "run-1",
        followUps: [
          {
            assignmentId: "recon",
            dispatchId: "dispatch:run-1:recon:1",
            deliveryMode: "interrupt",
            deliveryOutcome: "interrupted",
            prompt: "Stop.",
          },
          {
            assignmentId: "ghost",
            dispatchId: "dispatch:ghost",
            deliveryMode: "interrupt",
            deliveryOutcome: "interrupted",
            prompt: "Stop.",
          },
        ],
        now,
      });
      const afterStop = yield* store.listAssignments("run-1");
      assert.equal(afterStop[0]?.status, "completed");
      assert.equal(afterStop.length, 1);
      assert.equal(CommanderAssignmentStore.feedbackFromRecords(afterStop)[0]?.acknowledged, true);
    }),
  );
});
