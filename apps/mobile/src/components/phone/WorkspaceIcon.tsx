import { useAtomValue } from "@effect/atom-react";
import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import { memo } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { workspacesAtom } from "../../state/workspaces";
import { ProjectFavicon } from "../ProjectFavicon";
import { AppText } from "../ui/AppText";
import { shapeLetters, workspaceLook } from "./workspaceLook";

/** A shape, a color and a letter that stay the same wherever the key shows up. */
export function LetterShape(props: {
  readonly shapeKey: string;
  readonly title: string;
  readonly size: number;
}) {
  const { size } = props;
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const look = workspaceLook(props.shapeKey, dark);
  const letters = shapeLetters(props.title);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Svg width={size} height={size} viewBox="-60 -60 120 120" style={{ position: "absolute" }}>
        <Path d={look.path} fill={look.fill} />
      </Svg>
      <AppText
        allowFontScaling={false}
        className="font-t3-bold"
        style={{
          color: look.text,
          fontSize: size * (letters.length > 1 ? 0.33 : 0.38),
          lineHeight: size,
          includeFontPadding: false,
        }}
      >
        {letters}
      </AppText>
    </View>
  );
}

/** A workspace's own icon, or a shape and color that stay the same on every machine. */
export const WorkspaceIcon = memo(function WorkspaceIcon(props: {
  readonly workspaceKey: string;
  readonly title: string;
  readonly size: number;
}) {
  const { size, title, workspaceKey } = props;
  const scope = useAtomValue(workspacesAtom, ({ byKey }) => byKey.get(workspaceKey)?.scope);
  const shape = <LetterShape shapeKey={workspaceKey} title={title} size={size} />;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {scope && workspaceKey !== SCRATCH_PROJECT_SCOPE_KEY ? (
        <ProjectFavicon
          environmentId={scope.representative.environmentId}
          workspaceRoot={scope.representative.workspaceRoot}
          faviconPath={scope.representative.faviconPath}
          projectIcon={scope.representative.projectIcon}
          projectTitle={title}
          fallbackProjects={scope.projects.filter((project) => project !== scope.representative)}
          size={size}
          placeholder={shape}
        />
      ) : (
        shape
      )}
    </View>
  );
});
