import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN idempotency_key TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN external_actions TEXT NOT NULL DEFAULT '[]'
  `;

  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS commander_assignments_idempotency_idx
    ON commander_assignments (run_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL
  `;
});
