import { useMemo } from "react";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ProgressWave } from "../../../components/phone/PhoneRow";
import { environmentThreadShells } from "../../../state/threads";
import { useAtomValueWhileVisible } from "../home-route-visibility";

export function ThreadProgress({
  thread,
  visible,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly visible: boolean;
}) {
  const { environmentId, id } = thread;
  const count = useMemo(
    () =>
      environmentThreadShells
        .threadShellAtom({ environmentId, threadId: id })
        .pipe(Atom.map((shell) => shell?.source.itemCount)),
    [environmentId, id],
  );
  const progress = useAtomValueWhileVisible(count, visible);
  return <ProgressWave progressKey={String(progress ?? thread.source.itemCount)} />;
}
