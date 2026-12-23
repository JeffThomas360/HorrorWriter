/** Minutes to read at ~230 words a minute; never less than 1. Null without text. */
export function readMinutes(content) {
  const words = String(content ?? '').trim().split(/\s+/).filter(Boolean).length
  if (!words) return null
  return Math.max(1, Math.round(words / 230))
}
