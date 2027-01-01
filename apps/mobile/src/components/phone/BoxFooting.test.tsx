// oxlint-disable t3code/no-mock-soup-in-tests -- React Native View and theme hook require doubles in jsdom tests.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { BoxFooting, MESSAGE_BOX_RADIUS } from "./BoxFooting";

const composerBottomGutter = 6;
const surface = "#14161a";
const rendered = vi.hoisted(() => ({
  pointerEvents: undefined as string | undefined,
  style: undefined as Record<string, unknown> | undefined,
}));

vi.mock("react-native", () => ({
  View: (props: {
    readonly pointerEvents?: string;
    readonly style?: Record<string, unknown> | ReadonlyArray<Record<string, unknown> | undefined>;
  }) => {
    rendered.pointerEvents = props.pointerEvents;
    rendered.style = Array.isArray(props.style)
      ? Object.assign({}, ...props.style.filter(Boolean))
      : props.style;
    return <div data-pointer-events={props.pointerEvents} />;
  },
}));

vi.mock("../ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
}));

vi.mock("./phoneTheme", () => ({
  usePhoneColors: () => ({ surface }),
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rendered.pointerEvents = undefined;
  rendered.style = undefined;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("stays opaque and covers the bottom inset, gutter, and corner radius with keyboard collapsed", () => {
  const bottomInset = 24;

  act(() => {
    root.render(<BoxFooting bottomInset={bottomInset} />);
  });

  expect(rendered.pointerEvents).toBe("none");
  expect(rendered.style).toMatchObject({
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: bottomInset + composerBottomGutter + MESSAGE_BOX_RADIUS,
    backgroundColor: surface,
  });
  expect(rendered.style?.opacity).not.toBe(0);
});

it("covers the gutter and corner radius when bottomInset is zero", () => {
  act(() => {
    root.render(<BoxFooting bottomInset={0} />);
  });

  expect(rendered.pointerEvents).toBe("none");
  expect(rendered.style).toMatchObject({
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: composerBottomGutter + MESSAGE_BOX_RADIUS,
    backgroundColor: surface,
  });
  expect(rendered.style?.opacity).not.toBe(0);
});
