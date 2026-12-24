import type { RoomDispatchContextMode } from "@t3tools/contracts/room";
import type { useGT } from "gt-react";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

/** What a seat's thread holds when a new task reaches it. */
export const dispatchContextOptions = (
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<{ readonly value: RoomDispatchContextMode; readonly label: string }> => [
  { value: "continue", label: gt`The same conversation` },
  { value: "handoff", label: gt`A fresh context with a handoff card` },
  { value: "clean", label: gt`A fresh context, nothing carried over` },
];

/** One room form choice, drawn with the app's own select instead of the platform one. */
export function RoomSelect<Value extends string>(props: {
  readonly label: string;
  readonly value: Value | "";
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onValueChange: (value: Value) => void;
}) {
  const selected = props.options.find((option) => option.value === props.value);
  return (
    <Select<string>
      value={props.value}
      disabled={props.disabled ?? false}
      onValueChange={(next) => {
        const option = props.options.find((candidate) => candidate.value === next);
        if (option) props.onValueChange(option.value);
      }}
    >
      <SelectTrigger aria-label={props.label}>
        <SelectValue>
          {selected?.label ?? (
            <span className="text-muted-foreground">{props.placeholder ?? ""}</span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
