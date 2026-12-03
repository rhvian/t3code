import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import Migration0120 from "../persistence/Migrations/120_CommanderAssignments.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as CommanderAssignmentStore from "./CommanderAssignmentStore.ts";

const layer = it.layer(
  CommanderAssignmentStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
);

const assignment = {
  id: "recon",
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
  },
  isolation: "shared" as const,
  prompt: "Find the failure.",
  acceptance: ["The failure is reproduced."],
  verification: ["Run the reproduction."],
  reportFormat: ["Outcome: completed, blocked, or failed."],
};

layer("CommanderAssignmentStore", (it) => {
  it.effect("persists assignments, dispatch receipts, and feedback", () =>
    Effect.gen(function* () {
      yield* Migration0120;
      const store = yield* CommanderAssignmentStore.CommanderAssignmentStore;
      const now = "2026-12-03T00:00:00.000Z";

      yield* store.ensureRun({
        runId: "run-1",
        environmentId: "env-1",
        parentThreadId: "thread-1",
        goal: "Fix the failing parser test",
        now,
      });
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

      yield* store.recordFeedback({
        runId: "run-1",
        feedback: [
          {
            assignmentId: "recon",
            status: "completed",
            summary: "The parser fails on empty input.",
            changedFiles: ["src/parser.ts"],
            tests: ["parser reproduction failed as expected"],
            evidence: ["diff shows parser empty-input guard"],
          },
        ],
        now,
      });

      const completed = yield* store.listAssignments("run-1");
      assert.equal(completed[0]?.status, "completed");
      assert.deepEqual(
        CommanderAssignmentStore.feedbackFromRecords(completed).map((item) => item.summary),
        ["The parser fails on empty input."],
      );
      assert.deepEqual(completed[0]?.evidence, ["diff shows parser empty-input guard"]);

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
    }),
  );
});
