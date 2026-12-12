/**
 * Where an extension's pop-up goes on screen. Chrome's place for it is
 * under its toolbar button, right edges lined up; but with the tabs (and
 * the extension buttons) in a bar on the left or right, or a window near the
 * edge of the screen, that puts it partly off screen. Then it opens above
 * the button, or beside it, and always stays on the screen.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const GAP = 5;

/** The pop-up's top-left corner, in screen coordinates. */
export function placePopup(
  anchor: Rect,
  size: { width: number; height: number },
  workArea: Rect,
): { x: number; y: number } {
  const left = workArea.x;
  const top = workArea.y;
  const right = workArea.x + workArea.width;
  const bottom = workArea.y + workArea.height;
  const clampX = (x: number) => Math.max(left, Math.min(x, right - size.width));
  const clampY = (y: number) => Math.max(top, Math.min(y, bottom - size.height));

  const below = anchor.y + anchor.height + GAP;
  const above = anchor.y - GAP - size.height;
  // Under the button, right edges lined up (as in Chrome); else above it.
  if (below + size.height <= bottom) {
    return { x: Math.floor(clampX(anchor.x + anchor.width - size.width)), y: Math.floor(below) };
  }
  if (above >= top) {
    return { x: Math.floor(clampX(anchor.x + anchor.width - size.width)), y: Math.floor(above) };
  }
  // Neither fits (a button low in a side bar on a short screen): beside the
  // button, on whichever side has room, as high as the screen allows.
  const toRight = anchor.x + anchor.width + GAP;
  const toLeft = anchor.x - GAP - size.width;
  const x = toRight + size.width <= right ? toRight : toLeft >= left ? toLeft : clampX(toRight);
  return { x: Math.floor(x), y: Math.floor(clampY(anchor.y)) };
}
