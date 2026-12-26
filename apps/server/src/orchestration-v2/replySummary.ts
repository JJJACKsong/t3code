import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { messageSummary } from "@t3tools/shared/messageSummary";
import type * as SqlClient from "effect/sql/SqlClient";

/** The start of the agent's newest message that a rewind has not dropped, however long it is. */
export const latestReplyText = (sql: SqlClient.SqlClient, threadId: ThreadId | string) =>
  sql<{ readonly payload_json: string }>`
    SELECT substr(json_extract(message.payload_json, '$.text'), 1, 4000) AS payload_json
    FROM orchestration_v2_projection_messages message
      INDEXED BY orchestration_v2_projection_messages_thread_created_idx
    LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = message.run_id
    WHERE message.thread_id = ${threadId}
      AND message.role = 'assistant'
      AND run.status IS NOT 'rolled_back'
      AND CASE WHEN json_valid(message.payload_json)
        THEN trim(json_extract(message.payload_json, '$.text')) END <> ''
    ORDER BY message.created_at DESC, message.message_id DESC
    LIMIT 1
  `;

/** Stores the sentence a list row shows for the thread. */
export const writeReplySummary = (
  sql: SqlClient.SqlClient,
  threadId: ThreadId | string,
  text: string | undefined,
) => {
  const summary = text === undefined ? null : messageSummary(text);
  return sql`
    UPDATE orchestration_v2_projection_threads SET reply_summary = ${summary}
    WHERE thread_id = ${threadId} AND reply_summary IS NOT ${summary}
  `;
};
