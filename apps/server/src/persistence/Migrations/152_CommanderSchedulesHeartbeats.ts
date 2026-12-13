import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_schedules (
      run_id TEXT NOT NULL,
      schedule_id TEXT NOT NULL,
      cron TEXT NOT NULL,
      goal TEXT,
      prompt TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_id TEXT NOT NULL,
      status TEXT NOT NULL,
      archive_on_finish INTEGER NOT NULL DEFAULT 1,
      max_runs INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (run_id, schedule_id)
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_heartbeats (
      run_id TEXT NOT NULL,
      heartbeat_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      dispatch_id TEXT NOT NULL,
      cron TEXT NOT NULL,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL,
      expires_at TEXT,
      max_wakes INTEGER NOT NULL,
      wake_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (run_id, heartbeat_id)
    )
  `;
});
