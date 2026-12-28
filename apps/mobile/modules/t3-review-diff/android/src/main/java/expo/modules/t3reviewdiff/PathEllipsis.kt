package expo.modules.t3reviewdiff

import android.graphics.Paint

private const val ELLIPSIS = "…"

/** Cuts folders out of the middle of a path, and the start of its file name only when that alone is too long. */
internal fun ellipsizePath(path: String, paint: Paint, width: Float): String {
  if (paint.measureText(path) <= width) return path
  val nameStart = path.lastIndexOf('/').coerceAtLeast(0)
  val name = path.substring(nameStart)
  val room = width - paint.measureText(ELLIPSIS)
  val roomForFolders = room - paint.measureText(name)
  if (roomForFolders < 0f) {
    val kept = paint.breakText(name, false, room.coerceAtLeast(0f), null)
    val start = name.length - kept
    return ELLIPSIS + name.substring(if (surrogateSafeEnd(name, start) < start) start + 1 else start)
  }
  val end = surrogateSafeEnd(path, paint.breakText(path, 0, nameStart, true, roomForFolders, null))
  return path.substring(0, end) + ELLIPSIS + name
}
