// oxlint-disable t3code/no-mock-soup-in-tests -- React Native component primitives require doubles in jsdom tests.
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const captures = vi.hoisted(() => ({
  phoneRowProps: null as null | Record<string, unknown>,
}));

vi.mock("react-native", () => ({
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly style?: object;
    className?: string;
    accessibilityLabel?: string;
    hitSlop?: unknown;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      className={props.className}
      aria-label={props.accessibilityLabel}
      data-hit={JSON.stringify(props.hitSlop)}
      onClick={props.onPress}
      data-style={JSON.stringify(props.style ?? {})}
    >
      {props.children}
    </button>
  ),
  View: (props: {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly style?: object;
  }) => (
    <div className={props.className} data-style={JSON.stringify(props.style ?? {})}>
      {props.children}
    </div>
  ),
}));
vi.mock("../../../components/phone/PhoneIconButton", () => ({ PhoneIconButton: () => null }));
vi.mock("../../../components/phone/PhoneRow", () => ({
  PhoneRow: (props: Record<string, unknown>) => {
    captures.phoneRowProps = props;
    return <div>{String(props.title)}</div>;
  },
}));
vi.mock("../../../components/phone/PhoneText", () => ({
  PhoneText: (props: { readonly children?: ReactNode; readonly ellipsizeMode?: string }) => (
    <span data-ellipsize={props.ellipsizeMode ?? ""}>{props.children}</span>
  ),
}));
vi.mock("../../../components/phone/phoneTheme", () => ({
  ROW_GAP: 3,
  rowCorners: () => ({}),
  tapHaptic: () => {},
  usePhoneColors: () => ({
    text: "#000",
    textMuted: "#666",
    accent: "#eef",
    onAccent: "#000",
    card: "#fff",
    raised: "#eee",
    warning: "#f90",
    danger: "#c00",
  }),
}));
vi.mock("../../../components/phone/PressMorph", () => ({
  PressMorph: (props: { readonly children?: ReactNode; hitSlop?: unknown }) => (
    <div data-hit={JSON.stringify(props.hitSlop)}>{props.children}</div>
  ),
}));
vi.mock("../../../components/phone/RoomMark", () => ({ RoomMark: () => null }));
vi.mock("../../../components/phone/StandingShape", () => ({ StandingShape: () => null }));
vi.mock("../../../components/phone/WorkspaceIcon", () => ({
  LetterShape: () => null,
  WorkspaceIcon: () => null,
}));
vi.mock("../../../components/PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../../components/RelativeTime", () => ({ RelativeTime: () => null }));
vi.mock("../../../components/ComposerModelControl", () => ({
  useModelControlText: () => ({
    name: "Codex",
    model: "GPT-6.3 Astra",
    traits: "High",
    accessibilityLabel: "Codex GPT-6.3 Astra High",
    renderIcon: () => null,
  }),
}));
vi.mock("../../../components/ui/AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: () => null,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: (props: {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly numberOfLines?: number;
  }) => (
    <span className={props.className} data-lines={props.numberOfLines ?? ""}>
      {props.children}
    </span>
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: { readonly label: string }) => <button type="button">{props.label}</button>,
}));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../layout/useAndroidPhone", () => ({ useAndroidPhone: () => true }));
vi.mock("../../issues/phone/useIssueSentence", () => ({ useIssueSentence: () => "Open" }));
vi.mock("../../usage/thread-token-analytics", () => ({
  buildContextWindowPillModel: () => ({ tone: "normal" }),
  contextUsageLabel: () => null,
}));
vi.mock("../NativeChildWorkSheet", () => ({ NativeChildWorkSheet: () => null }));
vi.mock("../use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));

import { PhoneTreeRow } from "../../../components/phone/PhoneTreeRow";
import { ArchiveRow } from "../../archive/phone/ArchiveRows";
import { PhoneIssueRow } from "../../issues/phone/PhoneIssueRow";
import { SettingsSelectRow } from "../../settings/components/SettingsSelectRow";
import { ProviderSubagentBar } from "../ProviderSubagentBar";
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("../../../state/assets", () => ({ useAssetUrl: () => null }));
vi.mock("../../../lib/assetImageSource", () => ({ assetImageSource: () => null }));
import { QueueMessageRow } from "../QueueMessageRow";
import { ComposerChipRow } from "./ComposerChips";

let host: HTMLElement;
let unmount = () => {};

const mount = (node: ReactNode) => {
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(node));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  captures.phoneRowProps = null;
  host = document.createElement("div");
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
});

it("allows two lines on ArchiveRow and PhoneIssueRow", () => {
  mount(
    <ArchiveRow
      title="Archived chat"
      detail="Summary"
      room={undefined}
      archivedAt="2026-06-20T00:00:00.000Z"
      first
      last
    />,
  );
  const readPhoneRowProps = () => captures.phoneRowProps;
  expect(readPhoneRowProps()?.titleLines).toBe(2);
  expect(readPhoneRowProps()?.detailLines).toBe(2);
  unmount();

  captures.phoneRowProps = null;
  mount(
    <PhoneIssueRow
      item={
        {
          id: "issue-1",
          displayKey: "ENG-1",
          title: "Long issue title",
          updatedAt: "2026-06-20T00:00:00.000Z",
          author: { login: "alice" },
        } as unknown as EnvironmentIssueEntry
      }
      place="repo"
      workspaceKey={null}
      first
      last
      onSelect={() => {}}
    />,
  );
  expect(readPhoneRowProps()?.titleLines).toBe(2);
  expect(readPhoneRowProps()?.detailLines).toBe(2);
});

