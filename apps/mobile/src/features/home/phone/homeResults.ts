import { homeResultSeenAt, type HomeFinishedEntry } from "@t3tools/client-runtime/home-overview";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../state/atom-registry";
import { threadEnvironment } from "../../../state/threads";
import { run } from "./homeRequests";

/** Results on their way off the page, by `env:thread`. They leave once their machine has it so. */
export const homeResultsLeavingAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:home-results-leaving"),
);

export async function putHomeResultAway(
  entry: HomeFinishedEntry,
): Promise<"busy" | "sent" | "failed"> {
  const { key, environmentId, threadId } = entry;
  if (appAtomRegistry.get(homeResultsLeavingAtom).has(key)) return "busy";
  appAtomRegistry.update(homeResultsLeavingAtom, (all) => new Set(all).add(key));
  const result = await run(threadEnvironment.visit, {
    environmentId,
    input: { threadId, visitedAt: homeResultSeenAt(entry.thread) },
  });
  appAtomRegistry.update(
    homeResultsLeavingAtom,
    (all) => new Set([...all].filter((other) => other !== key)),
  );
  return result._tag === "Success" ? "sent" : "failed";
}

export async function bringHomeResultBack(entry: HomeFinishedEntry): Promise<boolean> {
  const { environmentId, threadId } = entry;
  const result = await run(threadEnvironment.markUnread, { environmentId, input: { threadId } });
  return result._tag === "Success";
}
