import {
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  type OrchestrationV2TurnItem,
  type ProjectRoom,
  type ProjectRoomEntry,
  type ProjectRoomSeat,
  type RoomRunStatus,
} from "@t3tools/contracts";

function compactText(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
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
    return detail.length > 0 ? `本轮失败：${compactText(detail, 500)}` : "本轮失败，未返回文字。";
  }

  if (input.status === "interrupted") {
    return assistantText.length > 0
      ? `本轮已中断：${compactText(assistantText, 400)}`
      : "本轮已中断。";
  }

  if (assistantText.length === 0 && editedFiles.length === 0) {
    return "本轮结束，未返回文字";
  }

  const parts: string[] = [];
  if (assistantText.length > 0) {
    parts.push(`本轮完成：${compactText(assistantText, 600)}`);
  } else {
    parts.push(`本轮完成（改动 ${editedFiles.length} 个文件）`);
  }
  if (editedFiles.length > 0) {
    const preview = editedFiles.slice(0, 6).join(", ");
    const suffix = editedFiles.length > 6 ? ` (+${editedFiles.length - 6})` : "";
    parts.push(`改动：${preview}${suffix}`);
  }
  return parts.join("\n");
}

/** Filters entries visible to `seat` strictly after `afterSeq`. Zero cross-member broadcast for private items. */
export function visibleDeltaEntriesForSeat(input: {
  readonly entries: ReadonlyArray<ProjectRoomEntry>;
  readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle">;
  readonly afterSeq: number;
}): ReadonlyArray<ProjectRoomEntry> {
  const handleLower = input.seat.handle.toLowerCase();
  return input.entries.filter((entry) => {
    if (entry.seq <= input.afterSeq) return false;
    if (entry.fromSeatId === input.seat.seatId) return false;
    if (entry.visibility === "room") return true;
    return (
      entry.fromHandle.toLowerCase() === handleLower ||
      entry.toHandles.some((h) => h.toLowerCase() === handleLower)
    );
  });
}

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
  const directoryChanged = input.room.directoryVersion > input.seat.directoryVersionSeen;
  if (input.unreadEntries.length === 0 && !directoryChanged) {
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
      .map((s) => `@${s.handle}(${s.role === "lead" ? "群主" : s.workspaceMode})`)
      .join(" ");
    pushIfFits(`成员变更 v${input.room.directoryVersion}: ${compactText(roster, 220)}`);
  }

  const totalUnread = Math.max(
    input.unreadEntries.length,
    input.totalVisibleUnreadCount ?? input.unreadEntries.length,
  );
  if (totalUnread > 0) {
    const candidates = input.unreadEntries.slice(-ROOM_DELTA_MAX_ITEMS);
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
      const hint = `另${droppedCount}条未读，用 t3_room_read 查阅`;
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
    .filter((entry) => entry.kind !== "watermark" && isVisibleToSeat(entry))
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

export function buildHandoffCapsule(input: {
  readonly room: Pick<ProjectRoom, "id" | "title" | "whiteboard">;
  readonly seat: Pick<ProjectRoomSeat, "handle" | "name" | "role" | "responsibility">;
  readonly recentEntries: ReadonlyArray<ProjectRoomEntry>;
  readonly note?: string | undefined;
}): string {
  return buildHandoffCapsuleWithSeqs({
    ...input,
    seat: {
      ...input.seat,
      seatId: "" as ProjectRoomSeat["seatId"],
      lastSeenSeq: 0,
    },
  }).text;
}
