import { RegistryContext } from "@effect/atom-react";
import { useContext, useRef, useSyncExternalStore } from "react";
import type * as Atom from "effect/reactivity/Atom";

export function useAtomValueWhileVisible<A>(
  atom: Atom.Atom<A>,
  visible: boolean,
  snapshotKey?: string,
): A {
  const registry = useContext(RegistryContext);
  const held = useRef<{ readonly value: A; readonly snapshotKey: string | undefined } | null>(null);
  const subscribe = (onChange: () => void) =>
    visible ? registry.subscribe(atom, onChange) : () => undefined;
  return useSyncExternalStore(subscribe, () => {
    if (visible || held.current === null || held.current.snapshotKey !== snapshotKey) {
      held.current = { value: registry.get(atom), snapshotKey };
    }
    return held.current.value;
  });
}
