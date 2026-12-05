import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN delivery_mode TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN delivery_outcome TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN permission_state TEXT
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN permission_reason TEXT
  `;
});
