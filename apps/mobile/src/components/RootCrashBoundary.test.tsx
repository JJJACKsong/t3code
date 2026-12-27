import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { installCrashGuard } from "../lib/fatalCrashGuard";
import { RootCrashBoundary } from "./RootCrashBoundary";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- jsdom needs host elements in place of native controls.
vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: 35 },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  ScrollView: "div",
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- jsdom has no device screen to measure.
vi.mock("../features/layout/useAndroidPhone", () => ({ useAndroidPhone: () => true }));

const copy = vi.hoisted(() => vi.fn(async (_report: string) => true));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The real clipboard requires a native device.
vi.mock("expo-clipboard", () => ({ setStringAsync: copy }));

it("keeps a provider failure visible and can mount a fresh app after recovery", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container, { onCaughtError: () => {} });
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  let broken = true;
  function Provider() {
    if (broken) throw new Error("provider failed");
    return <div>restored</div>;
  }
  await act(() =>
    root.render(
      <RootCrashBoundary>
        <Provider />
      </RootCrashBoundary>,
    ),
  );
  expect(container.textContent).toContain("provider failed");
  expect(container.textContent).toContain("Provider");
  broken = false;
  await act(() => container.querySelectorAll("button")[1]!.click());
  expect(container.textContent).toBe("restored");

  const setGlobalHandler = vi.fn();
  installCrashGuard(false, { ErrorUtils: { getGlobalHandler: () => vi.fn(), setGlobalHandler } });
  await act(() => setGlobalHandler.mock.calls[0]![0](new Error("timer failed"), true));
  expect(container.textContent).toContain("timer failed");
  await act(async () => {
    container.querySelectorAll("button")[0]!.click();
    await vi.waitFor(() =>
      expect(copy).toHaveBeenCalledWith(expect.stringContaining("timer failed")),
    );
  });
  expect(container.textContent).toContain("已复制");
});
