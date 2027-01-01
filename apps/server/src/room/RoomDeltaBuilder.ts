import { dedupeRoomEntriesBySourceRunId } from "@t3tools/contracts/room";
import {
  isRoomMilestone,
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  ROOM_HANDOFF_CARD_MAX_CHARS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type ProjectRoom,
  type ProjectRoomArtifactRef,
  type ProjectRoomEntry,
  type ProjectRoomSeat,
  type RoomContextPolicy,
  type RoomRunStatus,
  type SeatHandoffCard,
  type SeatHandoffCardInput,
} from "@t3tools/contracts/room";
import type { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

const TURN_SUMMARY_MAX_CHARS = 4000;
const TURN_SUMMARY_FAILED_MAX_CHARS = 1500;
const TURN_SUMMARY_INTERRUPTED_MAX_CHARS = 1200;

function compactText(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function getUnclosedMarkdownSuffix(text: string): {
  readonly kind: "none" | "fence" | "inline_code";
  readonly close: string;
} {
  let fence: { char: "`" | "~"; len: number } | null = null;
  let openTicks = 0;

  for (const line of text.split("\n")) {
    if (fence !== null) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closeMatch && closeMatch[1]![0] === fence.char && closeMatch[1]!.length >= fence.len) {
        fence = null;
      }
      continue;
    }

    const openBacktick = /^ {0,3}(`{3,})[^`]*$/.exec(line);
    const openTilde = /^ {0,3}(~{3,}).*$/.exec(line);
    if (openBacktick) {
      fence = { char: "`", len: openBacktick[1]!.length };
      openTicks = 0;
      continue;
    }
    if (openTilde) {
      fence = { char: "~", len: openTilde[1]!.length };
      openTicks = 0;
      continue;
    }

    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === "\\" && openTicks === 0) {
        i += 1;
        continue;
      }
      if (ch === "`") {
        let j = i;
        while (j < line.length && line[j] === "`") j += 1;
        const runLen = j - i;
        if (openTicks === 0) openTicks = runLen;
        else if (openTicks === runLen) openTicks = 0;
        i = j - 1;
      }
    }
  }

  if (fence !== null) {
    return { kind: "fence", close: fence.char.repeat(fence.len) };
  }
  if (openTicks > 0) {
    return { kind: "inline_code", close: "`".repeat(openTicks) };
  }
  return { kind: "none", close: "" };
}

function trimDanglingSurrogate(text: string): string {
  if (text.length === 0) return text;
  const code = text.charCodeAt(text.length - 1);
  return code >= 0xd800 && code <= 0xdbff ? text.slice(0, -1) : text;
}

function findNaturalBreak(text: string, limit: number): number {
  const minParagraph = Math.floor(limit * 0.5);
  const paragraph = text.lastIndexOf("\n\n", limit);
  if (paragraph >= minParagraph) return paragraph;

  const minLine = Math.floor(limit * 0.6);
  const line = text.lastIndexOf("\n", limit);
  if (line >= minLine) return line;

  const minSentence = Math.floor(limit * 0.6);
  const window = text.slice(0, limit);
  let bestSentence = -1;
  for (let i = window.length - 1; i >= minSentence; i -= 1) {
    const ch = window[i]!;
    if (ch === "。" || ch === "！" || ch === "？" || ch === "；") {
      bestSentence = i + 1;
      break;
    }
    if (
      (ch === "." || ch === "!" || ch === "?") &&
      (i + 1 === window.length || /\s/.test(window[i + 1]!))
    ) {
      bestSentence = i + 1;
      break;
    }
  }
  if (bestSentence >= minSentence) return bestSentence;

  const minSpace = Math.floor(limit * 0.75);
  for (let i = limit - 1; i >= minSpace; i -= 1) {
    if (/\s/.test(text[i]!)) return i;
  }
  return limit;
}

/**
 * Normalizes and truncates human-facing Markdown while preserving paragraphs, line breaks,
 * lists, headings, links, and code fences. Closes unclosed fences or inline backticks on cut.
 */
