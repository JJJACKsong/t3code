import { cn } from "../../lib/cn";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  finishOpenRouterSignIn,
  getOpenRouterSignInStatus,
  startOpenRouterSignIn,
} from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, TextInput, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { runSpeech } from "../voice-input/voiceDestination";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | { readonly kind: "waiting"; readonly state: string }
  | { readonly kind: "code"; readonly state: string };

/** Drops late OpenRouter sign-in completions after leaving, restarting, or switching target. */
export function createCloudVoiceSignInGuard() {
  let session = 0;
  let activeSession: number | null = null;
  let closed = false;
  let commit: (() => void) | null = null;
  return {
    begin(nextCommit: (() => void) | null) {
      if (closed) return;
      activeSession = ++session;
      commit = nextCommit;
    },
    invalidate() {
      session += 1;
      activeSession = null;
      commit = null;
    },
    reopen() {
      closed = false;
    },
    close() {
      closed = true;
      session += 1;
      activeSession = null;
      commit = null;
    },
    consume():
      | { readonly valid: true; readonly commit: (() => void) | null }
      | { readonly valid: false } {
      if (closed || activeSession === null || activeSession !== session) {
        return { valid: false };
      }
      const pending = commit;
      activeSession = null;
      commit = null;
      session += 1;
      return { valid: true, commit: pending };
    },
  };
}

/**
 * Signs in with OpenRouter, which creates a key for the environment. OpenRouter returns to the
 * environment when it can; otherwise it shows a code to paste here.
 */
export function OpenRouterSignIn({
  prepared,
  onSignInStart,
  onSignedIn,
}: {
  readonly prepared: PreparedConnection;
  readonly onSignInStart?: () => void;
  readonly onSignedIn: () => void;
}) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [shownPrepared, setShownPrepared] = useState(prepared);
  if (shownPrepared !== prepared) {
    setShownPrepared(prepared);
    setPhase({ kind: "idle" });
    setCode("");
    setError("");
  }
  const mountedRef = useRef(true);
  const attemptRef = useRef(0);
  const latestPreparedRef = useRef(prepared);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime and invalidates in-flight sign-in callbacks on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      attemptRef.current += 1;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidates in-flight sign-in callbacks when the connection changes
  useEffect(() => {
    latestPreparedRef.current = prepared;
    return () => {
      attemptRef.current += 1;
    };
  }, [prepared]);

  const start = async () => {
    const attempt = ++attemptRef.current;
    const targetPrepared = latestPreparedRef.current;
    onSignInStart?.();
    setError("");
    setPhase({ kind: "starting" });
    const signIn = await runSpeech(startOpenRouterSignIn(targetPrepared)).catch(() => null);
    if (
      !mountedRef.current ||
      attempt !== attemptRef.current ||
      latestPreparedRef.current !== targetPrepared
    )
      return;
    const opened =
      signIn !== null && (await tryOpenExternalUrl(signIn.authorizationUrl, "provider-auth"));
    if (
      !mountedRef.current ||
      attempt !== attemptRef.current ||
      latestPreparedRef.current !== targetPrepared
    )
      return;
    if (!signIn || !opened) {
      setError(gt`Couldn’t start signing in with OpenRouter. Try again.`);
      setPhase({ kind: "idle" });
      return;
    }
    setPhase({ kind: signIn.pasteCode ? "code" : "waiting", state: signIn.state });
  };

  const waitingFor = phase.kind === "waiting" ? phase.state : null;
  const handleStatus = useEffectEvent((status: string) => {
    if (status === "signed-in") {
      onSignedIn();
      return;
    }
    if (status === "pending") return;
    setError(
      status === "rejected"
        ? gt`OpenRouter didn’t accept this sign-in. Sign in again.`
        : status === "unavailable"
          ? gt`Couldn’t reach OpenRouter. Try again.`
          : gt`This OpenRouter sign-in expired. Sign in again.`,
    );
    setPhase({ kind: "idle" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- OpenRouter finishes in the browser; returning to the app is when the sign-in may have finished.
  useEffect(() => {
    if (waitingFor === null) return;
    let active = true;
    const attempt = attemptRef.current;
    // Asks about this sign-in, not whether a key exists, so replacing a saved key works too.
    const subscription = AppState.addEventListener("change", (appState) => {
      if (appState !== "active") return;
      void runSpeech(getOpenRouterSignInStatus(prepared, waitingFor)).then(
        ({ status }) => {
          if (!active || !mountedRef.current || attempt !== attemptRef.current) return;
          handleStatus(status);
        },
        () => {
          // Checked again the next time the app comes back.
        },
      );
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [waitingFor, prepared]);

  const finish = async (state: string) => {
    const attempt = attemptRef.current;
    setError("");
    let failed: unknown = null;
    try {
      await runSpeech(finishOpenRouterSignIn(prepared, state, code.trim()));
    } catch (cause) {
      failed = cause ?? true;
    }
    if (!mountedRef.current || attempt !== attemptRef.current) return;
    if (failed !== null) {
      setError(
        failed instanceof Error && failed.message
          ? failed.message
          : gt`OpenRouter didn’t accept this code. Sign in again.`,
      );
      return;
    }
    onSignedIn();
  };

  return (
    <View className="gap-3">
      {phase.kind === "code" ? (
        <>
          <TextInput
            accessibilityLabel={gt`Code from OpenRouter`}
            placeholder={gt`Code from OpenRouter`}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            className={cn(
              "rounded-lg border border-border-subtle px-3 py-2 text-foreground",
              phone && "min-h-12 bg-input",
            )}
            value={code}
            onChangeText={setCode}
          />
          <Button
            label={gt`Finish`}
            size="compact"
            disabled={!code.trim()}
            onPress={() => void finish(phase.state)}
          />
        </>
      ) : (
        <Button
          label={phase.kind === "waiting" ? gt`Sign in again` : gt`Sign in with OpenRouter`}
          tone="contrast"
          size="compact"
          leading={<ProviderIcon provider="openrouter" size={16} />}
          disabled={phase.kind === "starting"}
          onPress={() => void start()}
        />
      )}
      {phase.kind === "waiting" && (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Finish signing in on OpenRouter, then come back here.`}
        </Text>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      ) : null}
      {/* The key field below is the other way to set up OpenRouter. */}
      <View className="flex-row items-center gap-3">
        <View className={cn("h-px flex-1", phone ? "bg-border" : "bg-border-subtle")} />
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`or paste an API key`}
        </Text>
        <View className={cn("h-px flex-1", phone ? "bg-border" : "bg-border-subtle")} />
      </View>
    </View>
  );
}
