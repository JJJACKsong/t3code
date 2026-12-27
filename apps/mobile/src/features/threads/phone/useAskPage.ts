import { useAtomValue } from "@effect/atom-react";
import {
  homeRequestsWith,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import {
  EMPTY_REQUEST_PAGE,
  showOnRequestPage,
  stepRequestPage,
} from "@t3tools/client-runtime/request-page";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { homeSendingAtom, homeSendStatesAtom } from "../../home/phone/homeRequests";
import { threadAsksAtom } from "./askEntry";

type Asks = Atom.Type<ReturnType<typeof threadAsksAtom>>;
const NO_ASKS = Atom.make<Asks>(new Map());
const NONE: ReadonlyArray<HomeActiveRequest> = [];

/** What a conversation asks: the requests with a card at its end, and one that is kept off it. */
export function useAskPage(entry: HomeWaitingEntry | null, cardsInView: boolean) {
  const threadKey = entry?.key ?? "";
  const open = useAtomValue(entry ? threadAsksAtom(entry) : NO_ASKS).get(threadKey)?.requests;
  const sending = useAtomValue(homeSendingAtom).get(threadKey);
  const states = useAtomValue(homeSendStatesAtom);
  // One on its way stays until its machine shows that it took the answer.
  const requests =
    sending && sending.kind !== "plan" ? homeRequestsWith(open ?? NONE, sending) : (open ?? NONE);
  const [kept, setKept] = useState({ threadKey, page: EMPTY_REQUEST_PAGE });
  const before = kept.threadKey === threadKey ? kept.page : EMPTY_REQUEST_PAGE;
  const page = stepRequestPage(
    before,
    requests.map(({ key }) => key),
    {
      inView: () => cardsInView,
      answered: (key) => states.get(key) === "sending" || states.get(key) === "sent",
    },
  );
  if (kept.threadKey !== threadKey || page !== before) setKept({ threadKey, page });
  return {
    shown: requests.filter(({ key }) => page.shown.includes(key)),
    held: requests.find(({ key }) => !page.shown.includes(key)) ?? null,
    show: (key: string) =>
      setKept((now) =>
        now.threadKey === threadKey ? { ...now, page: showOnRequestPage(now.page, key) } : now,
      ),
  };
}

const SETTLE_MS = 300;

/**
 * Whether cards take presses. A tap that follows another too closely was meant for what stood there
 * before, so they take none right after one came, went or changed places.
 */
export function useCardsAtRest(arrangement: string): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the clock, from when the cards are drawn
  useEffect(() => {
    const timer = setTimeout(() => setSettled(arrangement), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [arrangement]);
  return settled === arrangement;
}