export function formatMarkdownSummary(text: string, maxChars: number): string {
  const normalized = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (normalized.length <= maxChars) return normalized;

  let budget = Math.max(1, maxChars - 1);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const cut = findNaturalBreak(normalized, budget);
    const body = trimDanglingSurrogate(normalized.slice(0, cut)).trimEnd();
    const unclosed = getUnclosedMarkdownSuffix(body);
    const suffix =
      unclosed.kind === "fence"
        ? `\n${unclosed.close}\n…`
        : unclosed.kind === "inline_code"
          ? `${unclosed.close}…`
          : "…";
    const candidate = `${body}${suffix}`;
    if (candidate.length <= maxChars || budget <= 1) {
      return candidate.length <= maxChars
        ? candidate
        : `${trimDanglingSurrogate(normalized.slice(0, Math.max(0, maxChars - 1))).trimEnd()}…`;
    }
    budget = Math.max(1, budget - (candidate.length - maxChars));
  }

  return `${trimDanglingSurrogate(normalized.slice(0, Math.max(0, maxChars - 1))).trimEnd()}…`;
}

function isStructuredMarkdownStart(body: string): boolean {
  return body.includes("\n") || /^(?:[-*+]\s|\d+\.\s|#{1,6}\s|>\s|```|~~~|\|)/.test(body);
}

function withSummaryPrefix(prefix: string, body: string): string {
  return isStructuredMarkdownStart(body) ? `${prefix}\n${body}` : `${prefix}${body}`;
}

export function formatTurnCompleteSummary(input: {
  readonly status: RoomRunStatus;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
}): string {
  // Prefer the final non-empty assistant message (matching subagentProjection), not concatenated tool chatter.
  const assistantMessages = input.turnItems.filter(
    (item): item is Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> =>
      item.type === "assistant_message" && item.text.trim().length > 0,
  );
  const assistantText = (assistantMessages.at(-1)?.text ?? "").trim();

  const editedFiles = Array.from(
    new Set(
      input.turnItems.flatMap((item) =>
        item.type === "file_change"
          ? item.changes?.length
            ? item.changes.map((c) => c.path)
            : [item.fileName]
          : [],
      ),
    ),
  );

  if (input.status === "failed") {
    const firstError = input.turnItems.find(
      (item): item is Extract<OrchestrationV2TurnItem, { type: "error" }> => item.type === "error",
    );
    const detail = assistantText || firstError?.failure.message.trim() || "";
    return detail.length > 0
      ? withSummaryPrefix(
          "本轮失败：",
          formatMarkdownSummary(detail, TURN_SUMMARY_FAILED_MAX_CHARS),
        )
      : "本轮失败，未返回文字。";
  }

  if (input.status === "interrupted") {
    return assistantText.length > 0
      ? withSummaryPrefix(
          "本轮已中断：",
          formatMarkdownSummary(assistantText, TURN_SUMMARY_INTERRUPTED_MAX_CHARS),
        )
      : "本轮已中断。";
  }

  if (assistantText.length === 0 && editedFiles.length === 0) {
    return "本轮结束，未返回文字";
  }

  const parts: string[] = [];
  if (assistantText.length > 0) {
    parts.push(
      withSummaryPrefix("本轮完成：", formatMarkdownSummary(assistantText, TURN_SUMMARY_MAX_CHARS)),
    );
  } else {
    parts.push(`本轮完成（改动 ${editedFiles.length} 个文件）`);
  }
  if (editedFiles.length > 0) {
    const preview = editedFiles.slice(0, 6).join(", ");
    const suffix = editedFiles.length > 6 ? ` (+${editedFiles.length - 6})` : "";
    parts.push(`改动：${preview}${suffix}`);
  }
  return parts.join("\n\n");
}

export { dedupeRoomEntriesBySourceRunId };

function formatDeltaLine(entry: ProjectRoomEntry): string {
  const tag =
    entry.kind === "turn_summary"
      ? "[完成]"
      : entry.kind === "handoff_proposal"
        ? "[待确认]"
        : entry.kind === "lead_feed"
          ? "[汇报]"
          : entry.kind === "watermark"
            ? "[水位]"
            : "";
  const vis = entry.visibility === "private" ? "[私]" : "";
  return `#${entry.seq} @${entry.fromHandle}${vis}${tag}: ${compactText(entry.text, 160)}`;
}

/**
 * Builds a bounded, fail-open incremental room delta for silent injection on wake.
 * Returns `null` when neither unseen entries nor a roster directory change occurred (0 injection).
 */
export function buildCompactRoomDelta(input: {
  readonly room: Pick<ProjectRoom, "id" | "title" | "directoryVersion">;
  readonly seat: Pick<
    ProjectRoomSeat,
    "handle" | "name" | "role" | "responsibility" | "lastSeenSeq" | "directoryVersionSeen"
  >;
  readonly seats: ReadonlyArray<
    Pick<ProjectRoomSeat, "handle" | "name" | "role" | "workspaceMode" | "letCook">
  >;
  readonly unreadEntries: ReadonlyArray<ProjectRoomEntry>;
  readonly totalVisibleUnreadCount?: number | undefined;
}): string | null {
  const unreadEntries = input.unreadEntries.filter((entry) => !isRoomMilestone(entry));
  const directoryChanged = input.room.directoryVersion > input.seat.directoryVersionSeen;
  if (unreadEntries.length === 0 && !directoryChanged) {
    return null;
  }

  const header = `<t3_room_delta room="${input.room.id}" you="@${input.seat.handle}" role="${input.seat.role}">`;
  const footer = `</t3_room_delta>`;
  const budget = Math.max(120, ROOM_DELTA_MAX_CHARS - header.length - footer.length - 4);
  const lines: string[] = [];
  let used = 0;

  const pushIfFits = (line: string): boolean => {
    const cost = line.length + (lines.length > 0 ? 1 : 0);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };

  if (directoryChanged) {
    const roster = input.seats
      .filter(
        (s) => input.seat.role === "lead" || s.role === "lead" || s.handle === input.seat.handle,
      )
      .map((s) => `@${s.handle}(${s.role === "lead" ? "群主" : s.workspaceMode})`)
      .join(" ");
    pushIfFits(`成员变更 v${input.room.directoryVersion}: ${compactText(roster, 220)}`);
  }

  const totalUnread = Math.max(
    unreadEntries.length,
    input.totalVisibleUnreadCount ?? unreadEntries.length,
  );
  if (totalUnread > 0) {
    const candidates = unreadEntries.slice(-ROOM_DELTA_MAX_ITEMS);
    let droppedCount = Math.max(0, totalUnread - candidates.length);
    const hintReserve = droppedCount > 0 ? 36 : 0;
    const chosen: string[] = [];

    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const line = formatDeltaLine(candidates[i]!);
      const cost = line.length + (chosen.length > 0 ? 1 : 0);
      if (used + cost + hintReserve > budget) {
        droppedCount += i + 1;
        break;
      }
      chosen.unshift(line);
      used += cost;
    }

    if (droppedCount > 0) {
      const hint = `另${droppedCount}条未读，用 t3_room_read afterSeq=${input.seat.lastSeenSeq} 查阅`;
      if (lines.length === 0 || used + hint.length + 1 <= budget) {
        lines.push(hint);
      }
    }
    for (const line of chosen) {
      lines.push(line);
    }
  }

  if (lines.length === 0) {
    return null;
  }

  const block = [header, ...lines, footer].join("\n");
  if (block.length <= ROOM_DELTA_MAX_CHARS) {
    return block;
  }
  const innerMax = Math.max(0, ROOM_DELTA_MAX_CHARS - header.length - footer.length - 3);
  return `${header}\n${lines.join("\n").slice(0, innerMax)}…\n${footer}`;
}

