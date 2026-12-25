import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Agent inbox (Kettu): non-blocking reports/questions from workers, persisted
// with pending/answered/archived state and repeat collapsing.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_inbox (
      message_id TEXT PRIMARY KEY,
      sender TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      repeats INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
