import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_runs (
      run_id TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      parent_thread_id TEXT NOT NULL,
      goal TEXT NOT NULL,
      context TEXT,
      constraints TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_assignments (
      run_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      role TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      supersedes TEXT,
      depends_on TEXT NOT NULL,
      agent TEXT NOT NULL,
      isolation TEXT NOT NULL,
      prompt TEXT NOT NULL,
      acceptance TEXT NOT NULL,
      verification TEXT NOT NULL,
      report_format TEXT NOT NULL,
      status TEXT NOT NULL,
      task_id TEXT,
      child_thread_id TEXT,
      summary TEXT,
      changed_files TEXT NOT NULL,
      tests TEXT NOT NULL,
      failures TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (run_id, assignment_id),
      FOREIGN KEY (run_id) REFERENCES commander_runs(run_id) ON DELETE CASCADE
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS commander_assignments_run_status_idx
    ON commander_assignments (run_id, status)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS commander_assignment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES commander_runs(run_id) ON DELETE CASCADE
    )
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS commander_assignment_events_run_idx
    ON commander_assignment_events (run_id, assignment_id, id)
  `;
});
