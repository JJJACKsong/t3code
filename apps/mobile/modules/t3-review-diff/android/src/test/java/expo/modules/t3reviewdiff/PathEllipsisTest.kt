package expo.modules.t3reviewdiff

import android.graphics.Paint
import android.graphics.Typeface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PathEllipsisTest {
  private val paint = Paint().apply {
    textSize = 24f
    typeface = Typeface.MONOSPACE
  }

  private fun fit(path: String, characters: Int): String {
    val width = paint.measureText("m".repeat(characters)) + 1f
    val fitted = ellipsizePath(path, paint, width)
    assertTrue(fitted, paint.measureText(fitted) <= width)
    return fitted
  }

  @Test
  fun keepsTheFileNameAndCutsTheFoldersBeforeIt() {
    val path = "packages/client/src/features/list/Row.tsx"
    assertEquals(path, fit(path, path.length))
    assertEquals("packages/c…/Row.tsx", fit(path, 19))
    assertEquals("…ow.tsx", fit(path, 7))
    assertTrue(fit("Unfoldered.generated.tsx", 12).endsWith("ated.tsx"))
  }
}
