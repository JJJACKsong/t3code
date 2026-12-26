import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const createdAt = "2026-12-26T00:00:00.000Z";

it.layer(NodeSqliteClient.layer({ filename: ":memory:" }))("183_ThreadReplySummary", (it) => {
  it.effect("fills in listed threads and survives an unreadable message", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 182 });
      for (const [threadId, payload, archivedAt] of [
        ["listed", JSON.stringify({ text: "All done. Two files." }), null],
        ["unreadable", "{", null],
        ["archived", JSON.stringify({ text: "Old." }), createdAt],
      ] as const) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, provider_instance_id, runtime_mode,
            interaction_mode, created_at, updated_at, archived_at, payload_json
          ) VALUES (
            ${threadId}, 'project', 'Thread', 'codex', 'codex', 'full-access', 'default',
            ${createdAt}, ${createdAt}, ${archivedAt}, '{}'
          )
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, role, streaming, created_at, updated_at, payload_json
          ) VALUES (
            ${`message:${threadId}`}, ${threadId}, 'assistant', 0, ${createdAt}, ${createdAt},
            ${payload}
          )
        `;
      }

      yield* runMigrations({ toMigrationInclusive: 183 });

      assert.deepEqual(
        yield* sql`
          SELECT thread_id, reply_summary FROM orchestration_v2_projection_threads
          ORDER BY thread_id
        `,
        [
          { thread_id: "archived", reply_summary: null },
          { thread_id: "listed", reply_summary: "All done" },
          { thread_id: "unreadable", reply_summary: null },
        ],
      );
    }),
  );
});
