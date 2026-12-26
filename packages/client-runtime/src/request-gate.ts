export type RequestGateState = "sending" | "sent" | "failed";
export type RequestAvailability = "live" | "offline" | "resolved";

/** Sends each keyed request at most once at a time, and never again once it went through. */
export function createRequestGate() {
  let states: ReadonlyMap<string, RequestGateState> = new Map();
  const listeners = new Set<() => void>();
  const pending = new Map<string, symbol>();
  const publish = (next: ReadonlyMap<string, RequestGateState>) => {
    states = next;
    for (const listener of listeners) listener();
  };
  /** Forgets every request no longer listed, so a reply that lands later changes nothing. */
  function retain(keys: ReadonlySet<string>) {
    const next = new Map(states);
    for (const key of states.keys())
      if (!keys.has(key)) {
        next.delete(key);
        pending.delete(key);
      }
    if (next.size !== states.size) publish(next);
  }
  async function submit(
    key: string,
    available: () => RequestAvailability,
    send: () => Promise<{ readonly _tag: "Success" | "Failure" }>,
  ) {
    if (pending.has(key)) return "busy";
    if (states.get(key) === "sent") return "sent";
    const status = available();
    if (status !== "live") return status;
    const token = Symbol();
    pending.set(key, token);
    const finish = <State extends RequestGateState>(state: State) => {
      if (pending.get(key) === token) {
        pending.delete(key);
        publish(new Map(states).set(key, state));
      }
      return state;
    };

    publish(new Map(states).set(key, "sending"));
    try {
      const result = await send();
      if (result._tag === "Success") return finish("sent");
      finish("failed");
      return available() === "resolved" ? "resolved" : "failed";
    } catch {
      return finish("failed");
    }
  }
  return {
    submit,
    retain,
    snapshot: () => states,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
