// oxlint-disable effecttsgo/node-builtin-import -- drives adb and writes pictures to disk.
/**
 * Photographs the Android phone pages on a running emulator, with made-up data from `fixture.ts`:
 *
 *   node scripts/mobile-phone-pages/capture.ts --apk <debug apk> --out <folder>
 *
 * A page that cannot be reached is photographed as it is and listed in `index.md`, so one renamed
 * button does not cost the run. The element tree of every light page is kept beside its picture.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { APP_ID, SCHEME } from "../mobile-behavior/device.ts";
import type { EvalEnvironment } from "../mobile-behavior/environment.ts";
import { startMetro } from "../mobile-behavior/session.ts";
import { fixtures } from "./fixture.ts";
import { emptyPages, offlinePages, phonePages, TAB_LABELS, type Page, type Step } from "./pages.ts";

/** The machine that runs the emulator, as the emulator sees it. */
const HOST_FROM_EMULATOR = "10.0.2.2";
const PHONE = { size: "1080x2340", density: 420 };
const UNFOLDED = { size: "2208x1840", density: 420 };

class CaptureError extends Schema.TaggedError<CaptureError>()("CaptureError", {
  message: Schema.String,
}) {}

const adb = (args: ReadonlyArray<string>) =>
  Effect.callback<Buffer, CaptureError>((resume) => {
    NodeChildProcess.execFile(
      "adb",
      [...args],
      { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
      (error, stdout) =>
        resume(
          error
            ? Effect.fail(new CaptureError({ message: `adb ${args[0]} ${args[1]} failed` }))
            : Effect.succeed(stdout),
        ),
    );
  });
const shell = (command: string) => adb(["shell", command]);

interface Element {
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

const unescape = (text: string) =>
  text
    .replaceAll("&#10;", "\n")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

function elementsOf(tree: string): ReadonlyArray<Element> {
  return [...tree.matchAll(/<node [^>]*>/g)].flatMap(([node]) => {
    const value = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? "";
    const label = unescape(value("content-desc") || value("text"));
    const bounds = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(value("bounds"));
    if (label === "" || bounds === null) return [];
    const [left = 0, top = 0, right = 0, bottom = 0] = bounds.slice(1).map(Number);
    return [{ label, x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }];
  });
}

const tree = adb([
  "exec-out",
  "rm -f /sdcard/tree.xml; uiautomator dump /sdcard/tree.xml > /dev/null 2>&1; cat /sdcard/tree.xml",
]).pipe(
  Effect.map((output) => output.toString("utf8")),
  Effect.orElseSucceed(() => ""),
);

const find = (elements: ReadonlyArray<Element>, step: Extract<Step, { readonly tap: string }>) =>
  elements.filter((element) =>
    step.starts ? element.label.startsWith(step.tap) : element.label === step.tap,
  )[step.nth ?? 0];

const tap = Effect.fn("capture.tap")(function* (step: Extract<Step, { readonly tap: string }>) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const found = find(elementsOf(yield* tree), step);
    if (found) {
      yield* shell(`input tap ${found.x} ${found.y}`);
      return;
    }
    yield* Effect.sleep("700 millis");
  }
  return yield* new CaptureError({ message: `找不到「${step.tap}」` });
});

const openLink = (link: string) =>
  shell(`am start -W -a android.intent.action.VIEW -d '${SCHEME}://${link}' ${APP_ID}`);

const isHome = (elements: ReadonlyArray<Element>) =>
  TAB_LABELS.every((label) => elements.some((element) => element.label === label));

/** Back to the page with the bottom bar. Back on that page would leave the app. */
const goHome = Effect.gen(function* () {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (isHome(elementsOf(yield* tree))) return;
    yield* shell("input keyevent KEYCODE_BACK");
    yield* Effect.sleep("500 millis");
  }
  return yield* new CaptureError({ message: "回不到首页" });
});

const run = Effect.fn("capture.run")(function* (step: Step, device: { readonly size: string }) {
  if ("link" in step) yield* openLink(step.link);
  else if ("tap" in step) yield* tap(step);
  else if ("back" in step) yield* shell("input keyevent KEYCODE_BACK");
  else {
    const [width = 0, height = 0] = device.size.split("x").map(Number);
    const [from, to] = step.scroll === "down" ? [0.7, 0.3] : [0.3, 0.7];
    const x = Math.round(width / 2);
    yield* shell(
      `input swipe ${x} ${Math.round(height * from)} ${x} ${Math.round(height * to)} 400`,
    );
  }
  yield* Effect.sleep("900 millis");
});

