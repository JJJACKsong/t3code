import * as Atom from "effect/reactivity/Atom";

export type PhoneHomeTab = "now" | "chats";
export type PhoneHomePage = PhoneHomeTab | "tasks" | "folders";

/** Tracks the active PhoneHome sub-page so the native bottom bar highlights the right tab. */
export const phoneHomePageAtom = Atom.make<PhoneHomePage>("now").pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:phone-home-page"),
);

export interface PhoneHomeHandlers {
  readonly selectTab: (tab: PhoneHomeTab) => void;
  readonly dismissSheet: () => void;
  readonly newTask: () => void;
}

let activeHandlers: PhoneHomeHandlers | null = null;
let pendingTab: PhoneHomeTab | null = null;

export function registerPhoneHomeHandlers(handlers: PhoneHomeHandlers): () => void {
  activeHandlers = handlers;
  return () => {
    if (activeHandlers === handlers) activeHandlers = null;
  };
}

export function consumePendingPhoneHomeTab(): PhoneHomeTab | null {
  const next = pendingTab;
  pendingTab = null;
  return next;
}

/** Switches the mounted PhoneHome immediately, or queues the tab for its next mount. */
export function requestPhoneHomeTab(tab: PhoneHomeTab): void {
  if (activeHandlers) {
    pendingTab = null;
    activeHandlers.selectTab(tab);
    return;
  }
  pendingTab = tab;
}

export function dismissPhoneHomeSheet(): void {
  activeHandlers?.dismissSheet();
}

export function startPhoneHomeNewTask(): boolean {
  if (!activeHandlers) return false;
  activeHandlers.newTask();
  return true;
}
