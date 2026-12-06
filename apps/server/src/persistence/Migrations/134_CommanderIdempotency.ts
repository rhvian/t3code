import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Idempotent: commander migrations were renumbered 120-129 -> 131-140 for the
// upstream v0.1.14 baseline, so an upgraded database may already have these columns.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const commander_assignmentsColumns = new Set(
    (yield* sql<{ readonly name: string }>`PRAGMA table_info(commander_assignments)`).map(
      (row) => row.name,
    ),
  );
  if (!commander_assignmentsColumns.has("idempotency_key")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN idempotency_key TEXT`;
  }
  if (!commander_assignmentsColumns.has("external_actions")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN external_actions TEXT NOT NULL DEFAULT '[]'`;
  }
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS commander_assignments_idempotency_idx ON commander_assignments (run_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
});