const utf8Encoder = new TextEncoder();

function truncateUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8Encoder.encode(text).byteLength <= maxBytes) {
    return text;
  }
  const ellipsis = "…";
  const ellipsisBytes = utf8Encoder.encode(ellipsis).byteLength;
  const budget = Math.max(0, maxBytes - ellipsisBytes);
  let out = "";
  let used = 0;
  for (const ch of text) {
    const chBytes = utf8Encoder.encode(ch).byteLength;
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return `${out.trimEnd()}${ellipsis}`;
}

export interface BuiltHandoffCapsule {
  readonly text: string;
  readonly deliveredSeqs: ReadonlyArray<number>;
}

/**
 * Builds a UTF-8 byte-bounded handoff capsule for `freshContext: true` seat renewal on the same
 * thread, tracking the exact entry sequences included so callers never advance past undelivered
 * private/direct messages.
 */
export function buildHandoffCapsuleWithSeqs(input: {
  readonly room: Pick<ProjectRoom, "id" | "title" | "whiteboard">;
  readonly seat: Pick<
    ProjectRoomSeat,
    "seatId" | "handle" | "name" | "role" | "responsibility" | "lastSeenSeq"
  >;
  readonly recentEntries: ReadonlyArray<ProjectRoomEntry>;
  readonly note?: string | undefined;
  readonly maxBytes?: number | undefined;
}): BuiltHandoffCapsule {
  const maxBytes = input.maxBytes ?? ROOM_HANDOFF_CAPSULE_MAX_CHARS;
  const handleLower = input.seat.handle.toLowerCase();
  const lines: string[] = [
    `[项目群轻装接棒] 群：${compactText(input.room.title, 120)}`,
    `你的身份：@${input.seat.name || input.seat.handle}（${input.seat.role === "lead" ? "群主" : "席位"}）`,
  ];
  if (input.seat.responsibility.trim().length > 0) {
    lines.push(`职责：${compactText(input.seat.responsibility, 240)}`);
  }
  if (input.room.whiteboard.trim().length > 0) {
    lines.push(`目标与白板：${compactText(input.room.whiteboard, 360)}`);
  }
  if (input.note && input.note.trim().length > 0) {
    lines.push(`交接备注：${compactText(input.note, 360)}`);
  }
  const footer =
    "请在新上下文中继续承担以上职责，保持成员间零广播；如需完整记录可调用 t3_room_read。";

  const isVisibleToSeat = (entry: ProjectRoomEntry): boolean =>
    entry.visibility === "room" ||
    entry.fromSeatId === input.seat.seatId ||
    entry.fromHandle.toLowerCase() === handleLower ||
    entry.toHandles.some((h) => h.toLowerCase() === handleLower);

  const visibleEntries = input.recentEntries
    .filter(
      (entry) => entry.kind !== "watermark" && !isRoomMilestone(entry) && isVisibleToSeat(entry),
    )
    .sort((a, b) => a.seq - b.seq);

  // Prioritize unread entries targeted at this seat (including private DMs), then newest visible.
  const unreadDirect = visibleEntries.filter(
    (entry) =>
      entry.seq > input.seat.lastSeenSeq &&
      (entry.visibility === "private" ||
        entry.toHandles.some((h) => h.toLowerCase() === handleLower)),
  );
  const selectedMap = new Map<number, ProjectRoomEntry>();
  for (const entry of unreadDirect.slice(-5)) {
    selectedMap.set(entry.seq, entry);
  }
  for (const entry of [...visibleEntries].reverse()) {
    if (selectedMap.size >= 5) break;
    selectedMap.set(entry.seq, entry);
  }
  const candidates = [...selectedMap.values()].sort((a, b) => a.seq - b.seq);

  const deliveredSeqs: number[] = [];
  const entryLines: string[] = [];
  for (const entry of candidates) {
    const scopeTag = entry.visibility === "private" ? "[私信]" : "";
    const candidateLine = `- #${entry.seq} ${scopeTag}@${entry.fromHandle}: ${compactText(entry.text, 160)}`;
    const nextText = [...lines, "近期进展：", ...entryLines, candidateLine, footer].join("\n");
    if (utf8Encoder.encode(nextText).byteLength <= maxBytes) {
      entryLines.push(candidateLine);
      deliveredSeqs.push(entry.seq);
    }
  }

  if (entryLines.length > 0) {
    lines.push("近期进展：", ...entryLines);
  }
  lines.push(footer);

  const joined = lines.join("\n");
  return {
    text: truncateUtf8Bytes(joined, maxBytes),
    deliveredSeqs,
  };
}

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function cardByteLength(card: {
  readonly completedAndDecisions: string;
  readonly inProgressAndBlockers: string;
  readonly artifactRefs: ReadonlyArray<string>;
  readonly constraints: string;
  readonly rotationReason?: string | null | undefined;
}): number {
  return (
    utf8ByteLength(card.completedAndDecisions) +
    utf8ByteLength(card.inProgressAndBlockers) +
    utf8ByteLength(card.constraints) +
    utf8ByteLength(card.rotationReason ?? "") +
    card.artifactRefs.reduce((sum, ref) => sum + utf8ByteLength(ref), 0)
  );
}

