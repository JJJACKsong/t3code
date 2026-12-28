import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CircleAlertIcon,
  MessageCircleQuestionIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useStableCallback } from "../hooks/useStableCallback";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentIdentities } from "../state/environments";
import { useThreadTitle } from "../state/threadTitles";
import { buildThreadRouteParams, isThreadRoutePathname } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { isTerminalFocused } from "../lib/terminalFocus";
import { registerCommands } from "../shortcuts/dispatcher";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./chat/composerFocusRedirect";
import {
  moveTab,
  neighborTab,
  numberedTabCount,
  tabSignal,
  threadTabShortcut,
} from "./threadTabs.logic";
import "./threadTabs.css";

const TabKeys = Schema.Array(Schema.String);
const empty: readonly string[] = [];

export function ThreadTabs() {
  const gt = useGT();
  const router = useRouter();
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const active = shownTarget?.kind === "server" ? scopedThreadKey(shownTarget.threadRef) : null;
  const [stored, save] = useLocalStorage("t3:thread-tabs:v1", empty, TabKeys);
  const keys = [...new Set(stored)].filter((key) => parseScopedThreadKey(key) !== null);
  const environments = useEnvironmentIdentities();
  const strip = useRef<HTMLDivElement>(null);
  const dragging = useRef<string | null>(null);
  const remember = useStableCallback((key: string) => {
    if (!keys.includes(key)) save([...keys, key]);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist a newly visited route, including sidebar and history navigation
  useEffect(() => {
    if (active) remember(active);
  }, [active, remember]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scroll the native title bar without scrolling the conversation
  useEffect(() => {
    const node = strip.current;
    if (!node) return;
    const scroll = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.deltaX ||
        !event.deltaY ||
        node.scrollWidth <= node.clientWidth
      )
        return;
      event.preventDefault();
      node.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
    };
    node.addEventListener("wheel", scroll, { passive: false });
    return () => node.removeEventListener("wheel", scroll);
  }, []);
  const open = (ref: ScopedThreadRef) =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  const close = async (key: string, ref: ScopedThreadRef) => {
    if (active === key) {
      const next = parseScopedThreadKey(neighborTab(keys, key) ?? "");
      if (next) await open(next);
      else await router.navigate({ to: "/" });
      if (isThreadRoutePathname(router.state.location.pathname, ref)) return;
    }
    save((current) => current.filter((item) => item !== key));
  };
  const onTabKey = useStableCallback((event: KeyboardEvent) => {
    const action = threadTabShortcut(event);
    const bar = strip.current;
    if (!bar || (action === null && event.key !== "Alt")) return false;
    if (
      modalOpen ||
      isTerminalFocused() ||
      isCommandPaletteOpen() ||
      document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
    )
      return false;
    if (
      event.key === "Alt" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      bar.dataset.numbered = "";
      return false;
    }
    if (action === null) return false;
    const key = action === "close" ? active : keys[action];
    if (!key) return false;
    const ref = parseScopedThreadKey(key);
    if (!ref) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      if (action === "close") void close(key, ref);
      else if (key !== active) void open(ref);
    }
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- capture tab shortcuts before chat widgets, clearing held Alt on focus loss
  useEffect(() => {
    const unregister = registerCommands({}, { capture: true, onKeyDown: onTabKey });
    const clear = () => {
      if (strip.current) delete strip.current.dataset.numbered;
    };
    const release = (event: KeyboardEvent) => {
      if (!event.altKey || event.key === "Alt") clear();
    };
    window.addEventListener("keyup", release, true);
    window.addEventListener("blur", clear);
    return () => {
      unregister();
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", clear);
    };
  }, [onTabKey]);
  return (
    <nav className="thread-tabs" aria-label={gt`Threads`} inert={modalOpen}>
      <div className="thread-tabs-scroll" ref={strip}>
        {keys.map((key, index) => {
          const ref = parseScopedThreadKey(key);
          if (!ref) return null;
          return (
            <ThreadTab
              key={key}
              tabKey={key}
              number={index < numberedTabCount ? index + 1 : undefined}
              threadRef={ref}
              active={key === active}
              environment={
                environments.find((env) => env.environmentId === ref.environmentId)?.label
              }
              open={() => void open(ref)}
              close={() => void close(key, ref)}
              drag={(value) => {
                dragging.current = value;
              }}
              drop={() => {
                const from = dragging.current;
                if (from) save((current) => moveTab(current, from, key));
                dragging.current = null;
              }}
            />
          );
        })}
      </div>
      <button
        type="button"
        className="thread-tabs-new"
        aria-label={gt`New thread`}
        title={gt`New thread`}
        onClick={() => openCommandPalette({ open: "new-thread-in" })}
      >
        <PlusIcon size={16} />
      </button>
    </nav>
  );
}

function ThreadTab({
  tabKey,
  number,
  threadRef,
  active,
  environment,
  open,
  close,
  drag,
  drop,
}: {
  tabKey: string;
  number: number | undefined;
  threadRef: ScopedThreadRef;
  active: boolean;
  environment: string | undefined;
  open: () => void;
  close: () => void;
  drag: (key: string | null) => void;
  drop: () => void;
}) {
  const gt = useGT();
  const node = useRef<HTMLDivElement>(null);
  const thread = useQuietThreadShell(threadRef);
  const title = useThreadTitle(threadRef, threadRef.environmentId) || gt`Untitled thread`;
  const visit = useUiStateStore((state) => state.threadLastVisitedAtById[tabKey]);
  const signal = tabSignal(thread, active, visit);
  const status =
    signal === "attention"
      ? gt({ context: "sidebar section" })`Waiting on you`
      : signal === "finished"
        ? gt`Completed`
        : signal === "running"
          ? gt`Working`
          : signal === "failed"
            ? gt`Failed`
            : signal === "offline"
              ? gt`Offline`
              : "";
  const label = [title, environment, status].filter(Boolean).join(" · ");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the selected tab in view after navigation or resizing
  useEffect(() => {
    const el = node.current;
    if (!active || !el || !el.parentElement) return;
    const reveal = () => el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(reveal);
    observer.observe(el.parentElement);
    reveal();
    return () => observer.disconnect();
  }, [active]);
  return (
    <div
      className="thread-tab"
      ref={node}
      data-active={active}
      data-signal={signal}
      draggable
      onDragStart={(e) => {
        drag(tabKey);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-t3-tab", "tab");
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-t3-tab")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes("application/x-t3-tab")) {
          e.preventDefault();
          drop();
        }
      }}
      onDragEnd={() => drag(null)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        className="thread-tab-select"
        aria-current={active ? "page" : undefined}
        aria-label={label}
        aria-keyshortcuts={number ? "Alt+" + number : undefined}
        title={number ? label + " · Alt+" + number : label}
        onClick={open}
      >
        {signal === "attention" ? (
          <MessageCircleQuestionIcon size={14} />
        ) : signal === "finished" ? (
          <CheckIcon size={14} />
        ) : signal === "failed" ? (
          <CircleAlertIcon size={14} />
        ) : (
          <span className="thread-tab-dot" />
        )}
        <span dir="auto" className="truncate">
          {title}
        </span>
      </button>
      <button
        type="button"
        className="thread-tab-close"
        aria-label={gt`Close` + " · " + title}
        data-number={number}
        aria-keyshortcuts={active ? "Control+w" : undefined}
        title={active ? gt`Close` + " · Ctrl+W" : gt`Close`}
        onClick={close}
      >
        <XIcon size={13} />
      </button>
    </div>
  );
}
