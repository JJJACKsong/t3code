import { useGT } from "gt-react-native";
import { useImperativeHandle, useState, type Ref } from "react";

import {
  DockButton,
  DockGroup,
  DockLabel,
  DockNote,
  PhoneDock,
} from "../../../components/phone/PhoneDock";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { neighboringFiles } from "./neighboringFiles";

export interface DiffDockHandle {
  readonly setVisibleFile: (fileId: string | null) => void;
}

/** Under a diff: from file to file, and the one thing to do with what is shown. */
export function DiffDock(props: {
  readonly files: ReadonlyArray<{ readonly id: string }>;
  readonly startFileId?: string | undefined;
  readonly note?: string | null;
  readonly main?: { readonly label: string; readonly onPress: () => void } | null;
  readonly onGoTo: (fileId: string) => void;
  readonly onHeightChange: (height: number) => void;
  readonly ref?: Ref<DiffDockHandle>;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { files, main, onGoTo, ref } = props;
  const [shownFileId, setShownFileId] = useState<string | null>(null);
  useImperativeHandle(ref, () => ({ setVisibleFile: setShownFileId }), []);
  const { previous, next } = neighboringFiles(files, shownFileId, props.startFileId);
  const goTo = (fileId: string | null) => {
    if (fileId === null) return;
    setShownFileId(fileId);
    onGoTo(fileId);
  };
  return (
    <PhoneDock
      onHeightChange={props.onHeightChange}
      above={
        props.note ? (
          <DockNote>
            <PhoneText size={13} color={colors.textMuted} style={{ textAlign: "center" }}>
              {props.note}
            </PhoneText>
          </DockNote>
        ) : null
      }
    >
      {files.length > 1 ? (
        <DockGroup
          choices={[
            {
              key: "previous",
              label: gt({ context: "button, the changed file before this one" })`Previous`,
              accessibilityLabel: gt`Previous file`,
              disabled: previous === null,
              onPress: () => goTo(previous),
            },
            {
              key: "next",
              label: gt({ context: "button, the changed file after this one" })`Next`,
              accessibilityLabel: gt`Next file`,
              disabled: next === null,
              onPress: () => goTo(next),
            },
          ]}
        />
      ) : null}
      {main ? (
        <DockButton
          accessibilityLabel={main.label}
          joined={files.length > 1}
          onPress={main.onPress}
        >
          <DockLabel color={colors.onPrimary}>{main.label}</DockLabel>
        </DockButton>
      ) : null}
    </PhoneDock>
  );
}
