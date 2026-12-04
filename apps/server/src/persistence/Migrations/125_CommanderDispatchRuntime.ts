import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN dispatch_id TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN heartbeat_at TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'planned'
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN release_state TEXT NOT NULL DEFAULT 'retained'
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS commander_assignments_dispatch_idx
    ON commander_assignments (run_id, dispatch_id)
  `;
});
