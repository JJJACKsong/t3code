import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import { PhoneComposerAction } from "../../components/phone/PhoneComposerAction";
import { DOUBLE_TAP_MS, nextTapGuardState, remainingDoubleTapMs } from "./composerSendPresentation";

export function useComposerTapGuard(
  enabled: boolean,
  token: string | boolean,
  resetWhenFalse = false,
) {
  const [guard, setGuard] = useState<{
    readonly token: string | boolean;
    readonly armed: boolean;
    readonly expired: boolean;
  }>({ token, armed: false, expired: true });
  const guardUntilRef = useRef(0);
  const nextGuard = nextTapGuardState(guard, { enabled, token, resetWhenFalse });
  if (nextGuard !== guard) setGuard(nextGuard);
  const active = enabled && guard.armed && !guard.expired;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the visual double-tap guard after the window elapses
  useEffect(() => {
    if (!active) {
      guardUntilRef.current = 0;
      return;
    }
    const startedAt = Date.now();
    guardUntilRef.current = startedAt + DOUBLE_TAP_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const remaining = remainingDoubleTapMs(startedAt, Date.now(), DOUBLE_TAP_MS);
      if (remaining > 0) {
        timer = setTimeout(check, remaining);
        return;
      }
      guardUntilRef.current = 0;
      setGuard((current) =>
        current.token === guard.token && current.armed && !current.expired
          ? { ...current, expired: true }
          : current,
      );
    };
    timer = setTimeout(check, DOUBLE_TAP_MS);
    return () => {
      if (timer !== null) clearTimeout(timer);
      guardUntilRef.current = 0;
    };
  }, [active, guard.token]);
  const isBlocked = () => enabled && (active || Date.now() < guardUntilRef.current);
  return { active, isBlocked };
}

export function useComposerSubmitGuard(input: {
  readonly phone: boolean;
  readonly showStopAction: boolean;
  readonly composerDraftKey: string;
}) {
  const stopGuard = useComposerTapGuard(input.phone, input.showStopAction, true);
  const draftGuard = useComposerTapGuard(input.phone, input.composerDraftKey);
  const guardDraftSubmit = <T,>(run: () => T): T | undefined => {
    if (draftGuard.isBlocked()) return undefined;
    return run();
  };
  return { stopGuard, draftGuard, guardDraftSubmit };
}

/** Phone composer Stop/Resume slot wired to the double-tap guards. */
export function PhoneComposerStopOrResume(props: {
  readonly mode: "stop" | "resume";
  readonly canOperateThread: boolean;
  readonly resumingQueue: boolean;
  readonly stopGuard: ReturnType<typeof useComposerTapGuard>;
  readonly draftGuard: ReturnType<typeof useComposerTapGuard>;
  readonly onStopThread: () => void;
  readonly onResumeQueue: () => void;
}) {
  const gt = useGT();
  if (props.mode === "stop") {
    return (
      <PhoneComposerAction
        accessibilityLabel={gt`Stop agent`}
        icon="stop"
        disabled={!props.canOperateThread || props.stopGuard.active}
        onPress={() => {
          if (!props.stopGuard.isBlocked()) props.onStopThread();
        }}
      />
    );
  }
  return (
    <PhoneComposerAction
      accessibilityLabel={gt`Resume thread`}
      icon="play"
      disabled={!props.canOperateThread || props.resumingQueue || props.draftGuard.active}
      onPress={() => {
        if (props.draftGuard.isBlocked()) return;
        props.onResumeQueue();
      }}
    />
  );
}
