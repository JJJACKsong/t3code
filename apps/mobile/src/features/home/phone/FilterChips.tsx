import { useGT } from "gt-react-native";
import { ScrollView } from "react-native";

import { PhoneChip } from "../../../components/phone/PhoneChip";

export interface FilterChip {
  readonly key: string;
  readonly label: string;
  readonly onRemove: () => void;
}

/** What narrows the list right now. A tap takes that filter off again. */
export function FilterChips(props: { readonly filters: ReadonlyArray<FilterChip> }) {
  const gt = useGT();
  if (props.filters.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 8 }}
    >
      {props.filters.map(({ key, label, onRemove }) => (
        <PhoneChip
          key={key}
          selected
          label={label}
          accessibilityLabel={gt`Remove filter ${{ name: label }}`}
          trailingIcon="xmark"
          onPress={onRemove}
        />
      ))}
    </ScrollView>
  );
}
