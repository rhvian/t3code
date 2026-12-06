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
  if (!commander_assignmentsColumns.has("stall_reason")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN stall_reason TEXT`;
  }
  if (!commander_assignmentsColumns.has("same_error_count")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN same_error_count INTEGER NOT NULL DEFAULT 0`;
  }
});
