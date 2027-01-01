import { formatTaskRelativeTime } from "@t3tools/client-runtime/taskboard";
import { useGT, useMessages } from "gt-react-native";

import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import type { ReactNode } from "react";
import { PhoneRow, ProgressWave } from "../../../components/phone/PhoneRow";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SymbolView } from "../../../components/ui/AppSymbol";
import {
  resolveMobileTaskRowInteraction,
  resolveMobileTaskRowSummary,
  resolveMobileTaskboardPermissions,
  type TaskboardRow,
} from "../taskboard-mobile";
import { TaskMark } from "./TaskMark";

/** One sentence on where the task stands. What may be long goes last, where it can be cut. */
function useTaskLine({ live, task }: TaskboardRow, nowMs: number): string {
  const gt = useGT();
  const m = useMessages();
  const time = formatTaskRelativeTime(
    task.status === "done" ? (task.closedAt ?? task.updatedAt) : task.updatedAt,
    nowMs,
    m,
  );
  if (task.status === "done") return [time, task.closeSummary.trim()].filter(Boolean).join(" · ");
  const summary = resolveMobileTaskRowSummary(task, live, m)?.text ?? null;
  const helpers = live.subagentCount > 0 ? ` +${live.subagentCount}` : "";
  const standing = () => {
    switch (live.visualState) {
      case "working":
        return live.elapsedLabel
          ? gt`Working ${{ time: live.elapsedLabel }}${{ suffix: helpers }}`
          : gt`Working${{ suffix: helpers }}`;
      case "review":
        return gt`Done, have a look`;
      case "unknown":
        return gt`Status unknown`;
      default:
        return null;
    }
  };
  const rests = ["review", "unknown", "idle", "todo", "parked"].includes(live.visualState);
  return [standing(), rests ? time : null, summary].filter(Boolean).join(" · ");
}

export function TaskRow(props: {
  readonly row: TaskboardRow;
  readonly place: string;
  readonly done: boolean;
  /** Its machine is away, so nothing about the task can change. */
  readonly offline: boolean;
  readonly launching: boolean;
  /** The thread that worked on it was deleted. */
  readonly threadGone: boolean;
  /** Changes whenever the thread at work on it has something new. */
  readonly progress: ReactNode;
  readonly nowMs: number;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMark: () => void;
  readonly onOpenThread: () => void;
  readonly onOpenDetails: () => void;
  readonly onLaunch: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { place, row } = props;
  const { live, task } = row;
  const line = useTaskLine(row, props.nowMs);
  const permissions = resolveMobileTaskboardPermissions(row.board);
  const { rowAction, trailingAction } = resolveMobileTaskRowInteraction(
    task,
    permissions,
    props.threadGone,
  );
  const waits = live.needsAttention;
  return (
    <PhoneRow
      tone={waits ? "accent" : "plain"}
      control={
        <TaskMark
          title={task.title}
          done={props.done}
          onAccent={waits}
          disabled={permissions.isReadOnly || props.offline}
          onPress={props.onMark}
        />
      }
      overline={place}
      title={task.title}
      titleLines={2}
      detail={line}
      detailLines={2}
      first={props.first}
      last={props.last}
      accessibilityLabel={[place, `#${task.id} ${task.title}`, line].filter(Boolean).join(", ")}
      onPress={rowAction === "thread" ? props.onOpenThread : props.onOpenDetails}
      trailing={
        <>
          {live.visualState === "working"
            ? (props.progress ?? <ProgressWave progressKey="0" />)
            : null}
          {trailingAction === "launch" ? (
            <PhoneIconButton
              variant="tonal"
              accessibilityLabel={gt`Start task #${{ id: task.id }}`}
              icon="play.fill"
              disabled={props.launching || props.offline}
              onPress={props.onLaunch}
            />
          ) : trailingAction === "details" ? (
            <PhoneIconButton
              accessibilityLabel={gt`Details for task #${{ id: task.id }}`}
              onPress={props.onOpenDetails}
            >
              <SymbolView
                name="ellipsis"
                size={20}
                type="monochrome"
                tintColor={waits ? colors.onAccent : colors.textMuted}
              />
            </PhoneIconButton>
          ) : null}
        </>
      }
    />
  );
}
