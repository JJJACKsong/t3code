import { AppText, type AppTextProps } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { CONTROL_FONT_SCALE, usePhoneTextSize } from "./phoneTheme";

const WEIGHTS = {
  regular: "font-sans",
  semibold: "font-t3-semibold",
  bold: "font-t3-bold",
  extrabold: "font-t3-extrabold",
} as const;

export interface PhoneTextProps extends AppTextProps {
  readonly size: number;
  readonly lineHeight?: number;
  readonly weight?: keyof typeof WEIGHTS;
  readonly color: string;
  /** Stops growing with the system text size where the control around it has a fixed height. */
  readonly inControl?: boolean;
}

export function PhoneText({
  size,
  lineHeight,
  weight = "regular",
  color,
  inControl,
  className,
  style,
  ...props
}: PhoneTextProps) {
  const textSize = usePhoneTextSize();
  return (
    <AppText
      className={cn(WEIGHTS[weight], className)}
      maxFontSizeMultiplier={inControl ? CONTROL_FONT_SCALE : undefined}
      {...props}
      style={[textSize(size, lineHeight), { color }, style]}
    />
  );
}
