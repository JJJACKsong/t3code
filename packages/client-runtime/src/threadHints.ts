/** What a conversation can report next to its message box, apart from the conversation itself. */
export type ThreadHintSource =
  | "editing-queued"
  | "connection"
  | "creation-failed"
  | "send-failed"
  | "attachment-refused"
  | "move-failed"
  | "stop-ignored"
  | "mode-refused"
  | "model-missing"
  | "agent-broken"
  | "usage-limit-failed"
  | "feedback-failed"
  | "asks"
  | "child-asks"
  | "side-chat-asks"
  | "usage-limit"
  | "stopping"
  | "starting"
  | "working"
  | "queued"
  | "fresh-session"
  | "read-aloud"
  | "feedback"
  | "goal"
  | "moving"
  | "limited-move"
  | "agent-outdated"
  | "view-only"
  | "guest"
  | "extension"
  | "agents"
  | "background-work"
  | "side-chats"
  | "context-window"
  | "room"
  | "device-preview"
  | "browser-preview";

/** Lowest first. Without its machine nothing else here can be done, so that goes before all else. */
const RANK: Readonly<Record<ThreadHintSource, number>> = {
  connection: 0,
  "editing-queued": 1,
  "creation-failed": 2,
  "send-failed": 2,
  "attachment-refused": 2,
  "move-failed": 2,
  "stop-ignored": 2,
  "mode-refused": 2,
  "model-missing": 2,
  "agent-broken": 2,
  "usage-limit-failed": 2,
  "feedback-failed": 2,
  asks: 3,
  "child-asks": 3,
  "side-chat-asks": 3,
  "usage-limit": 4,
  stopping: 5,
  starting: 6,
  working: 6,
  queued: 7,
  "fresh-session": 8,
  "read-aloud": 8,
  feedback: 8,
  goal: 8,
  moving: 8,
  "limited-move": 8,
  "agent-outdated": 8,
  "view-only": 8,
  guest: 8,
  extension: 8,
  agents: 9,
  "background-work": 9,
  "side-chats": 9,
  "context-window": 9,
  room: 9,
  "device-preview": 9,
  "browser-preview": 9,
};

/** From here on a hint only keeps others company: alone it is not worth a line of its own. */
const QUIET_RANK = RANK.agents;

/**
 * The one hint that gets the line, and all of them in the order they matter. Hints of one rank
 * keep the order they came in.
 */
export function rankThreadHints<Hint extends { readonly source: ThreadHintSource }>(
  hints: ReadonlyArray<Hint>,
): { readonly shown: Hint | null; readonly all: ReadonlyArray<Hint> } {
  const all = hints
    .map((hint, index) => ({ hint, index }))
    .sort(
      (left, right) => RANK[left.hint.source] - RANK[right.hint.source] || left.index - right.index,
    )
    .map(({ hint }) => hint);
  const [first] = all;
  return { shown: first && RANK[first.source] < QUIET_RANK ? first : null, all };
}
