import {
  ROOM_DEFAULT_MAX_CONTEXT_TOKENS,
  ROOM_DEFAULT_WARN_CONTEXT_TOKENS,
  ROOM_DELTA_MAX_CHARS,
  ROOM_DELTA_MAX_ITEMS,
  ROOM_HANDOFF_CAPSULE_MAX_CHARS,
  ROOM_HANDOFF_CARD_MAX_CHARS,
  ROOM_HARD_CONTEXT_RATIO,
  ROOM_WARN_CONTEXT_RATIO,
  type IsoDateTime,
  type OrchestrationV2TurnItem,
  type ProjectRoom,
  type ProjectRoomArtifactRef,
  type ProjectRoomEntry,
  type ProjectRoomSeat,
  type RoomContextPolicy,
  type RoomRunStatus,
  type SeatHandoffCard,
  type SeatHandoffCardInput,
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

/** Determines whether an entry kind is injected into seat `<t3_room_delta>` by default. */
export function defaultInjectToDeltaForKind(kind: ProjectRoomEntry["kind"]): boolean {
  return kind !== "system" && kind !== "owner_message";
}

/**
 * Deduplicates entries sharing `(sourceThreadId, sourceRunId, sender)`, preferring explicit seat
 * posts over that same seat's `turn_summary`. Owner messages never hide or get hidden by replies.
 */
export function dedupeRoomEntriesBySourceRunId(
  entries: ReadonlyArray<ProjectRoomEntry>,
): ProjectRoomEntry[] {
  const explicitByKey = new Set<string>();
  for (const entry of entries) {
    if (
      entry.sourceRunId !== null &&
      entry.fromHandle.toLowerCase() !== "owner" &&
      (entry.kind === "agent_post" || entry.kind === "lead_feed")
    ) {
      const senderKey = entry.fromSeatId ?? entry.fromHandle.toLowerCase();
      explicitByKey.add(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}:${senderKey}`);
    }
  }
  return entries.filter((entry) => {
    if (
      entry.kind !== "turn_summary" ||
      entry.sourceRunId === null ||
      entry.fromHandle.toLowerCase() === "owner"
    ) {
      return true;
    }
    const senderKey = entry.fromSeatId ?? entry.fromHandle.toLowerCase();
    return !explicitByKey.has(`${entry.sourceThreadId ?? ""}:${entry.sourceRunId}:${senderKey}`);
  });
}

/** Filters entries visible to `seat` strictly after `afterSeq`. Zero cross-member broadcast for private items. */
export function visibleDeltaEntriesForSeat(input: {
  readonly entries: ReadonlyArray<ProjectRoomEntry>;
  readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle">;
  readonly afterSeq: number;
}): ReadonlyArray<ProjectRoomEntry> {
  const handleLower = input.seat.handle.toLowerCase();
  return dedupeRoomEntriesBySourceRunId(input.entries).filter((entry) => {
    if (entry.seq <= input.afterSeq) return false;
    if (entry.fromSeatId === input.seat.seatId) return false;
    const inject = entry.injectToDelta ?? defaultInjectToDeltaForKind(entry.kind);
    if (!inject) return false;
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

function cardCharLength(card: {
  readonly completedAndDecisions: string;
  readonly inProgressAndBlockers: string;
  readonly artifactRefs: ReadonlyArray<string>;
  readonly constraints: string;
}): number {
  return (
    card.completedAndDecisions.length +
    card.inProgressAndBlockers.length +
    card.constraints.length +
    card.artifactRefs.reduce((sum, ref) => sum + ref.length, 0)
  );
}

/**
 * Builds a strictly bounded structured handoff card (`<= ROOM_HANDOFF_CARD_MAX_CHARS`).
 * Never calls an LLM; callers supply structured fields or deterministic extraction fallback.
 */
export function buildBoundedSeatHandoffCard(input: {
  readonly card: SeatHandoffCardInput;
  readonly generation: number;
  readonly now: IsoDateTime;
  readonly maxChars?: number | undefined;
}): SeatHandoffCard {
  const maxChars = input.maxChars ?? ROOM_HANDOFF_CARD_MAX_CHARS;
  const dedupedRefs = Array.from(
    new Set((input.card.artifactRefs ?? []).map((r) => r.trim()).filter((r) => r.length > 0)),
  ).slice(0, 12);

  let completedAndDecisions = compactText(input.card.completedAndDecisions ?? "", 500);
  let inProgressAndBlockers = compactText(input.card.inProgressAndBlockers ?? "", 400);
  let constraints = compactText(input.card.constraints ?? "", 300);
  let artifactRefs = dedupedRefs.map((r) => compactText(r, 120));

  while (
    cardCharLength({ completedAndDecisions, inProgressAndBlockers, artifactRefs, constraints }) >
    maxChars
  ) {
    const excess =
      cardCharLength({ completedAndDecisions, inProgressAndBlockers, artifactRefs, constraints }) -
      maxChars;
    if (
      completedAndDecisions.length >= 80 &&
      completedAndDecisions.length >= inProgressAndBlockers.length
    ) {
      completedAndDecisions = compactText(
        completedAndDecisions,
        Math.max(40, completedAndDecisions.length - Math.max(16, excess)),
      );
    } else if (inProgressAndBlockers.length >= 60) {
      inProgressAndBlockers = compactText(
        inProgressAndBlockers,
        Math.max(32, inProgressAndBlockers.length - Math.max(16, excess)),
      );
    } else if (constraints.length >= 40) {
      constraints = compactText(
        constraints,
        Math.max(24, constraints.length - Math.max(12, excess)),
      );
    } else if (artifactRefs.length > 0) {
      artifactRefs = artifactRefs.slice(0, -1);
    } else {
      break;
    }
  }

  return {
    completedAndDecisions,
    inProgressAndBlockers,
    artifactRefs,
    constraints,
    updatedAt: input.now,
    generation: Math.max(1, input.generation),
    sourceRunId: input.card.sourceRunId ?? null,
  };
}

/**
 * Pure deterministic fallback that builds a `SeatHandoffCard` strictly from THIS seat's own
 * recent explicit entries and optional note — zero cross-seat history scraping and zero LLM calls.
 */
export function deriveFallbackSeatHandoffCard(input: {
  readonly seat: Pick<ProjectRoomSeat, "seatId" | "handle" | "handoffCard" | "contextGeneration">;
  readonly entries: ReadonlyArray<ProjectRoomEntry>;
  readonly note?: string | undefined;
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
  const inProgressAndBlockers =
    input.note && input.note.trim().length > 0
      ? input.note.trim()
      : (previous?.inProgressAndBlockers ?? "");
  const constraints = previous?.constraints ?? "";

  return buildBoundedSeatHandoffCard({
    card: {
      completedAndDecisions,
      inProgressAndBlockers,
      artifactRefs: collectedRefs,
      constraints,
      sourceRunId: latestOwn?.sourceRunId ?? previous?.sourceRunId ?? null,
    },
    generation: input.generation,
    now: input.now,
  });
}

/**
 * V2 `handoff` capsule: strictly role + compact whiteboard + structured `SeatHandoffCard` + optional note.
 * NEVER scrapes recent chat entries from room history.
 */
export function buildHandoffCapsuleV2(input: {
  readonly room: Pick<ProjectRoom, "id" | "title" | "whiteboard">;
  readonly seat: Pick<ProjectRoomSeat, "handle" | "name" | "role" | "responsibility">;
  readonly card: SeatHandoffCard;
  readonly note?: string | undefined;
  readonly maxBytes?: number | undefined;
}): string {
  const maxBytes = input.maxBytes ?? ROOM_HANDOFF_CAPSULE_MAX_CHARS;
  const lines: string[] = [
    `[项目群换班接棒] 群：${compactText(input.room.title, 120)}`,
    `你的身份：@${input.seat.name || input.seat.handle}（${input.seat.role === "lead" ? "群主" : "席位"}）`,
  ];
  if (input.seat.responsibility.trim().length > 0) {
    lines.push(`职责：${compactText(input.seat.responsibility, 240)}`);
  }
  if (input.room.whiteboard.trim().length > 0) {
    lines.push(`精简白板：${compactText(input.room.whiteboard, 320)}`);
  }
  lines.push(`交接卡（G${input.card.generation}）：`);
  if (input.card.completedAndDecisions.trim().length > 0) {
    lines.push(`- 已完成与决策：${input.card.completedAndDecisions.trim()}`);
  }
  if (input.card.inProgressAndBlockers.trim().length > 0) {
    lines.push(`- 进行中与阻塞：${input.card.inProgressAndBlockers.trim()}`);
  }
  if (input.card.artifactRefs.length > 0) {
    lines.push(`- 工件引用：${input.card.artifactRefs.join("；")}`);
  }
  if (input.card.constraints.trim().length > 0) {
    lines.push(`- 约束条件：${input.card.constraints.trim()}`);
  }
  if (input.note && input.note.trim().length > 0) {
    lines.push(`交接备注：${compactText(input.note, 260)}`);
  }
  lines.push("请在新会话中基于以上结构化交接卡继续推进；如需更多上下文可调用 t3_room_read。");
  return truncateUtf8Bytes(lines.join("\n"), maxBytes);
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
  readonly defaultDispatchContext: "continue" | "handoff" | "clean";
}

export function resolveEffectiveRoomContextPolicy(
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
  const defaultDispatchContext =
    seatPolicy?.defaultDispatchContext ?? roomPolicy?.defaultDispatchContext ?? "continue";

  return {
    maxContextTokens,
    warnContextTokens,
    hardContextRatio,
    warnContextRatio,
    idleRotateAfterMs,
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
      readonly reason: "hard_tokens" | "idle_rotate";
      readonly hardLimitTokens: number;
      readonly warnLimitTokens: number;
    };

/**
 * Evaluates seat context lifecycle thresholds:
 * - hard limit = min(maxContextTokens=400_000, modelWindow * 0.70)
 * - warn limit = min(warnContextTokens=350_000, modelWindow * 0.60)
 * - optional idleRotateAfterMs (cross-day / idle rotation)
 */
export function evaluateSeatContextLifecycle(input: {
  readonly roomPolicy?: RoomContextPolicy | null | undefined;
  readonly seatPolicy?: RoomContextPolicy | null | undefined;
  readonly usedTokens: number | null;
  readonly modelMaxTokens: number | null;
  readonly lastActiveAt: string | null | undefined;
  readonly nowMs: number;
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
