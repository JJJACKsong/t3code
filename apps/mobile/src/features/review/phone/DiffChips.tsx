import { useGT } from "gt-react-native";

import { ChipRow } from "../../../components/phone/ChipRow";
import { PhoneChip } from "../../../components/phone/PhoneChip";
import type { buildReviewSectionMenu } from "../review-section-menu";
import type { ReviewSectionItem } from "../reviewModel";

/** Which changes to look at. A turn picked from the menu gets a chip of its own. */
export function DiffChips(props: {
  readonly menu: ReturnType<typeof buildReviewSectionMenu>;
  readonly selected: ReviewSectionItem | null;
  readonly onSelect: (sectionId: string) => void;
}) {
  const gt = useGT();
  const { menu, selected } = props;
  const chips = [
    {
      key: "all",
      label: gt({ context: "chip, which changes to show" })`All changes`,
      section: menu.branchChanges,
    },
    {
      key: "latest",
      label: gt({ context: "chip, the changes of the last turn" })`Latest`,
      section: menu.latestTurn,
    },
    {
      key: "uncommitted",
      label: gt({ context: "chip, changes without a commit" })`Not committed yet`,
      section: menu.workingTree,
    },
  ];
  const other =
    selected !== null && !chips.some(({ section }) => section?.id === selected.id)
      ? selected
      : null;
  return (
    <ChipRow accessibilityLabel={gt`Select diff`}>
      {[...chips, ...(other ? [{ key: "other", label: other.title, section: other }] : [])].map(
        ({ key, label, section }) => (
          <PhoneChip
            key={key}
            label={label}
            selected={section !== null && section.id === selected?.id}
            disabled={section === null}
            onPress={() => {
              if (section) props.onSelect(section.id);
            }}
          />
        ),
      )}
    </ChipRow>
  );
}
