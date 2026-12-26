import type { TaskboardEnvironmentOption } from "@t3tools/client-runtime/taskboard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { PhoneChip } from "../../../components/phone/PhoneChip";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneTextArea } from "../../../components/phone/PhoneTextArea";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetAction, SheetError, SheetTitle } from "../../../components/phone/SheetAction";
import { SheetScroll } from "../../../components/phone/SheetList";

export interface NewTaskDraft {
  readonly line: string;
  readonly environmentId: EnvironmentId | null;
  readonly repo: string;
}

/** Writes a task down for later. The page keeps the draft, so closing the sheet loses nothing. */
export function NewTaskSheet(props: {
  readonly open: boolean;
  readonly draft: NewTaskDraft;
  /** The boards that take new tasks. */
  readonly boards: ReadonlyArray<TaskboardEnvironmentOption>;
  /** The one of them it goes to. */
  readonly board: TaskboardEnvironmentOption | undefined;
  readonly repos: ReadonlyArray<string>;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onChange: (draft: NewTaskDraft) => void;
  readonly onSubmit: (board: TaskboardEnvironmentOption) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { board, boards, draft } = props;
  const title = gt`Write down a task`;
  return (
    <PhoneSheetWindow open={props.open} label={title} closesKeyboard onClose={props.onClose}>
      <SheetTitle>{title}</SheetTitle>
      <PhoneTextArea
        autoFocus
        value={draft.line}
        placeholder={gt`What is there to do?`}
        accessibilityLabel={gt`Task title`}
        onChangeText={(line) => props.onChange({ ...draft, line })}
      />
      <SheetScroll>
        {boards.length > 1 ? (
          <Choices label={gt`On which machine`}>
            {boards.map((item) => (
              <PhoneChip
                key={item.environmentId}
                label={item.label}
                selected={item.environmentId === board?.environmentId}
                onPress={() =>
                  props.onChange({ ...draft, environmentId: item.environmentId, repo: "" })
                }
              />
            ))}
          </Choices>
        ) : null}
        {props.repos.length > 0 ? (
          <Choices label={gt`Repository`}>
            {props.repos.map((repo) => (
              <PhoneChip
                key={repo}
                label={repo}
                selected={repo === draft.repo}
                onPress={() => props.onChange({ ...draft, repo: repo === draft.repo ? "" : repo })}
              />
            ))}
          </Choices>
        ) : null}
      </SheetScroll>
      {props.error ? <SheetError>{props.error}</SheetError> : null}
      <SheetAction
        label={
          props.submitting
            ? gt({ context: "button while a task is being written down" })`Writing it down…`
            : gt({ context: "button, puts a task on the board" })`Write it down`
        }
        disabled={props.submitting || draft.line.trim() === "" || board === undefined}
        onPress={() => {
          if (board) props.onSubmit(board);
        }}
      />
    </PhoneSheetWindow>
  );
}

function Choices(props: { readonly label: string; readonly children: ReactNode }) {
  const colors = usePhoneColors();
  return (
    <View style={{ marginBottom: 14 }}>
      <PhoneText
        size={13}
        weight="semibold"
        color={colors.textMuted}
        style={{ marginHorizontal: 6, marginBottom: 8 }}
      >
        {props.label}
      </PhoneText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{props.children}</View>
    </View>
  );
}
