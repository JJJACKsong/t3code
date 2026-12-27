import { Component, Fragment, type ErrorInfo, type ReactNode, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAndroidPhone } from "../features/layout/useAndroidPhone";
import { attachCrashScreen, crashReport, saveCrashReport } from "../lib/fatalCrashGuard";

async function copyReport(report: string) {
  try {
    const clipboard = await import("expo-clipboard");
    return await clipboard.setStringAsync(report);
  } catch {
    return false;
  }
}

function revealCrashScreen() {
  // Provider initialization can fail before SplashScreenCoordinator releases the first frame.
  try {
    const splash = require("expo-splash-screen") as typeof import("expo-splash-screen");
    splash.hide();
  } catch {
    // The native splash module may itself be unavailable.
  }
}

// The app's own parts may be what failed, so both looks depend on React Native alone.
const BUTTON = { padding: 15, borderRadius: 12 };
const PHONE_BUTTON = {
  padding: 15,
  borderRadius: 28,
  minHeight: 56,
  justifyContent: "center",
} as const;

/* oxlint-disable t3code/no-untranslated-copy -- This screen must work when the translation provider itself fails. */
function CrashScreen({ report, retry }: { report: string; retry: () => void }) {
  const button = useAndroidPhone() ? PHONE_BUTTON : BUTTON;
  const [copyLabel, setCopyLabel] = useState("复制报错");
  const copy = async () => {
    setCopyLabel((await copyReport(report)) ? "已复制" : "请长按选择报错");
  };
  return (
    <View
      onLayout={revealCrashScreen}
      style={{
        flex: 1,
        backgroundColor: "#0d0d0f",
        paddingHorizontal: 24,
        paddingTop: 60,
        paddingBottom: 44,
        gap: 14,
      }}
    >
      <Text style={{ color: "white", fontSize: 21 }}>应用遇到未捕获错误 / Unexpected Error</Text>
      <ScrollView style={{ flex: 1 }}>
        <Text selectable style={{ color: "#ededf0", fontSize: 14, lineHeight: 21 }}>
          {report}
        </Text>
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        onPress={() => void copy()}
        style={[button, { backgroundColor: "#33333b" }]}
      >
        <Text style={{ color: "white", textAlign: "center" }}>{copyLabel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={[button, { backgroundColor: "#eeeef3" }]}
      >
        <Text style={{ color: "#111", textAlign: "center" }}>尝试恢复</Text>
      </Pressable>
    </View>
  );
}

/* oxlint-enable t3code/no-untranslated-copy */

export class RootCrashBoundary extends Component<
  { children: ReactNode },
  { report: string | null; generation: number }
> {
  override state = { report: null as string | null, generation: 0 };
  private detach?: () => void;

  static getDerivedStateFromError(error: unknown) {
    return { report: crashReport("render", error) };
  }

  private readonly show = (report: string) => this.setState({ report });

  override componentDidMount() {
    this.detach = attachCrashScreen(this.show);
  }

  override componentWillUnmount() {
    this.detach?.();
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    const report = crashReport("render", error, info.componentStack);
    saveCrashReport(report);
    this.setState({ report });
  }

  override render() {
    return this.state.report === null ? (
      <Fragment key={this.state.generation}>{this.props.children}</Fragment>
    ) : (
      <CrashScreen
        report={this.state.report}
        retry={() =>
          this.setState(({ generation }) => ({ report: null, generation: generation + 1 }))
        }
      />
    );
  }
}
