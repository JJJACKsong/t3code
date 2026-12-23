package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class T3CrashPackageTest {
  @Test fun keepsRecentSendStepsAndCauseFramesWithoutPayloads() {
    NativeCrashTrail.record("send:start")
    repeat(8) { NativeCrashTrail.record("send:blur") }
    NativeCrashTrail.record("send:private-input")
    val cause = IndexOutOfBoundsException("#03 pc 0000ff /private-input/libhermes.so")
    val report = NativeCrashTrail.report(
      "ReactHost",
      IllegalStateException(
        "addViewAt: failed to insert view [3] into parent [2] at index 5 private-input",
        cause
      )
    )
    assertFalse(report.contains("private-input"))
    assertTrue(report.contains("#03 pc 0000ff libhermes.so"))
    assertTrue(report.contains("into parent [2] at index 5"))
    assertFalse(report.contains("send:start"))
    assertEquals(8, report.lines().count { it.endsWith("send:blur") })
    assertTrue(report.contains("Caused by: java.lang.IndexOutOfBoundsException"))
    assertTrue(report.contains("T3CrashPackageTest.kt:"))
  }
}
