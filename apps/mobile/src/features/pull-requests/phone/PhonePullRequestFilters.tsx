import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { ChipRow } from "../../../components/phone/ChipRow";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import { ListFilterMenu } from "../../layout/workspace/ListFilterMenu";
import type { usePullRequestListFilters } from "../PullRequestListFilters";

/** The filters used most as chips that turn on and off; all of them behind the last. */
export function PhonePullRequestFilters(props: {
  readonly filters: ReturnType<typeof usePullRequestListFilters>;
  readonly savedViewsMenu: ReactNode;
}) {
  const gt = useGT();
  const { filters } = props;
  const { headerMenu, involvement, quick, state } = filters;
  return (
    <ChipRow accessibilityLabel={gt`Filter pull requests`}>
      <PhoneChip
        label={gt({ context: "filter chip, pull requests that wait for the user" })`For me`}
        selected={involvement === "reviewing"}
        onPress={() => quick("involvement", involvement === "reviewing" ? "all" : "reviewing")}
      />
      <PhoneChip
        label={gt({ context: "pull request state filter" })`Open`}
        selected={state === "open"}
        onPress={() => quick("state", state === "open" ? "all" : "open")}
      />
      <PhoneChip
        label={gt({ context: "filter chip, pull requests the user opened" })`Mine`}
        selected={involvement === "authored"}
        onPress={() => quick("involvement", involvement === "authored" ? "all" : "authored")}
      />
      <PhoneChip
        label={gt`Failing checks`}
        selected={filters.checks === "failing"}
        onPress={() => quick("checks", filters.checks === "failing" ? "all" : "failing")}
      />
      {headerMenu ? (
        <ListFilterMenu
          icon
          label={gt`More filters`}
          active={filters.customizedFurther}
          accessibilityLabel={gt`More filters`}
          actions={headerMenu.actions}
          onSelect={headerMenu.onSelect}
        />
      ) : null}
      {props.savedViewsMenu}
    </ChipRow>
  );
}
