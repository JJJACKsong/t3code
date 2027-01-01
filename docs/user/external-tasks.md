# Report external work in a thread

Register once with `external_task` in the active T3 owner thread. Find the tool
with `tool_search` if needed. Pass these arguments to record an example job.

```json
{
  "action": "register",
  "source": "voyager",
  "sourceTaskId": "demo-42",
  "title": "Compare two drafts",
  "tool": "Voyager",
  "provider": "Gemini",
  "requestedModel": "Neon"
}
```

Give the returned `receiptPath` to a local script on the T3 server machine.
From this checkout run the following commands, substituting that path once.
The owner turn and MCP client can already have ended.

```sh
receipt='/replace/with/returned/receiptPath'
node scripts/external-task-report.ts "$receipt" blocked "Waiting for draft B"
node scripts/external-task-report.ts "$receipt" completed "Comparison ready for review"
```

A Voyager, Ego or Playwright adapter can run the same commands as the host OS
user. A person can run them manually. No T3 token or browser is needed. The
path is a filename prefix for that one task. Keep it local. Other processes
running as the same OS user share access to that user's private files.
Never put secrets or page contents in a report.

The command confirms local queuing. T3 collects receipts after startup recovery
and on its existing five-second schedule. Reports queued while T3 is offline
survive restart. The owner can use `task_status` with the registered `taskId`
to see `externalStatus`, including `waiting` when blocked, and the result.
An invalid report is retained with a `.rejected` suffix.

While the MCP client is available, it can also call `external_task` with the
same `source` and `sourceTaskId`, an `action` of `update` or `finish`, a
`status` and a `message`.

Use the same source and ID for retries. A new attempt needs a new ID. Update
accepts `running` or `blocked` (shown as waiting in the stored task). Finish
accepts `completed`, `failed` or `cancelled`. The first finish stands and wakes
the original thread. Completion still requires review. Read the result with
`task_status` and the returned `taskId`.

The optional last script argument is the confirmed model. Only include `executedModel` on update or finish when the worker confirmed it.
For example, a request for Neon may have run on Carbon. In that case send
`executedModel: "Carbon"` and the tree retains both names. T3 displays what the
caller reports and does no independent provider verification.
