// A phone keyboard has no Shift+Enter, so there Enter has to start a new line
// and only the send button sends. "coarse" is a finger as the main pointer; a
// laptop with a touch screen still reports its mouse or trackpad.
export function enterAddsNewLine() {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}