/**
 * Builds a strictly bounded structured handoff card using UTF-8 byte accounting.
 * Hard-protects `constraints`, `inProgressAndBlockers`, and `artifactRefs` by compressing
 * `completedAndDecisions` first.
 */
export function buildBoundedSeatHandoffCard(input: {
  readonly card: SeatHandoffCardInput;
  readonly generation: number;
  readonly now: IsoDateTime;
  readonly maxChars?: number | undefined;
  readonly maxBytes?: number | undefined;
}): SeatHandoffCard {
  const maxBytes = input.maxBytes ?? input.maxChars ?? ROOM_HANDOFF_CARD_MAX_CHARS;
  const dedupedRefs = Array.from(
    new Set((input.card.artifactRefs ?? []).map((r) => r.trim()).filter((r) => r.length > 0)),
  ).slice(0, 12);

  let constraints = (input.card.constraints ?? "").replace(/\s+/g, " ").trim();
  let inProgressAndBlockers = (input.card.inProgressAndBlockers ?? "").replace(/\s+/g, " ").trim();
  let completedAndDecisions = (input.card.completedAndDecisions ?? "").replace(/\s+/g, " ").trim();
  const rotationReason =
    input.card.rotationReason == null
      ? null
      : truncateUtf8Bytes(input.card.rotationReason.replace(/\s+/g, " ").trim(), 160) || null;
  let artifactRefs = dedupedRefs.map((r) => truncateUtf8Bytes(r, 180));

  const protectedBytes =
    utf8ByteLength(constraints) +
    utf8ByteLength(inProgressAndBlockers) +
    artifactRefs.reduce((sum, ref) => sum + utf8ByteLength(ref), 0) +
    utf8ByteLength(rotationReason ?? "");

  if (protectedBytes < maxBytes) {
    completedAndDecisions = truncateUtf8Bytes(completedAndDecisions, maxBytes - protectedBytes);
  } else {
    completedAndDecisions = "";
    while (
      cardByteLength({
        completedAndDecisions,
        inProgressAndBlockers,
        artifactRefs,
        constraints,
        rotationReason,
      }) > maxBytes
    ) {
      const excess =
        cardByteLength({
          completedAndDecisions,
          inProgressAndBlockers,
          artifactRefs,
          constraints,
          rotationReason,
        }) - maxBytes;
      if (utf8ByteLength(inProgressAndBlockers) > 120) {
        inProgressAndBlockers = truncateUtf8Bytes(
          inProgressAndBlockers,
          Math.max(120, utf8ByteLength(inProgressAndBlockers) - excess),
        );
      } else if (utf8ByteLength(constraints) > 120) {
        constraints = truncateUtf8Bytes(
          constraints,
          Math.max(120, utf8ByteLength(constraints) - excess),
        );
      } else if (artifactRefs.length > 0) {
        artifactRefs = artifactRefs.slice(0, -1);
      } else {
        break;
      }
    }
  }

  return {
    completedAndDecisions,
    inProgressAndBlockers,
    artifactRefs,
    constraints,
    ...(rotationReason === null ? {} : { rotationReason }),
    updatedAt: input.now,
    generation: Math.max(1, input.generation),
    sourceRunId: input.card.sourceRunId ?? null,
  };
}

