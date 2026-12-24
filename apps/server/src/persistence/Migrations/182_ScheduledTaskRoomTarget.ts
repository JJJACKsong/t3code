import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(scheduled_tasks)`;
  if (!columns.some(({ name }) => name === "room_id")) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN room_id TEXT`;
  }
  if (columns.some(({ name }) => name === "room_context_mode")) return;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN room_context_mode TEXT`;
});
