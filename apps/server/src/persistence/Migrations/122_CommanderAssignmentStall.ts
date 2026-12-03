import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN stall_reason TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN same_error_count INTEGER NOT NULL DEFAULT 0
  `;
});
