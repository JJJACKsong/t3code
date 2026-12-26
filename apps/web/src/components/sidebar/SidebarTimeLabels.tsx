import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import {
  formatCompactRelativeTime,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { visibleClock } from "~/lib/visibleClock";
import { useNowMinute } from "../../hooks/useNowMinute";

// Subscribes to the minute tick itself, so only the label re-renders each
// minute. The minute is passed as the clock so it is the formatter's input.
export function RelativeTimeLabel(props: {
  timestamp: string | null;
  /** "5m ago" where a bare "5m" would read as how long something ran. */
  phrase?: boolean;
}) {
  const nowMinute = useNowMinute();
  const m = useMessages();
  const format = props.phrase ? formatRelativeTimeLabel : formatCompactRelativeTime;
  return props.timestamp === null
    ? null
    : format(props.timestamp, m, Date.parse(`${nowMinute}:00.000Z`));
}

// Self-ticking on the shared clock, keeping the snapshot stable until the displayed duration changes.
export function WorkingDurationLabel(props: { environmentId: EnvironmentId; startedMs: number }) {
  const readShownMs = () =>
    workingDurationShownMs(
      toServerClock(props.environmentId, secondTick.getSnapshot()) - props.startedMs,
    );
  const clock = visibleClock(secondTick, useOwnerWindow());
  const shownMs = useSyncExternalStore(clock.subscribe, readShownMs, readShownMs);
  const messages = useMessages();
  return <span className="tabular-nums">{formatWorkingDurationLabel(shownMs, messages)}</span>;
}
