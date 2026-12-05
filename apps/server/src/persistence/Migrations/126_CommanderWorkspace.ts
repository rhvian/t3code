import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_runs
    ADD COLUMN workspace_metadata TEXT NOT NULL DEFAULT '{}'
  `;

  yield* sql`
    ALTER TABLE commander_runs
    ADD COLUMN workspace_archive_policy TEXT NOT NULL DEFAULT 'retain'
  `;

  yield* sql`
    ALTER TABLE commander_runs
    ADD COLUMN workspace_archived_at TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN workspace_id TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN workspace_archive_policy TEXT NOT NULL DEFAULT 'retain'
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN workspace_state TEXT NOT NULL DEFAULT 'retained'
  `;
});
