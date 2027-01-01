import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetScroll } from "../../../components/phone/SheetList";
import { UsageLimitsReportBody } from "../ComposerUsageLimits";

/** What `/usage-limits` answers, on phones. */
export function UsageLimitsSheet(props: {
  readonly report: UsageLimitsReport | null;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  // Stays to be drawn while the sheet leaves.
  const [last, setLast] = useState(props.report);
  if (props.report !== null && props.report.createdAt !== last?.createdAt) setLast(props.report);
  const title = gt`Usage limits`;
  return (
    <PhoneSheetWindow
      open={props.report !== null}
      label={title}
      onClose={props.onClose}
      header={<SheetTitle>{title}</SheetTitle>}
    >
      <SheetScroll>
        {last ? (
          <View style={{ borderRadius: 22, overflow: "hidden", backgroundColor: colors.card }}>
            <UsageLimitsReportBody report={last} environmentId={props.environmentId} />
          </View>
        ) : null}
      </SheetScroll>
    </PhoneSheetWindow>
  );
}