/**
 * Pure deterministic fallback that builds a `SeatHandoffCard` strictly from THIS seat's own
 * recent explicit entries, merging and preserving existing `constraints`, `artifactRefs`, and
 * `inProgressAndBlockers`. Auto-rotation reasons live in `rotationReason` and NEVER overwrite
 * `inProgressAndBlockers`.
 */
export function deriveFallbackSeatHandoffCard(input: {
  readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle" | "handoffCard" | "contextGeneration">;
  readonly entries: ReadonlyArray<ProjectRoomEntry>;
  readonly note?: string | undefined;
  readonly rotationReason?: string | undefined;
  readonly isAutoRotation?: boolean | undefined;
  readonly generation: number;
  readonly now: IsoDateTime;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}): SeatHandoffCard {
  const ownEntries = dedupeRoomEntriesBySourceRunId(input.entries)
    .filter(
      (entry) =>
        entry.fromSeatId === input.seat.seatId &&
        entry.fromHandle.toLowerCase() !== "owner" &&
        (entry.kind === "agent_post" ||
          entry.kind === "lead_feed" ||
          entry.kind === "turn_summary"),
    )
    .sort((a, b) => a.seq - b.seq);
  const latestOwn = ownEntries.at(-1);
  const previous = input.seat.handoffCard ?? null;

  const collectedRefs = [
    ...(input.artifactRefs ?? []).map((r) => (r.label ? `${r.label}: ${r.path}` : r.path)),
    ...(latestOwn?.artifactRefs ?? []).map((r) => (r.label ? `${r.label}: ${r.path}` : r.path)),
    ...(previous?.artifactRefs ?? []),
  ];

  const completedAndDecisions =
    latestOwn !== undefined ? latestOwn.text : (previous?.completedAndDecisions ?? "");
  const previousBlockers = previous?.inProgressAndBlockers ?? "";
  const inProgressAndBlockers =
    input.isAutoRotation === true
      ? previousBlockers
      : input.note && input.note.trim().length > 0
        ? input.note.trim()
        : previousBlockers;
  const constraints = previous?.constraints ?? "";
  const rotationReason =
    input.rotationReason !== undefined
      ? input.rotationReason
      : input.isAutoRotation === true && input.note && input.note.trim().length > 0
        ? input.note.trim()
        : (previous?.rotationReason ?? null);

  return buildBoundedSeatHandoffCard({
    card: {
      completedAndDecisions,
      inProgressAndBlockers,
      artifactRefs: collectedRefs,
      constraints,
      rotationReason,
      sourceRunId: latestOwn?.sourceRunId ?? previous?.sourceRunId ?? null,
    },
    generation: input.generation,
    now: input.now,
    maxBytes: ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  });
}

