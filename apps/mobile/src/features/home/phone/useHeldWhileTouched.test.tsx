// oxlint-disable t3code/no-mock-soup-in-tests -- React Native's app state and Home's route have no jsdom counterpart.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const app = vi.hoisted(() => ({
  visible: true,
  listeners: new Map<string, (state: string) => void>(),
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (event: string, listener: (state: string) => void) => {
      app.listeners.set(event, listener);
      return { remove: () => app.listeners.delete(event) };
    },
  },
}));
vi.mock("../home-route-visibility", () => ({ useHomeRouteVisible: () => app.visible }));

import { useHeldWhileTouched } from "./useHeldWhileTouched";

type Held = ReturnType<typeof useHeldWhileTouched<string>>;
let page: Held;
let root: ReturnType<typeof createRoot>;
function Page(props: { readonly value: string; readonly onRender: (held: Held) => void }) {
  props.onRender(useHeldWhileTouched(props.value));
  return null;
}
const show = (value: string) =>
  act(() => root.render(<Page value={value} onRender={(held) => void (page = held)} />));
const fingers = (count: number) => ({ nativeEvent: { touches: Array(count) } }) as never;

/** A finger goes down and the list starts to follow it, as Android reports it. */
async function drag() {
  await act(() => page.touchProps.onTouchStart(fingers(1)));
  await act(() => page.touchProps.onTouchCancel());
  await act(() => page.scrollProps.onScrollBeginDrag());
}

beforeEach(async () => {
  vi.useFakeTimers();
  app.visible = true;
  root = createRoot(document.createElement("div"));
  await show("old");
  await drag();
  await show("new");
  expect(page.value).toBe("old");
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.useRealTimers();
});

it.each([
  ["a cancelled touch", () => page.touchProps.onTouchCancel()],
  ["leaving the app", () => app.listeners.get("change")!("background")],
  ["the notification shade", () => app.listeners.get("blur")!("active")],
])("lets go of an interrupted drag at once: %s", async (_name, interrupt) => {
  await act(interrupt);
  expect(page.value).toBe("new");
});

it("lets go of an interrupted drag at once when another page covers it", async () => {
  app.visible = false;
  await show("new");
  expect(page.value).toBe("new");
});

it("keeps still from the touch until the scroll it started has ended", async () => {
  await act(() => vi.advanceTimersByTime(1_000));
  expect(page.value).toBe("old");
  await act(() => page.scrollProps.onScrollEndDrag());
  await act(() => vi.advanceTimersByTime(150));
  await act(() => page.scrollProps.onScroll());
  await act(() => vi.advanceTimersByTime(150));
  expect(page.value).toBe("old");
  await act(() => vi.advanceTimersByTime(100));
  expect(page.value).toBe("new");
});

it("keeps still for as long as a drag goes on, and lets go once nothing is heard of it", async () => {
  for (let step = 0; step < 15; step += 1) {
    await act(() => vi.advanceTimersByTime(1_000));
    await act(() => page.scrollProps.onScroll());
    expect(page.value).toBe("old");
  }
  await act(() => vi.advanceTimersByTime(2_100));
  expect(page.value).toBe("new");
});

it("lets a tap end the hold of a drag whose end never came", async () => {
  await act(() => page.touchProps.onTouchStart(fingers(1)));
  await act(() => page.touchProps.onTouchEnd(fingers(0)));
  expect(page.value).toBe("new");
});
