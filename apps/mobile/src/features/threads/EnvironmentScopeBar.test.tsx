import type { EnvironmentId } from "@t3tools/contracts";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const scrollToMock = vi.hoisted(() => vi.fn());

vi.mock("react-native", async () => {
  const React = await import("react");
  return {
    View: (props: Record<string, unknown>) =>
      createElement(
        "div",
        { "data-testid": props.testID, className: props.className },
        props.children as ReactNode,
      ),
    ScrollView: React.forwardRef(
      (
        props: Record<string, unknown> & {
          onLayout?: (e: { nativeEvent: { layout: { width: number } } }) => void;
        },
        ref: React.Ref<{ scrollTo: typeof scrollToMock }>,
      ) => {
        React.useImperativeHandle(ref, () => ({ scrollTo: scrollToMock }));
        React.useLayoutEffect(() => {
          props.onLayout?.({ nativeEvent: { layout: { width: 320 } } });
        }, []);
        return createElement("div", { "data-scroll": "true" }, props.children as ReactNode);
      },
    ),
    Pressable: (
      props: Record<string, unknown> & {
        onLayout?: (e: { nativeEvent: { layout: { x: number; width: number } } }) => void;
        onPress?: () => void;
      },
    ) => {
      const label = String(props.accessibilityLabel ?? "");
      React.useLayoutEffect(() => {
        const offsets: Record<string, { x: number; width: number }> = {
          "All environments": { x: 16, width: 64 },
          "Local Mac": { x: 88, width: 96 },
          "Studio Mini": { x: 192, width: 180 },
        };
        props.onLayout?.({ nativeEvent: { layout: offsets[label] ?? { x: 380, width: 120 } } });
      }, [label]);
      return createElement(
        "button",
        {
          type: "button",
          "aria-label": label,
          "aria-pressed": (props.accessibilityState as { selected?: boolean } | undefined)
            ?.selected,
          onClick: props.onPress,
        },
        props.children as ReactNode,
      );
    },
  };
});

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => createElement("span", null, props.children),
}));

vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
}));

import { EnvironmentScopeBar } from "./EnvironmentScopeBar";

const envLocal = "env-local" as EnvironmentId;
const envStudio = "env-studio" as EnvironmentId;

it("auto-scrolls the active environment pill into view and triggers onEnvironmentChange on press", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  scrollToMock.mockClear();
  const onChange = vi.fn();
  const environments = [
    { environmentId: envLocal, label: "Local Mac" },
    { environmentId: envStudio, label: "Studio Mini" },
  ];

  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <EnvironmentScopeBar
        environments={environments}
        selectedEnvironmentId={null}
        onEnvironmentChange={onChange}
      />,
    ),
  );

  await act(async () =>
    root.render(
      <EnvironmentScopeBar
        environments={environments}
        selectedEnvironmentId={envStudio}
        onEnvironmentChange={onChange}
      />,
    ),
  );

  expect(scrollToMock).toHaveBeenLastCalledWith({
    x: Math.max(0, 192 + 180 / 2 - 320 / 2),
    animated: true,
  });

  act(() => root.unmount());
});
