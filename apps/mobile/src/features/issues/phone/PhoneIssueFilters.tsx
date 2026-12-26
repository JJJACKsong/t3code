import type { IssueInvolvement, IssueListState } from "@t3tools/contracts/issue";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { ChipRow } from "../../../components/phone/ChipRow";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import { ListFilterMenu } from "../../layout/workspace/ListFilterMenu";
import type { PullRequestFilterMenu } from "../../pull-requests/PullRequestListFilters";

export function PhoneIssueFilters(props: {
  readonly state: IssueListState;
  readonly involvement: IssueInvolvement;
  readonly onState: (state: IssueListState) => void;
  readonly onInvolvement: (involvement: IssueInvolvement) => void;
  readonly menu: PullRequestFilterMenu | null;
  /** Something narrows the list that none of the chips show. */
  readonly customizedFurther: boolean;
  readonly savedViewsMenu: ReactNode;
}) {
  const gt = useGT();
  const { involvement, menu, onInvolvement, onState, state } = props;
  return (
    <ChipRow accessibilityLabel={gt`Filter issues`}>
      <PhoneChip
        label={gt({ context: "issue state" })`Open`}
        selected={state === "open"}
        onPress={() => onState(state === "open" ? "all" : "open")}
      />
      <PhoneChip
        label={gt({ context: "filter chip, issues assigned to the user" })`Given to me`}
        selected={involvement === "assigned"}
        onPress={() => onInvolvement(involvement === "assigned" ? "all" : "assigned")}
      />
      <PhoneChip
        label={gt({ context: "filter chip, issues the user opened" })`Mine`}
        selected={involvement === "authored"}
        onPress={() => onInvolvement(involvement === "authored" ? "all" : "authored")}
      />
      {menu ? (
        <ListFilterMenu
          icon
          label={gt`More filters`}
          active={props.customizedFurther}
          accessibilityLabel={gt`More filters`}
          actions={menu.actions}
          onSelect={menu.onSelect}
        />
      ) : null}
      {props.savedViewsMenu}
    </ChipRow>
  );
}
