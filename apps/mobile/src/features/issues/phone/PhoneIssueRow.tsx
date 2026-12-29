import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { View } from "react-native";

import { PhoneRow } from "../../../components/phone/PhoneRow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { ROW_GAP, usePhoneColors } from "../../../components/phone/phoneTheme";
import { LetterShape, WorkspaceIcon } from "../../../components/phone/WorkspaceIcon";
import { RelativeTime } from "../../../components/RelativeTime";
import { useIssueSentence } from "./useIssueSentence";

/** One issue: where it belongs, its title, and a sentence on who has it. */
export const PhoneIssueRow = memo(function PhoneIssueRow(props: {
  readonly item: EnvironmentIssueEntry;
  /** The workspace, as the other pages call it; its key is null for one that is not here. */
  readonly place: string;
  readonly workspaceKey: string | null;
  readonly first: boolean;
  readonly last: boolean;
  readonly onSelect: (item: EnvironmentIssueEntry) => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { item, place, workspaceKey } = props;
  const detail = useIssueSentence(item);
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: props.last ? 0 : ROW_GAP }}>
      <PhoneRow
        still
        leading={
          workspaceKey === null ? (
            <LetterShape shapeKey={place} title={place} size={38} />
          ) : (
            <WorkspaceIcon workspaceKey={workspaceKey} title={place} size={38} />
          )
        }
        overline={place}
        overlineEnd={item.displayKey}
        title={item.title}
        titleLines={2}
        detail={detail}
        detailLines={2}
        first={props.first}
        last={props.last}
        accessibilityLabel={[
          `${place} ${item.displayKey}`,
          item.title,
          detail,
          gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
        ].join(", ")}
        onPress={() => props.onSelect(item)}
        trailing={
          <PhoneText size={12.5} color={colors.textMuted}>
            <RelativeTime timestamp={item.updatedAt} />
          </PhoneText>
        }
      />
    </View>
  );
});