it("caps deep PhoneTreeRow indentation and truncates filenames from the middle", () => {
  mount(
    <PhoneTreeRow
      path="a/b/c/d/e/f/g/h/veryLongFileName.tsx"
      expanded={null}
      depth={10}
      first
      last
      accessibilityLabel="veryLongFileName.tsx"
      onPress={() => {}}
    >
      veryLongFileName.tsx
    </PhoneTreeRow>,
  );
  const pressableStyle = JSON.parse(
    host.querySelector("button")?.getAttribute("data-style") ?? "{}",
  ) as { paddingLeft?: number };
  expect(pressableStyle.paddingLeft).toBe(14 + 4 * 14);
  expect(host.querySelector("span")?.getAttribute("data-ellipsize")).toBe("middle");
});

it("wraps ComposerChipRow while preserving a readable minimum width for the model chip", () => {
  mount(
    <ComposerChipRow
      model={{ onPress: () => {} } as never}
      context={null}
      note="Only words"
      followUp={{ choices: ["queue"], chosen: "queue", onChoose: () => {} }}
    >
      <span>Follow up</span>
    </ComposerChipRow>,
  );
  const [row, modelWrapper] = [...host.querySelectorAll("div")];
  const rowStyle = JSON.parse(row?.getAttribute("data-style") ?? "{}") as {
    flexWrap?: string;
    rowGap?: number;
  };
  const modelStyle = JSON.parse(modelWrapper?.getAttribute("data-style") ?? "{}") as {
    minWidth?: number;
    flexShrink?: number;
  };
  expect(rowStyle.flexWrap).toBe("wrap");
  const hit = JSON.parse(row!.querySelector("[data-hit]")!.getAttribute("data-hit")!) as {
    top: number;
    bottom: number;
  };
  expect(rowStyle.rowGap).toBeGreaterThanOrEqual(hit.top + hit.bottom);
  expect(row!.nextElementSibling?.textContent).toBe("Only words");
  expect(host.lastElementChild?.textContent).toContain("only when it's done");
  expect(modelStyle.minWidth).toBeGreaterThanOrEqual(112);
  expect(modelStyle.flexShrink).toBe(1);
});

it("keeps queue edit, preview and send targets independent on a phone", () => {
  const preview = vi.fn();
  const edit = vi.fn();
  const send = vi.fn();
  mount(
    <QueueMessageRow
      phone
      number={1}
      title="Message"
      canEdit
      editing={false}
      editBlockedReason={null}
      sendNow="Send"
      canSend
      onEdit={edit}
      onSend={send}
      environmentId={"env" as never}
      attachments={
        ["a", "b", "c"].map((name) => ({ id: name, name, mimeType: "image/png" })) as never
      }
      onPressPreview={preview}
      sender={null}
      guest={undefined}
      actions={[]}
      onPressAction={() => {}}
    />,
  );
  const [editor, ...rest] = [...host.querySelectorAll("button")];
  const action = rest.pop()!;
  expect(editor!.className).toContain("min-h-[48px]");
  expect(action.className).toContain("min-h-[48px]");
  expect(rest).toHaveLength(3);
  for (const image of rest) {
    expect(image.className).toContain("size-[48px]");
    expect(image.dataset.hit).toBeUndefined();
    expect(editor!.contains(image)).toBe(false);
  }
  rest[1]!.click();
  expect(preview).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "b",
      gallery: expect.arrayContaining([expect.objectContaining({ name: "c" })]),
    }),
  );
  action.click();
  expect(send).toHaveBeenCalledOnce();
  expect(edit).not.toHaveBeenCalled();
});

it("stacks ProviderSubagentBar actions below the summary on Android phone and shrinks SettingsSelectRow labels", () => {
  mount(
    <ProviderSubagentBar
      provider={{ driver: "codex" }}
      modelLabel="GPT-6.3 Astra"
      effortLabel="High"
      status={null}
      onOpenParent={() => {}}
      inspect={{ environmentId: "env" as never, threadId: "thread" as never }}
    />,
  );
  const buttons = [...host.querySelectorAll("button")].map((button) => button.textContent);
  expect(buttons).toEqual(["Work", "Open parent"]);
  const stacked = [...host.querySelectorAll("div")].find((div) =>
    div.className.includes("flex-1 gap-2"),
  );
  expect(stacked).toBeDefined();
  unmount();

  mount(
    <SettingsSelectRow
      label="Default reasoning effort"
      value="High"
      actions={[{ id: "high", title: "High" }]}
      onSelect={() => {}}
    />,
  );
  const label = [...host.querySelectorAll("span")].find(
    (span) => span.textContent === "Default reasoning effort",
  );
  expect(label?.className).toContain("shrink");
});
