import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN visibility TEXT NOT NULL DEFAULT 'foreground'
  `;

  yield* sql`
    ALTER TABLE commander_assignments
    ADD COLUMN tool_catalog TEXT NOT NULL DEFAULT '{}'
  `;
});
