// Picture viewer geometry. Pure functions, no DOM.
//
// view = { cw, ch, iw, ih, rot, zoom, panX, panY }
//   cw, ch   size of the viewing area; iw, ih natural size of the picture
//   rot      0, 90, 180 or 270 degrees (clockwise)
//   zoom     1 = whole picture visible; panX, panY = shift of the picture centre in viewing-area pixels

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 10;

export function normalizeRotation(rot) {
  return ((Math.round(rot / 90) * 90) % 360 + 360) % 360;
}

/** Size of the picture once rotated. */
export function rotatedSize(iw, ih, rot) {
  return normalizeRotation(rot) % 180 === 0 ? { w: iw, h: ih } : { w: ih, h: iw };
}

/** Scale that makes the whole (rotated) picture fit in the viewing area. */
export function fitScale(view) {
  const { w, h } = rotatedSize(view.iw, view.ih, view.rot);
  if (!w || !h || !view.cw || !view.ch) return 1;
  return Math.min(view.cw / w, view.ch / h);
}

export function scaleOf(view) {
  return fitScale(view) * view.zoom;
}

function rotate(x, y, rot, direction = 1) {
  const angle = (direction * normalizeRotation(rot) * Math.PI) / 180;
  const cos = Math.round(Math.cos(angle));
  const sin = Math.round(Math.sin(angle));
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** Picture point (natural pixels) -> viewing-area point. */
export function imageToView(view, x, y) {
  const s = scaleOf(view);
  const r = rotate(x - view.iw / 2, y - view.ih / 2, view.rot, 1);
  return { x: view.cw / 2 + view.panX + r.x * s, y: view.ch / 2 + view.panY + r.y * s };
}

/** Viewing-area point -> picture point (natural pixels). */
export function viewToImage(view, x, y) {
  const s = scaleOf(view) || 1;
  const r = rotate((x - view.cw / 2 - view.panX) / s, (y - view.ch / 2 - view.panY) / s, view.rot, -1);
  return { x: r.x + view.iw / 2, y: r.y + view.ih / 2 };
}

/** Keep the picture inside the viewing area (centred when smaller). */
export function clampPan(view) {
  const { w, h } = rotatedSize(view.iw, view.ih, view.rot);
  const s = scaleOf(view);
  const maxX = Math.max(0, (w * s - view.cw) / 2);
  const maxY = Math.max(0, (h * s - view.ch) / 2);
  return {
    panX: Math.min(maxX, Math.max(-maxX, view.panX)),
    panY: Math.min(maxY, Math.max(-maxY, view.panY))
  };
}

export function clampZoom(zoom) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Zoom around a point of the viewing area (pinch, wheel, buttons): the point under the finger stays put.
 */
export function zoomAround(view, newZoom, px, py) {
  const zoom = clampZoom(newZoom);
  const before = viewToImage(view, px, py);
  const next = { ...view, zoom };
  const after = imageToView({ ...next, panX: view.panX, panY: view.panY }, before.x, before.y);
  next.panX = view.panX + (px - after.x);
  next.panY = view.panY + (py - after.y);
  return { ...next, ...clampPan(next) };
}

/**
 * Rectangle chosen in the viewing area -> rectangle of the picture (natural pixels, clipped).
 * sel = { x1, y1, x2, y2 } in viewing-area pixels. Returns null when too small.
 */
export function selectionToImageRect(view, sel, minSide = 8) {
  const a = viewToImage(view, sel.x1, sel.y1);
  const b = viewToImage(view, sel.x2, sel.y2);
  const x1 = Math.max(0, Math.min(a.x, b.x));
  const y1 = Math.max(0, Math.min(a.y, b.y));
  const x2 = Math.min(view.iw, Math.max(a.x, b.x));
  const y2 = Math.min(view.ih, Math.max(a.y, b.y));
  const w = x2 - x1;
  const h = y2 - y1;
  if (w < minSide || h < minSide) return null;
  return { x: Math.round(x1), y: Math.round(y1), w: Math.round(w), h: Math.round(h) };
}

/** Size of the picture produced for a rectangle and a rotation, never above maxSide. */
export function outputSize(rect, rot, maxSide = 2000, minSide = 0) {
  const { w, h } = rotatedSize(rect.w, rect.h, rot);
  let factor = 1;
  const longest = Math.max(w, h);
  if (longest > maxSide) factor = maxSide / longest;
  else if (minSide && longest < minSide) factor = Math.min(4, minSide / longest);
  return { width: Math.max(1, Math.round(w * factor)), height: Math.max(1, Math.round(h * factor)), factor };
}
