import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Idempotent: commander migrations were renumbered for the upstream v0.1.15 baseline (commander ids 134-143), so an upgraded database may already have these columns.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const commander_assignmentsColumns = new Set(
    (yield* sql<{ readonly name: string }>`PRAGMA table_info(commander_assignments)`).map(
      (row) => row.name,
    ),
  );
  if (!commander_assignmentsColumns.has("dispatch_id")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN dispatch_id TEXT`;
  }
  if (!commander_assignmentsColumns.has("heartbeat_at")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN heartbeat_at TEXT`;
  }
  if (!commander_assignmentsColumns.has("dispatch_status")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'planned'`;
  }
  if (!commander_assignmentsColumns.has("release_state")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN release_state TEXT NOT NULL DEFAULT 'retained'`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS commander_assignments_dispatch_idx ON commander_assignments (run_id, dispatch_id)`;
});