const screen = adb(["exec-out", "screencap", "-p"]);

/** The picture once two in a row are the same; a page that keeps moving gives its last one. */
const settledScreen = Effect.gen(function* () {
  yield* Effect.sleep("1500 millis");
  let last = yield* screen;
  for (let attempt = 0; attempt < 8; attempt++) {
    yield* Effect.sleep("800 millis");
    const next = yield* screen;
    if (next.equals(last)) return next;
    last = next;
  }
  return last;
});

const program = Effect.gen(function* () {
  const { values } = NodeUtil.parseArgs({
    options: {
      apk: { type: "string" },
      out: { type: "string" },
      /** Where the servers keep their data and logs; never uploaded. */
      state: { type: "string" },
      only: { type: "string" },
    },
  });
  const apk = values.apk;
  const out = NodePath.resolve(values.out ?? "artifacts/phone-pages");
  const only = values.only ? new Set(values.only.split(",")) : undefined;
  if (!apk) return yield* new CaptureError({ message: "Pass --apk <debug apk>." });
  const scratch = NodePath.resolve(values.state ?? "artifacts/phone-pages-state");
  NodeFS.mkdirSync(scratch, { recursive: true });
  const index: string[] = ["| 图 | 页面 | 说明 |", "| --- | --- | --- |"];

  const photograph = Effect.fn("capture.photograph")(function* (
    folder: string,
    pages: ReadonlyArray<Page>,
    device: { readonly size: string } = PHONE,
  ) {
    NodeFS.mkdirSync(NodePath.join(out, folder), { recursive: true });
    for (const [order, page] of pages.entries()) {
      if (only && !only.has(page.file)) continue;
      const name = `${String(order + 1).padStart(2, "0")}-${page.file}`;
      const problem = yield* goHome.pipe(
        Effect.andThen(Effect.forEach(page.steps, (step) => run(step, device), { discard: true })),
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => "" }),
      );
      const picture = yield* settledScreen;
      NodeFS.writeFileSync(NodePath.join(out, folder, `${name}.png`), picture);
      if (folder === "light" || problem !== "") {
        NodeFS.writeFileSync(NodePath.join(out, folder, `${name}.xml`), yield* tree);
      }
      index.push(`| ${folder}/${name}.png | ${page.title} | ${problem} |`);
      NodeFS.writeFileSync(NodePath.join(out, "index.md"), `${index.join("\n")}\n`);
      yield* Console.log(`${folder}/${name}${problem === "" ? "" : `: ${problem}`}`);
      for (let level = 0; level < (page.closes ?? 0); level++) {
        yield* shell("input keyevent KEYCODE_BACK");
        yield* Effect.sleep("500 millis");
      }
    }
  });

  const setDevice = Effect.fn("capture.setDevice")(function* (device: typeof PHONE) {
    yield* shell(`wm size ${device.size}`);
    yield* shell(`wm density ${device.density}`);
    yield* Effect.sleep("4 seconds");
  });
  const night = (on: boolean) => shell(`cmd uimode night ${on ? "yes" : "no"}`);

  yield* Console.log("Starting the made-up machines...");
  const mainScope = yield* Scope.fork(yield* Effect.scope);
  const main = yield* fixtures
    .startMain(scratch, HOST_FROM_EMULATOR)
    .pipe(Effect.provideService(Scope.Scope, mainScope));
  const secondScope = yield* Scope.fork(yield* Effect.scope);
  const second = yield* fixtures
    .startSecond(scratch, HOST_FROM_EMULATOR)
    .pipe(Effect.provideService(Scope.Scope, secondScope));
  const empty = yield* fixtures.startEmpty(scratch, HOST_FROM_EMULATOR);

  const metro = yield* startMetro({ host: "127.0.0.1", out: scratch });
  const metroPort = new URL(metro).port;
  yield* Console.log("Bundling the app...");
  yield* Effect.callback<void, CaptureError>((resume) => {
    NodeChildProcess.execFile(
      "curl",
      [
        "--fail",
        "--silent",
        "--output",
        "/dev/null",
        `${metro}/apps/mobile/index.bundle?platform=android&dev=true&minify=false`,
      ],
      (error) =>
        resume(
          error ? Effect.fail(new CaptureError({ message: "Metro did not bundle." })) : Effect.void,
        ),
    );
  });

  yield* adb(["install", "-r", apk]);
  for (const setting of [
    "global window_animation_scale 0",
    "global transition_animation_scale 0",
    "global animator_duration_scale 0",
    "global sysui_demo_allowed 1",
    "system time_12_24 24",
  ]) {
    yield* shell(`settings put ${setting}`);
  }
  for (const demo of [
    "enter",
    "clock -e hhmm 0941",
    "battery -e level 100 -e plugged false",
    "notifications -e visible false",
  ]) {
    yield* shell(`am broadcast -a com.android.systemui.demo -e command ${demo}`);
  }
  yield* adb(["reverse", `tcp:${metroPort}`, `tcp:${metroPort}`]);
  yield* setDevice(PHONE);

  const DEV_MENU = Buffer.from(
    `<?xml version="1.0" encoding="utf-8" standalone="yes" ?>
<map>
  <boolean name="motionGestureEnabled" value="false" />
  <boolean name="touchGestureEnabled" value="false" />
  <boolean name="keyCommandsEnabled" value="false" />
</map>`,
  ).toString("base64");
  const freshApp = Effect.gen(function* () {
    yield* shell(`pm clear ${APP_ID}`);
    yield* shell(`pm grant ${APP_ID} android.permission.POST_NOTIFICATIONS`);
    yield* shell(
      `run-as ${APP_ID} sh -c 'mkdir -p shared_prefs && printf %s ${DEV_MENU} | base64 -d > shared_prefs/expo.modules.devmenu.sharedpreferences.xml'`,
    );
    yield* openLink(
      `expo-development-client/?url=${encodeURIComponent(metro)}&disableOnboarding=1&__expo_disable_fab=1&__expo_disable_auto_launch=1`,
    );
    for (let attempt = 0; attempt < 90; attempt++) {
      if (/[一-鿿]/.test(yield* tree)) return;
      yield* Effect.sleep("2 seconds");
    }
    return yield* new CaptureError({ message: "The app never drew its first page." });
  });
  const pair = Effect.fn("capture.pair")(function* (env: EvalEnvironment) {
    const link = `connections/new?pairingUrl=${encodeURIComponent(yield* env.pairingUrl())}&autoConnect=1`;
    yield* openLink(link);
    yield* Effect.sleep("8 seconds");
  });

  yield* night(false);
  yield* freshApp;
  yield* Effect.sleep("3 seconds");
  NodeFS.mkdirSync(NodePath.join(out, "first"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(out, "first/01-welcome.png"), yield* settledScreen);
  NodeFS.writeFileSync(NodePath.join(out, "first/01-welcome.xml"), yield* tree);
  index.push("| first/01-welcome.png | 第一次打开，还没连机器 | |");

  yield* pair(main.env);
  yield* pair(second.env);
  const pages = phonePages(main);
  yield* photograph("light", pages);
  yield* night(true);
  yield* photograph("dark", pages);
  yield* night(false);
  yield* shell("settings put system font_scale 1.3");
  yield* photograph("large-text", pages);
  yield* shell("settings put system font_scale 1.0");
  yield* setDevice(UNFOLDED);
  yield* photograph(
    "unfolded",
    pages.filter((page) => page.unfolded),
    UNFOLDED,
  );
  yield* setDevice(PHONE);

  yield* Scope.close(secondScope, Exit.void);
  yield* Effect.sleep("15 seconds");
  yield* photograph(
    "offline-one",
    offlinePages(main, { environmentId: second.env.environmentId, thread: second.thread }),
  );
  yield* Scope.close(mainScope, Exit.void);
  yield* Effect.sleep("15 seconds");
  yield* photograph(
    "offline-all",
    offlinePages(main, { environmentId: second.env.environmentId, thread: second.thread }),
  );

  yield* freshApp;
  yield* pair(empty);
  yield* photograph("empty", emptyPages);
}).pipe(Effect.scoped);

NodeRuntime.runMain(program.pipe(Effect.provide([NodeServices.layer, NodeCrypto.layer])));
