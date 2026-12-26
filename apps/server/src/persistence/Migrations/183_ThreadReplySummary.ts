import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { latestReplyText, writeReplySummary } from "../../orchestration-v2/replySummary.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{
    name: string;
  }>`PRAGMA table_info(orchestration_v2_projection_threads)`;
  if (!columns.some(({ name }) => name === "reply_summary")) {
    yield* sql`ALTER TABLE orchestration_v2_projection_threads ADD COLUMN reply_summary TEXT`;
  }
  // Archived threads get theirs when they next run.
  const threads = yield* sql<{ thread_id: string }>`
    SELECT thread_id FROM orchestration_v2_projection_threads
    WHERE archived_at IS NULL AND deleted_at IS NULL
  `;
  for (const { thread_id } of threads) {
    const [said] = yield* latestReplyText(sql, thread_id);
    if (said !== undefined) yield* writeReplySummary(sql, thread_id, said.payload_json);
  }
});
