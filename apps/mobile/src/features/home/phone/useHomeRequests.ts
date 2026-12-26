import { useAtomValue } from "@effect/atom-react";
import type {
  HomeActiveRequest,
  HomeOverview,
  HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useEffect, useSyncExternalStore } from "react";

import { useAtomValueWhileVisible } from "../home-route-visibility";
import { watchHomeReplies } from "./homeReplySettlement";
import {
  answerHomeQuestions,
  approveHomePlan,
  decideHomeRequest,
  dismissHomeQuestions,
  homeNodsAtom,
  homeRequestsOf,
  homeSendingAtom,
  homeSends,
  putHomePlanAway,
  replyToHomePlan,
} from "./homeRequests";

/** Requests answerable on the page. Each keeps its thread loaded, so the rest only open theirs. */
const ANSWERABLE = 3;

export interface LoadedHomeRequest {
  readonly loaded: boolean;
  /** What the card asks now. */
  readonly request: HomeActiveRequest | null;
}

/** The requests behind the first waiting entries, and the ways to answer them. */
export function useHomeRequests(
  overview: HomeOverview,
  options: {
    /** While Home is covered the cards keep what they showed, without following their threads. */
    readonly visible: boolean;
    /** While false nothing new loads, and answers on their way still count. */
    readonly shown: boolean;
    readonly settleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  },
) {
  const sending = useAtomValue(homeSendingAtom);
  const nods = useAtomValue(homeNodsAtom);
  const states = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const open = options.shown
    ? overview.waiting
        .filter((entry) => entry.thread !== null)
        .filter((entry, index) => index < ANSWERABLE || sending.has(entry.key))
    : [];
  const threads = useAtomValueWhileVisible(homeRequestsOf(open), options.visible);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stored replies follow their machines for as long as Home exists, covered or not
  useEffect(() => watchHomeReplies(), []);
  return {
    nods,
    states,
    requests: new Map(
      [...threads].map(([key, { loaded, requests }]): [string, LoadedHomeRequest] => [
        key,
        { loaded, request: sending.get(key) ?? requests[0] ?? null },
      ]),
    ),
    decide: decideHomeRequest,
    answer: answerHomeQuestions,
    dismiss: dismissHomeQuestions,
    approvePlan: approveHomePlan,
    replyToPlan: replyToHomePlan,
    putPlanAway: (entry: HomeWaitingEntry, request: Extract<HomeActiveRequest, { kind: "plan" }>) =>
      putHomePlanAway(entry, request, options.settleThread),
  };
}

export type HomeRequests = ReturnType<typeof useHomeRequests>;
