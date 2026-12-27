import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_READ_ALOUD_SETTINGS,
  EMPTY_SPEECH_SYNTHESIS_CATALOG,
  READ_ALOUD_LABELS,
  type ReadAloudSettings,
} from "@t3tools/contracts/readAloud";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ReadAloudSection } from "./ReadAloudSection";

const mocks = vi.hoisted(() => ({
  settings: null as ReadAloudSettings | null,
  failures: 0,
  pendingKey: null as Promise<void> | null,
  catalogError: "",
  connection: { environmentId: "voice-host" },
  playback: { id: null, status: "idle" },
  appStateListeners: new Set<(state: string) => void>(),
  openRouter: {
    start: null as
      | null
      | (() => Promise<{ state: string; authorizationUrl: string; pasteCode: boolean }>),
    status: null as null | (() => Promise<{ status: string }>),
    finish: null as null | (() => Promise<void>),
  },
}));
vi.mock("../layout/useAndroidPhone", () => ({ useAndroidPhone: () => false }));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => AsyncResult.success({ readAloud: mocks.settings }),
}));
// Its provider logo loads Expo's image module, which this test environment does not run.
vi.mock("./OpenRouterSignIn", () => ({ OpenRouterSignIn: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: async () => true }));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (patch: { readAloud: ReadAloudSettings }) => {
    mocks.settings = patch.readAloud;
  },
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: [{ environmentId: "voice-host", label: "Voice host" }] }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  usePreparedConnection: () => Option.some(mocks.connection),
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.add(listener);
      return {
        remove: () => {
          mocks.appStateListeners.delete(listener);
        },
      };
    },
  },
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  ScrollView: (props: { children?: ReactNode }) => <div>{props.children}</div>,
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText(value: string): void;
    accessibilityLabel: string;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("expo-speech", () => ({ getAvailableVoicesAsync: async () => [] }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({
    children,
    accessibilityRole,
  }: {
    children?: ReactNode;
    accessibilityRole?: "alert";
  }) => <p role={accessibilityRole}>{children}</p>,
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: (props: { children?: ReactNode }) => <section>{props.children}</section>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: { label: string; onPress(): void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({ label, onPress }: { label: string; onPress(): void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/ListToggleRow", () => ({ ListToggleRow: () => null }));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress(): void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../read-aloud/playback", () => ({
  readAloudController: { subscribe: () => () => {}, getSnapshot: () => mocks.playback, stop() {} },
}));
vi.mock("@t3tools/client-runtime/voice-input", () => ({
  getSpeechSynthesisModels: () => "catalog",
  getCloudSpeechKeys: () => "keys",
  setCloudSpeechKey: () => "key",
  startOpenRouterSignIn: () => "openrouter-start",
  getOpenRouterSignInStatus: () => "openrouter-status",
  finishOpenRouterSignIn: () => "openrouter-finish",
}));
// Confirms at once, as if the user accepted every dialog.
vi.mock("../../components/ui/Dialog", () => ({
  confirm: (request: { onConfirm(): void }) => request.onConfirm(),
}));
vi.mock("../voice-input/voiceDestination", () => ({
  runSpeech: async (operation: string) => {
    if (operation === "openrouter-start") return mocks.openRouter.start?.();
    if (operation === "openrouter-status") return mocks.openRouter.status?.();
    if (operation === "openrouter-finish") return mocks.openRouter.finish?.();
    if (operation === "catalog")
      return {
        ...EMPTY_SPEECH_SYNTHESIS_CATALOG,
        apiKeyProvider: "xai",
        error: mocks.catalogError,
      };
    if (operation === "keys") return { openai: false, xai: true, elevenlabs: true };
    if (mocks.pendingKey) return mocks.pendingKey;
    if (mocks.failures-- > 0) throw new Error("key operation failed");
  },
}));

async function mount() {
  await using cleanup = new AsyncDisposableStack();
  const reactGlobal = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  };
  const previous = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
  reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  cleanup.defer(() => {
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = previous;
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup.defer(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      host.remove();
    }
  });
  await act(async () => root.render(<ReadAloudSection />));
  const owned = cleanup.move();
  return {
    host,
    async [Symbol.asyncDispose]() {
      await owned.disposeAsync();
    },
  };
}

async function click(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll("button")].find((entry) => entry.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it.each(["retry", "source change"])("clears a failed key operation after %s", async (action) => {
  mocks.settings = {
    ...DEFAULT_READ_ALOUD_SETTINGS,
    provider: "xai",
    environmentId: EnvironmentId.make("voice-host"),
  };
  mocks.failures = 1;
  mocks.pendingKey = null;
  mocks.catalogError = "";
  await using screen = await mount();
  await click(screen.host, "Remove shared API key");
  expect(screen.host.querySelector('[role="alert"]')?.textContent).toContain("Could not remove");
  if (action === "retry") {
    mocks.catalogError = "Later catalog error";
    await click(screen.host, "Remove shared API key");
  } else {
    await click(screen.host, "Speech provider");
    await click(screen.host, "Off");
  }
  if (action === "retry")
    expect(screen.host.querySelector('[role="alert"]')?.textContent).toBe("Later catalog error");
  else expect(screen.host.querySelector('[role="alert"]')).toBeNull();
});

it.each(["save", "remove"])(
  "ignores stale key %s completions after switching providers",
  async (operation) => {
    mocks.settings = {
      ...DEFAULT_READ_ALOUD_SETTINGS,
      provider: "xai",
      environmentId: EnvironmentId.make("voice-host"),
    };
    mocks.failures = 0;
    mocks.catalogError = "";
    const pending = Promise.withResolvers<void>();
    mocks.pendingKey = pending.promise;
    await using screen = await mount();
    const draft = () =>
      screen.host.querySelector<HTMLInputElement>('input[aria-label="Read-aloud API key"]')!;
    const enter = async (value: string) =>
      act(async () => {
        draft().value = value;
        draft().dispatchEvent(new Event("input", { bubbles: true }));
      });
    await enter("original key");
    await click(screen.host, operation === "save" ? "Save key" : "Remove shared API key");
    await click(screen.host, "Speech provider");
    await click(screen.host, READ_ALOUD_LABELS.elevenlabs);
    await enter("new provider draft");
    await act(async () => {
      if (operation === "save") pending.resolve();
      else pending.reject(new Error("old provider failed"));
      await pending.promise.catch(() => {});
    });
    expect(draft().value).toBe("new provider draft");
    expect(screen.host.querySelector('[role="alert"]')).toBeNull();
  },
);

async function mountOpenRouterSignIn(props: {
  readonly onSignInStart?: () => void;
  readonly onSignedIn: () => void;
}) {
  const { OpenRouterSignIn } =
    await vi.importActual<typeof import("./OpenRouterSignIn")>("./OpenRouterSignIn");
  const reactGlobal = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  };
  const previous = reactGlobal.IS_REACT_ACT_ENVIRONMENT;
  reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <OpenRouterSignIn
        prepared={mocks.connection as never}
        onSignInStart={props.onSignInStart}
        onSignedIn={props.onSignedIn}
      />,
    ),
  );
  const unmount = async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      host.remove();
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  };
  return { host, unmount };
}

