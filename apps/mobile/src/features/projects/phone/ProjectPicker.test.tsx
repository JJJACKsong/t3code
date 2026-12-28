// oxlint-disable t3code/no-mock-soup-in-tests -- Node cannot load the native parts; which machine opens and which project a row is are decided for real.
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { SheetListRow } from "../../../components/phone/SheetList";

const mocks = vi.hoisted(() => ({
  slot: ({ children }: { children?: ReactNode }) => children,
  openScratch: vi.fn(),
}));
const project = vi.hoisted(
  () => (machine: string, id: string, title: string, workspaceRoot: string, repository?: string) =>
    ({
      environmentId: machine,
      id,
      title,
      workspaceRoot,
      repositoryIdentity: repository ? { canonicalKey: repository } : null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    }) as unknown as EnvironmentProject,
);
const projects = vi.hoisted(() => [
  project("mac", "shop-mac", "Shop", "/Users/someone/shop", "example.com/shop"),
  project("mini", "shop-mini", "Shop", "/Users/other/code/shop", "example.com/shop"),
  project("mini", "copy-mini", "Shop copy", "/Users/other/copy", "example.com/shop"),
  project("mini", "scratch-mini", "scratch", "/Users/other/.scratch"),
  project("away", "blog", "Blog", "/Users/else/blog"),
]);

vi.mock("react-native", () => ({ View: mocks.slot }));
vi.mock("react-native-gesture-handler", () => ({ ScrollView: mocks.slot }));
vi.mock("@react-navigation/native", () => ({ useFocusEffect: () => {} }));
vi.mock("../../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../../components/phone/OfflineBar", () => ({
  OfflinePage: () => <p>not connected</p>,
}));
vi.mock("../../../components/phone/PhoneIconButton", () => ({ PhoneIconButton: () => null }));
vi.mock("../../../components/phone/PhoneText", () => ({ PhoneText: mocks.slot }));
vi.mock("../../../components/phone/phoneTheme", () => ({ usePhoneColors: () => ({}) }));
vi.mock("../../../components/phone/SheetList", () => ({
  SheetList: (props: { rows: ReadonlyArray<SheetListRow> }) =>
    props.rows.map((row) => (
      <button
        key={row.key}
        disabled={row.disabled}
        aria-pressed={row.selected}
        onClick={row.onPress}
      >
        {`${row.title} | ${row.detail}`}
      </button>
    )),
}));
vi.mock("../../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../home/phone/EnvironmentPager", () => ({ EnvironmentPager: mocks.slot }));
vi.mock("../../home/phone/EnvironmentStrip", () => ({
  EnvironmentStrip: (props: {
    environments: ReadonlyArray<{ environmentId: string }>;
    selectedEnvironmentId: string;
    attentionEnvironmentIds: ReadonlySet<string>;
    onSelect: (id: string) => void;
  }) =>
    props.environments.map(({ environmentId: id }) => (
      <a key={id} id={id} onClick={() => props.onSelect(id)}>
        {(id === props.selectedEnvironmentId ? "shown" : "") +
          (props.attentionEnvironmentIds.has(id) ? "dot" : "")}
      </a>
    )),
}));
vi.mock("../../home/home-list-filter-menu", () => ({
  homeListFilterEnvironments: (environments: unknown) => environments,
}));
vi.mock("../../../state/entities", () => ({
  useProjects: () => projects,
  useThreadShells: () => [],
  useServerConfigs: () => new Map([["mini", { scratchWorkspaceRoot: "/Users/other/.scratch" }]]),
}));
vi.mock("../../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return { threadListEnvironmentsAtom: Atom.make({ machineByEnvironmentId: new Map() }) };
});
vi.mock("../../../state/preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(
      AsyncResult.success({ lastThreadProject: { environmentId: "mini", projectId: "gone" } }),
    ),
  };
});
vi.mock("../../../state/project-grouping", async () => {
  const { Atom } = await import("effect/reactivity");
  return { projectGroupingModeAtom: Atom.make("repository") };
});
vi.mock("../../../state/projects", () => ({ projectEnvironment: {} }));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.openScratch }));
vi.mock("../../../state/workspace", () => ({
  useWorkspaceEnvironments: () =>
    ["mac", "mini", "away"].map((id) => ({
      environmentId: id,
      label: id.toUpperCase(),
      connectionState: id === "away" ? "offline" : "connected",
    })),
}));

import { ProjectPicker } from "./ProjectPicker";

function mount(props: { startOn?: ReadonlyArray<string | null>; query?: string } = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onChoose = vi.fn();
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() =>
    root.render(
      <ProjectPicker
        active
        selected={{ environmentId: EnvironmentId.make("mac"), id: ProjectId.make("shop-mac") }}
        startOn={props.startOn ?? []}
        query={props.query}
        paddingBottom={0}
        onChoose={onChoose}
      />,
    ),
  );
  const rows = () => [...page.querySelectorAll("button")];
  return {
    page,
    onChoose,
    rows: () => rows().map((row) => row.textContent),
    row: (start: string) => rows().find((row) => row.textContent?.startsWith(start))!,
    machines: () => [...page.querySelectorAll("a")].map((it) => `${it.id} ${it.textContent}`),
    view: (id: string) => act(() => page.querySelector<HTMLElement>(`#${id}`)!.click()),
    press: (row: HTMLElement) => act(() => row.click()),
  };
}

it("opens on the machine the page behind it shows, else on the last used one", () => {
  expect(mount({ startOn: ["mac"] }).machines()).toEqual(["mac showndot", "mini ", "away "]);
  expect(mount({ startOn: [null] }).machines()).toEqual(["mac dot", "mini shown", "away "]);
});

it("chooses nothing by going to another machine, and then the project of that one", () => {
  const { machines, onChoose, press, row, rows, view } = mount({ startOn: ["mac"] });
  expect(rows()).toEqual(["Shop | ~/shop"]);
  view("mini");
  expect(rows()).toEqual([
    "No project | Start a task without a project",
    expect.stringMatching(/^Shop \| 2 workspaces$/),
  ]);
  expect(machines()).toEqual(["mac dot", "mini shown", "away "]);
  expect(onChoose).not.toHaveBeenCalled();

  press(row("Shop"));
  expect(rows()).toEqual(["Shop | ~/code/shop", "Shop copy | ~/copy"]);
  expect(onChoose).not.toHaveBeenCalled();
  press(row("Shop copy"));
  expect(onChoose).toHaveBeenCalledExactlyOnceWith(projects[2]);
});

it("says that a machine is away in place of its projects", () => {
  const { page, rows, view } = mount({ startOn: ["mac"] });
  view("away");
  expect(rows()).toEqual([]);
  expect(page.textContent).toContain("not connected");
});

it("looks for what is typed on every machine and names it on each row", () => {
  const shops = mount({ startOn: ["mac"], query: "shop" });
  expect(shops.rows()).toEqual(["Shop | MAC · ~/shop", "Shop | MINI · 2 workspaces"]);
  shops.press(shops.row("Shop | MAC"));
  expect(shops.onChoose).toHaveBeenCalledExactlyOnceWith(projects[0]);

  const away = mount({ query: "blog" }).row("Blog");
  expect(away.textContent).toBe("Blog | AWAY, not connected");
  expect(away.disabled).toBe(true);
});