/**
 * V2 `handoff` capsule: strictly role + compact whiteboard + structured `SeatHandoffCard` + optional note.
 * Allocates UTF-8 byte budgets with hard priority for `constraints`, `inProgressAndBlockers`, and
 * `artifactRefs` so large CJK whiteboards or summaries NEVER truncate critical boundaries.
 */
export function buildHandoffCapsuleV2(input: {
  readonly room: Pick<ProjectRoom, "id" | "title" | "whiteboard">;
  readonly seat: Pick<ProjectRoomSeat, "handle" | "name" | "role" | "responsibility">;
  readonly card: SeatHandoffCard;
  readonly note?: string | undefined;
  readonly directorWork?: string | undefined;
  readonly mandatoryTask?: string | undefined;
  readonly maxBytes?: number | undefined;
}): string {
  const maxBytes = input.maxBytes ?? ROOM_HANDOFF_CAPSULE_MAX_CHARS;
  const headerLines: string[] = [
    `[项目群换班接棒] 群：${compactText(input.room.title, 80)}`,
    `你的身份：@${input.seat.name || input.seat.handle}（${input.seat.role === "lead" ? "群主" : "席位"}）`,
  ];
  if (input.seat.responsibility.trim().length > 0) {
    headerLines.push(`职责：${compactText(input.seat.responsibility, 160)}`);
  }

  const protectedLines: string[] = [];
  if (input.card.constraints.trim().length > 0) {
    protectedLines.push(`- 约束条件：${input.card.constraints.trim()}`);
  }
  if (input.card.inProgressAndBlockers.trim().length > 0) {
    protectedLines.push(`- 进行中与阻塞：${input.card.inProgressAndBlockers.trim()}`);
  }
  if (input.card.artifactRefs.length > 0) {
    protectedLines.push(`- 工件引用：${input.card.artifactRefs.join("；")}`);
  }
  if (input.card.rotationReason && input.card.rotationReason.trim().length > 0) {
    protectedLines.push(`- 换班原因：${input.card.rotationReason.trim()}`);
  }

  const cardHeader = `交接卡（G${input.card.generation}）：`;
  const footer = "请在新会话中基于以上结构化交接卡继续推进；如需更多上下文可调用 t3_room_read。";

  const fixedText = [...headerLines, cardHeader, ...protectedLines, footer].join("\n");
  const remainingBytes = Math.max(0, maxBytes - utf8ByteLength(fixedText) - 4);

  const rawWhiteboard = [
    input.seat.role === "lead" ? input.directorWork : "",
    input.room.whiteboard,
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const rawCompleted = input.card.completedAndDecisions.replace(/\s+/g, " ").trim();
  const rawNote = (input.note ?? "").replace(/\s+/g, " ").trim();

  const wbPrefix = "精简白板：";
  const compPrefix = "- 已完成与决策：";
  const notePrefix = "交接备注：";

  const wbNeeded = rawWhiteboard.length > 0 ? utf8ByteLength(wbPrefix + rawWhiteboard) + 1 : 0;
  const compNeeded = rawCompleted.length > 0 ? utf8ByteLength(compPrefix + rawCompleted) + 1 : 0;
  const noteNeeded = rawNote.length > 0 ? utf8ByteLength(notePrefix + rawNote) + 1 : 0;

  let wbBudget = 0;
  let compBudget = 0;
  let noteBudget = 0;

  if (wbNeeded + compNeeded + noteNeeded <= remainingBytes) {
    wbBudget = wbNeeded;
    compBudget = compNeeded;
    noteBudget = noteNeeded;
  } else {
    // Share remaining bytes proportionally between whiteboard and completed summary, reserving a sliver for note if present.
    const activeNote = noteNeeded > 0 ? Math.min(noteNeeded, Math.floor(remainingBytes * 0.2)) : 0;
    const flexPool = Math.max(0, remainingBytes - activeNote);
    if (wbNeeded > 0 && compNeeded > 0) {
      const half = Math.floor(flexPool * 0.45);
      wbBudget = Math.min(wbNeeded, half);
      compBudget = Math.min(compNeeded, flexPool - wbBudget);
      const leftover = flexPool - wbBudget - compBudget;
      if (leftover > 0 && wbBudget < wbNeeded) {
        wbBudget = Math.min(wbNeeded, wbBudget + leftover);
      }
    } else if (wbNeeded > 0) {
      wbBudget = Math.min(wbNeeded, flexPool);
    } else if (compNeeded > 0) {
      compBudget = Math.min(compNeeded, flexPool);
    }
    noteBudget = Math.min(noteNeeded, Math.max(0, remainingBytes - wbBudget - compBudget));
  }

  const lines: string[] = [...headerLines];
  if (rawWhiteboard.length > 0 && wbBudget > utf8ByteLength(wbPrefix) + 8) {
    lines.push(
      `${wbPrefix}${truncateUtf8Bytes(rawWhiteboard, wbBudget - utf8ByteLength(wbPrefix) - 1)}`,
    );
  }
  lines.push(cardHeader);
  if (rawCompleted.length > 0 && compBudget > utf8ByteLength(compPrefix) + 8) {
    lines.push(
      `${compPrefix}${truncateUtf8Bytes(rawCompleted, compBudget - utf8ByteLength(compPrefix) - 1)}`,
    );
  }
  lines.push(...protectedLines);
  if (rawNote.length > 0 && noteBudget > utf8ByteLength(notePrefix) + 8) {
    lines.push(
      `${notePrefix}${truncateUtf8Bytes(rawNote, noteBudget - utf8ByteLength(notePrefix) - 1)}`,
    );
  }
  lines.push(footer);

  const assembled = lines.join("\n");
  const boundedCapsule =
    utf8ByteLength(assembled) <= maxBytes ? assembled : truncateUtf8Bytes(assembled, maxBytes);
  const mandatoryTask = (input.mandatoryTask ?? "").trim();
  if (mandatoryTask.length === 0) {
    return boundedCapsule;
  }
  return `${boundedCapsule}\n\n本次任务：\n${mandatoryTask}`;
}

/**
 * `clean` dispatch prompt: ONLY seat responsibility + task body + explicit artifact refs.
 * ZERO whiteboard, ZERO recent room entries, ZERO `<t3_room_delta>` tags.
 */
export function buildCleanDispatchPrompt(input: {
  readonly seat: Pick<ProjectRoomSeat, "handle" | "name" | "role" | "responsibility">;
  readonly task: string;
  readonly artifactRefs?: ReadonlyArray<ProjectRoomArtifactRef> | undefined;
}): string {
  const lines: string[] = [
    `[纯净新会话] 你的身份：@${input.seat.name || input.seat.handle}（${input.seat.role === "lead" ? "群主" : "席位"}）`,
  ];
  if (input.seat.responsibility.trim().length > 0) {
    lines.push(`职责：${compactText(input.seat.responsibility, 400)}`);
  }
  const taskBody = input.task.trim();
  if (taskBody.length > 0) {
    lines.push(`本次任务：${taskBody}`);
  }
  const refs = (input.artifactRefs ?? [])
    .map((ref) =>
      ref.label && ref.label.trim().length > 0 ? `${ref.label}: ${ref.path}` : ref.path,
    )
    .filter((line) => line.length > 0);
  if (refs.length > 0) {
    lines.push("指定工件引用：", ...refs.map((ref) => `- ${ref}`));
  }
  return lines.join("\n");
}

export interface EffectiveRoomContextPolicy {
  readonly maxContextTokens: number;
  readonly warnContextTokens: number;
  readonly hardContextRatio: number;
  readonly warnContextRatio: number;
  readonly idleRotateAfterMs: number | null;
  readonly rotateOnNewLocalDay: boolean;
  readonly defaultDispatchContext: "continue" | "handoff" | "clean";
}

function localDayKey(ms: number): string {
  const local = DateTime.setZone(DateTime.makeUnsafe(ms), DateTime.zoneMakeLocal());
  const parts = DateTime.toParts(local);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function resolveEffectiveRoomContextPolicy(
  roomPolicy?: RoomContextPolicy | null | undefined,
  seatPolicy?: RoomContextPolicy | null | undefined,
): EffectiveRoomContextPolicy {
  const maxContextTokens =
    seatPolicy?.maxContextTokens ?? roomPolicy?.maxContextTokens ?? ROOM_DEFAULT_MAX_CONTEXT_TOKENS;
  const warnContextTokens =
    seatPolicy?.warnContextTokens ??
    roomPolicy?.warnContextTokens ??
    ROOM_DEFAULT_WARN_CONTEXT_TOKENS;
  const hardContextRatio =
    seatPolicy?.hardContextRatio ?? roomPolicy?.hardContextRatio ?? ROOM_HARD_CONTEXT_RATIO;
  const warnContextRatio =
    seatPolicy?.warnContextRatio ?? roomPolicy?.warnContextRatio ?? ROOM_WARN_CONTEXT_RATIO;
  const idleRotateAfterMs =
    seatPolicy?.idleRotateAfterMs !== undefined
      ? seatPolicy.idleRotateAfterMs
      : roomPolicy?.idleRotateAfterMs !== undefined
        ? roomPolicy.idleRotateAfterMs
        : null;
  const rotateOnNewLocalDay =
    seatPolicy?.rotateOnNewLocalDay !== undefined
      ? seatPolicy.rotateOnNewLocalDay
      : roomPolicy?.rotateOnNewLocalDay !== undefined
        ? roomPolicy.rotateOnNewLocalDay
        : false;
  const defaultDispatchContext =
    seatPolicy?.defaultDispatchContext ?? roomPolicy?.defaultDispatchContext ?? "continue";

  return {
    maxContextTokens,
    warnContextTokens,
    hardContextRatio,
    warnContextRatio,
    idleRotateAfterMs,
    rotateOnNewLocalDay,
    defaultDispatchContext,
  };
}

export type SeatLifecycleTrigger =
  | {
      readonly action: "none";
      readonly reason: null;
      readonly hardLimitTokens: number;
      readonly warnLimitTokens: number;
    }
  | {
      readonly action: "warn";
      readonly reason: "warn_tokens";
      readonly hardLimitTokens: number;
      readonly warnLimitTokens: number;
    }
  | {
      readonly action: "rotate";
      readonly reason: "hard_tokens" | "idle_rotate" | "new_local_day";
      readonly hardLimitTokens: number;
      readonly warnLimitTokens: number;
    };

/** Evaluates token caps, idle timeout, and lazy cross-local-day rotation (when enabled). */
export function evaluateSeatContextLifecycle(input: {
  readonly roomPolicy?: RoomContextPolicy | null | undefined;
  readonly seatPolicy?: RoomContextPolicy | null | undefined;
  readonly usedTokens: number | null;
  readonly modelMaxTokens: number | null;
  readonly lastActiveAt: string | null | undefined;
  readonly nowMs: number;
  readonly includeNewLocalDay?: boolean | undefined;
}): SeatLifecycleTrigger {
  const policy = resolveEffectiveRoomContextPolicy(input.roomPolicy, input.seatPolicy);
  const hardLimitTokens =
    input.modelMaxTokens !== null && input.modelMaxTokens > 0
      ? Math.min(
          policy.maxContextTokens,
          Math.floor(input.modelMaxTokens * policy.hardContextRatio),
        )
      : policy.maxContextTokens;
  const warnLimitTokens =
    input.modelMaxTokens !== null && input.modelMaxTokens > 0
      ? Math.min(
          policy.warnContextTokens,
          Math.floor(input.modelMaxTokens * policy.warnContextRatio),
        )
      : policy.warnContextTokens;

  if (input.usedTokens !== null && input.usedTokens >= hardLimitTokens) {
    return { action: "rotate", reason: "hard_tokens", hardLimitTokens, warnLimitTokens };
  }
  if (
    input.includeNewLocalDay !== false &&
    policy.rotateOnNewLocalDay &&
    input.lastActiveAt != null
  ) {
    const lastMs = Date.parse(input.lastActiveAt);
    if (Number.isFinite(lastMs) && localDayKey(lastMs) !== localDayKey(input.nowMs)) {
      return { action: "rotate", reason: "new_local_day", hardLimitTokens, warnLimitTokens };
    }
  }
  if (policy.idleRotateAfterMs !== null && input.lastActiveAt != null) {
    const lastMs = Date.parse(input.lastActiveAt);
    if (Number.isFinite(lastMs) && input.nowMs - lastMs >= policy.idleRotateAfterMs) {
      return { action: "rotate", reason: "idle_rotate", hardLimitTokens, warnLimitTokens };
    }
  }
  if (input.usedTokens !== null && input.usedTokens >= warnLimitTokens) {
    return { action: "warn", reason: "warn_tokens", hardLimitTokens, warnLimitTokens };
  }
  return { action: "none", reason: null, hardLimitTokens, warnLimitTokens };
}
