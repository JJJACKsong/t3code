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
  // Some agents never settle a plan's own row, so the run that wrote it last tells whether it was
  // cut short. From here on a plan's status alone does.
  yield* sql`
    UPDATE orchestration_v2_projection_plans AS plan
    SET status = 'draft', payload_json = json_set(plan.payload_json, '$.status', 'draft')
    WHERE plan.kind = 'proposed_plan' AND plan.status = 'active'
      AND json_valid(plan.payload_json)
      AND EXISTS (
        SELECT 1 FROM orchestration_v2_projection_turn_items AS item
        WHERE item.thread_id = plan.thread_id AND item.type = 'proposed_plan'
          AND json_valid(item.payload_json)
          AND json_extract(item.payload_json, '$.planId') = plan.plan_id
          AND item.status <> 'completed'
          AND (
            item.status IN ('interrupted', 'failed', 'cancelled')
            OR (
              SELECT run.status NOT IN ('completed', 'waiting')
              FROM orchestration_v2_projection_runs AS run
              WHERE run.thread_id = plan.thread_id AND json_valid(run.payload_json)
                AND json_extract(run.payload_json, '$.startedAt') <= item.updated_at
              ORDER BY run.ordinal DESC LIMIT 1
            )
          )
      )
  `;
});
