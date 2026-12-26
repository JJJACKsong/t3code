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

  it.effect("stops offering stored plans that were cut short", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 182 });
      const at = (minute: number) => `2026-12-26T00:0${minute}:00.000Z`;
      // Turn 1 runs from minute 0, turn 2 from minute 2.
      for (const [planId, itemStatus, writtenAt, first, second] of [
        ["settled", "completed", at(1), "interrupted", null],
        ["cut", "interrupted", at(1), "completed", null],
        ["whole", "running", at(1), "completed", null],
        ["stopped", "running", at(1), "interrupted", null],
        ["whole-then-later-stop", "running", at(1), "completed", "interrupted"],
        ["rewrite-stopped", "running", at(3), "completed", "interrupted"],
        ["rewritten-whole", "running", at(3), "interrupted", "completed"],
      ] as const) {
        const plan = { status: "active", kind: "proposed_plan", markdown: "# Plan" };
        yield* sql`
          INSERT INTO orchestration_v2_projection_plans
            (plan_id, thread_id, run_id, node_id, kind, status, payload_json)
          VALUES (${planId}, ${planId}, ${`${planId}:1`}, 'node', 'proposed_plan', 'active',
            ${JSON.stringify(plan)})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_turn_items
            (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${planId}, ${planId}, ${`${planId}:1`}, 1, 'proposed_plan', ${itemStatus},
            ${writtenAt}, ${JSON.stringify({ planId })})
        `;
        for (const [index, status] of [first, second].entries()) {
          if (status === null) continue;
          yield* sql`
            INSERT INTO orchestration_v2_projection_runs
              (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
            VALUES (${`${planId}:${index + 1}`}, ${planId}, ${index + 1}, 'acp', ${status},
              ${at(index * 2)}, ${JSON.stringify({ startedAt: at(index * 2) })})
          `;
        }
      }

      yield* runMigrations({ toMigrationInclusive: 183 });

      const plans = yield* sql<{ plan_id: string; status: string; stored: string }>`
        SELECT plan_id, status, json_extract(payload_json, '$.status') AS stored
        FROM orchestration_v2_projection_plans
      `;
      assert.deepEqual(Object.fromEntries(plans.map((plan) => [plan.plan_id, plan.status])), {
        settled: "active",
        cut: "draft",
        whole: "active",
        stopped: "draft",
        "whole-then-later-stop": "active",
        "rewrite-stopped": "draft",
        "rewritten-whole": "active",
      });
      assert.isTrue(plans.every((plan) => plan.status === plan.stored));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
