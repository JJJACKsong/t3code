import type { Canvas } from "@t3tools/contracts/canvas";
import { T, useGT } from "gt-react";
import { NetworkIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
export interface CanvasOptions {
  readonly canvases: ReadonlyArray<Canvas>;
  readonly onOpenCanvas: (id: number) => void;
}
export function CanvasPicker({
  canvases,
  onOpenCanvas,
  value,
  onChange,
  disabled,
}: CanvasOptions & {
  value: number | null;
  onChange: (id: number | null) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">
        <Select
          disabled={disabled}
          value={String(value)}
          onValueChange={(v) => {
            if (v !== null) onChange(v === "null" ? null : Number(v));
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Linked canvas`}>
            <SelectValue>
              {value === null
                ? gt`None`
                : (canvases.find((c) => c.id === value)?.title ?? "#" + value)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="null">
              <T>None</T>
            </SelectItem>
            {canvases.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {value !== null && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Open canvas`}
          onClick={() => onOpenCanvas(value)}
        >
          <NetworkIcon />
        </Button>
      )}
    </div>
  );
}