it("ignores late OpenRouter status callbacks after unmount or restart", async () => {
  mocks.appStateListeners.clear();
  const status1 = Promise.withResolvers<{ status: string }>();
  const status2 = Promise.withResolvers<{ status: string }>();
  let statusCall = 0;
  mocks.openRouter.start = async () => ({
    state: `state-${statusCall}`,
    authorizationUrl: "https://openrouter.ai/auth",
    pasteCode: false,
  });
  mocks.openRouter.status = () => (statusCall++ === 0 ? status1.promise : status2.promise);

  const onSignInStart = vi.fn();
  const onSignedIn = vi.fn();
  const screen = await mountOpenRouterSignIn({ onSignInStart, onSignedIn });

  await click(screen.host, "Sign in with OpenRouter");
  expect(onSignInStart).toHaveBeenCalledTimes(1);
  await act(async () => {
    for (const listener of mocks.appStateListeners) listener("active");
  });

  // Restarting invalidates the earlier status check even if it resolves signed-in later.
  await click(screen.host, "Sign in again");
  expect(onSignInStart).toHaveBeenCalledTimes(2);
  await act(async () => {
    status1.resolve({ status: "signed-in" });
    await status1.promise;
  });
  expect(onSignedIn).not.toHaveBeenCalled();

  await act(async () => {
    for (const listener of mocks.appStateListeners) listener("active");
  });
  await screen.unmount();
  await act(async () => {
    status2.resolve({ status: "signed-in" });
    await status2.promise;
  });
  expect(onSignedIn).not.toHaveBeenCalled();
});

it("ignores late OpenRouter code submission callbacks after unmount", async () => {
  const finish = Promise.withResolvers<void>();
  mocks.openRouter.start = async () => ({
    state: "code-state",
    authorizationUrl: "https://openrouter.ai/auth",
    pasteCode: true,
  });
  mocks.openRouter.finish = () => finish.promise;

  const onSignedIn = vi.fn();
  const screen = await mountOpenRouterSignIn({ onSignedIn });
  await click(screen.host, "Sign in with OpenRouter");
  const codeInput = screen.host.querySelector<HTMLInputElement>(
    'input[aria-label="Code from OpenRouter"]',
  )!;
  await act(async () => {
    codeInput.value = "abc-123";
    codeInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(screen.host, "Finish");
  await screen.unmount();
  await act(async () => {
    finish.resolve();
    await finish.promise;
  });
  expect(onSignedIn).not.toHaveBeenCalled();
});

it("drops stale cloud voice sign-in commits across invalidate, close, and revision changes", async () => {
  const { createCloudVoiceSignInGuard } =
    await vi.importActual<typeof import("./OpenRouterSignIn")>("./OpenRouterSignIn");
  const guard = createCloudVoiceSignInGuard();
  let revision = 0;
  let destination = "on-device";
  const captureChoice = () => {
    const captured = ++revision;
    return () => {
      if (captured === revision) destination = "openrouter";
    };
  };

  // Choice changed externally after sign-in began: commit must not overwrite on-device.
  guard.begin(captureChoice());
  revision += 1;
  const external = guard.consume();
  expect(external.valid).toBe(true);
  if (external.valid) external.commit?.();
  expect(destination).toBe("on-device");

  // Switching editing target invalidates pending sign-in.
  guard.begin(captureChoice());
  guard.invalidate();
  expect(guard.consume()).toEqual({ valid: false });

  // Closing the sheet discards pending sign-in and ignores new starts until reopened.
  guard.begin(captureChoice());
  guard.close();
  expect(guard.consume()).toEqual({ valid: false });
  guard.begin(captureChoice());
  expect(guard.consume()).toEqual({ valid: false });

  // Reopening (e.g. StrictMode remount) allows a fresh attempt that commits once.
  guard.reopen();
  guard.begin(captureChoice());
  const valid = guard.consume();
  expect(valid.valid).toBe(true);
  if (valid.valid) valid.commit?.();
  expect(destination).toBe("openrouter");
  expect(guard.consume()).toEqual({ valid: false });
});
