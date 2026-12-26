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
  const commander_runsColumns = new Set(
    (yield* sql<{ readonly name: string }>`PRAGMA table_info(commander_runs)`).map(
      (row) => row.name,
    ),
  );
  if (!commander_runsColumns.has("workspace_metadata")) {
    yield* sql`ALTER TABLE commander_runs ADD COLUMN workspace_metadata TEXT NOT NULL DEFAULT '{}'`;
  }
  if (!commander_runsColumns.has("workspace_archive_policy")) {
    yield* sql`ALTER TABLE commander_runs ADD COLUMN workspace_archive_policy TEXT NOT NULL DEFAULT 'retain'`;
  }
  if (!commander_runsColumns.has("workspace_archived_at")) {
    yield* sql`ALTER TABLE commander_runs ADD COLUMN workspace_archived_at TEXT`;
  }
  if (!commander_assignmentsColumns.has("workspace_id")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN workspace_id TEXT`;
  }
  if (!commander_assignmentsColumns.has("workspace_archive_policy")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN workspace_archive_policy TEXT NOT NULL DEFAULT 'retain'`;
  }
  if (!commander_assignmentsColumns.has("workspace_state")) {
    yield* sql`ALTER TABLE commander_assignments ADD COLUMN workspace_state TEXT NOT NULL DEFAULT 'retained'`;
  }
});
