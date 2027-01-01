import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { MarkdownCodeBlock } from "react-native-enriched-markdown";
import { expect, it, vi } from "vite-plus/test";
import { ReadAloudMarkdownText } from "../features/read-aloud/ReadAloudMarkdownText";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

// oxlint-disable t3code/no-mock-soup-in-tests -- jsdom has no native Markdown slots, speech player, clipboard or React Native views.
const native = vi.hoisted(() => ({
  reading: false,
  provider: "off",
  highlight: vi.fn(() => null),
  view: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("react-native", () => ({
  View: native.view,
  Text: native.view,
  ScrollView: native.view,
  Pressable: native.view,
  Platform: { OS: "android" },
  StyleSheet: { hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", mathRenderingEnabled: true }),
}));
vi.mock("../features/read-aloud/useReadAloudSettings", () => ({
  useReadAloudSettings: () => ({ provider: native.provider }),
}));
vi.mock("../features/read-aloud/playback", () => ({
  readAloudController: { subscribe: () => () => {}, isReading: () => native.reading },
}));
vi.mock("../features/read-aloud/ReadAloudButton", () => ({ useReadAloudHighlight: () => null }));
vi.mock("../features/read-aloud/readAloudFollow", () => ({}));
vi.mock("../features/threads/CopyTextButton", () => ({ CopyTextButton: () => null }));
vi.mock("../components/AssistantCitationSheet", () => ({ AssistantCitationSheet: () => null }));
vi.mock("../components/ui/Menu", () => ({ Menu: native.view }));
vi.mock("../components/ui/Dialog", () => ({}));
vi.mock("../lib/mobileTheme", () => ({ themeColorWithAlpha: () => "#000" }));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../lib/highlights", () => ({ highlightCode: native.highlight }));
vi.mock("../lib/clipboardWriteObserver", () => ({ notifyClipboardWriteStart: vi.fn() }));
vi.mock("../lib/composerContextClipboard", () => ({}));
vi.mock("../lib/copyTextWithHaptic", () => ({}));
vi.mock("./CodeBlockFrame", () => ({
  CodeBlockFrame: native.view,
  CodeBlockHeaderButton: () => null,
}));
vi.mock("./MermaidCodeBlock", () => ({ MermaidCodeBlock: () => "diagram" }));
vi.mock("./useEnrichedLinkVariants", () => ({ useEnrichedLinkVariants: () => ({}) }));

vi.mock("react-native-enriched-markdown", () => ({
  EnrichedMarkdownText: (props: {
    markdown: string;
    streaming: boolean;
    streamingConfig: unknown;
    onRenderedTextChange?: unknown;
    renderers?: { code: (block: MarkdownCodeBlock) => ReactNode };
  }) => {
    if (!props.renderers) return "equation";
    const block = (language: string) =>
      props.renderers?.code({
        id: language,
        kind: "code",
        placement: "root",
        code: "sample",
        language,
        isComplete: !props.streaming || props.markdown.endsWith("```"),
      });
    return (
      <div
        data-config={JSON.stringify(props.streamingConfig)}
        data-reading={!!props.onRenderedTextChange}
      >
        {block("kotlin")}
        {block("mermaid")}
        {block("math")}
      </div>
    );
  },
}));

// oxlint-enable t3code/no-mock-soup-in-tests

it("keeps open fences cheap and bridges rendered text only during playback or for readable selections", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const render = (streaming: boolean, markdown = "```kotlin\nsample") =>
    act(() =>
      root.render(
        <ReadAloudMarkdownText
          textStyle={{ fontSize: 14 } as NativeMarkdownTextStyle}
          streaming={streaming}
          markdown={markdown}
          readAloud={{ id: "reply", markdown, readable: !streaming }}
        />,
      ),
    );
  render(true);
  const view = container.firstElementChild!;
  expect(JSON.parse(view.getAttribute("data-config")!)).toEqual({
    animation: "none",
    smooth: false,
    codeBlockMode: "progressive",
  });
  expect(view.textContent).toBe("sample");
  expect(native.highlight).not.toHaveBeenCalled();
  expect(view.getAttribute("data-reading")).toBe("false");
  native.provider = "device";
  render(true, "```kotlin\nsample2");
  expect(view.getAttribute("data-reading")).toBe("false");
  native.reading = true;
  render(true);
  expect(view.getAttribute("data-reading")).toBe("true");
  native.reading = false;
  render(false);
  expect(view.textContent).toBe("samplediagramequation");
  expect(native.highlight).toHaveBeenCalledOnce();
  expect(view.getAttribute("data-reading")).toBe("true");
  native.provider = "off";
  render(false);
  expect(view.getAttribute("data-reading")).toBe("false");
  render(true, "```kotlin\nsample\n```");
  expect(view.textContent).toBe("samplediagramequation");
});
