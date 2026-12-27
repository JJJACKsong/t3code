import type { TurnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import { part, plural, useGT } from "gt-react-native";

import { SymbolView } from "../ui/AppSymbol";
import { PhonePill, PillWords } from "./PhonePill";
import { usePhoneColors } from "./phoneTheme";

export const CHANGES_PILL_HEIGHT = 40;

/** What some work changed, on one line that opens it: the file's name where it is only one. */
export function ChangesPill(props: {
  readonly changes: TurnChanges;
  readonly raised?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { repositories, rootFiles, totals } = props.changes;
  const [only] =
    totals.count === 1 ? [rootFiles, ...repositories.map(({ files }) => files)].flat() : [];
  const what =
    only?.path.split("/").at(-1) ??
    gt`${plural(
      { count: totals.count },
      {
        one: part`${{ count: totals.count }} file changed`,
        other: part`${{ count: totals.count }} files changed`,
      },
    )}`;
  const { additions, deletions } = totals;
  return (
    <PhonePill
      height={CHANGES_PILL_HEIGHT}
      raised={props.raised === true}
      accessibilityLabel={gt({
        context: "read aloud: a file or how many files, then its lines",
      })`${{ what }}, ${{ additions }} added, ${{ deletions }} removed`}
      accessibilityHint={gt`Shows what the work changed`}
      onPress={props.onPress}
    >
      <PillWords shrinks cut={only ? "middle" : "none"} color={colors.text}>
        {what}
      </PillWords>
      <PillWords color={colors.added}>{`+${additions}`}</PillWords>
      <PillWords color={colors.danger}>{`−${deletions}`}</PillWords>
      <SymbolView name="chevron.right" size={14} type="monochrome" tintColor={colors.textMuted} />
    </PhonePill>
  );
}
