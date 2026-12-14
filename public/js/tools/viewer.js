// Picture viewer: zoom, contrast, turn, invert, choose an area, reset.
// Everything happens in the browser. The picture comes from the same site (no cross-site problem).

import { h, icon } from '../dom.js';
import { createRetry } from '../lib/retry.js';
import {
  MIN_ZOOM, clampPan, imageToView, normalizeRotation, outputSize, selectionToImageRect, scaleOf, viewToImage, zoomAround
} from '../lib/geometry.js';

const CONTRAST_LEVELS = [0, 1.6, 2.6];
const MIN_SELECTION_PX = 12;

/** Contrast and inversion on the pixels of a canvas (used before reading the words). */
export function applyPixelFilters(ctx, width, height, contrastLevel, invert) {
  const factor = CONTRAST_LEVELS[contrastLevel] || 0;
  if (!factor && !invert) return;
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      let v = px[i + c];
      if (factor) v = (v - 128) * factor + 128;
      if (invert) v = 255 - v;
      px[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * options: { src, alt, t, announce, onSelect(rectOrNull), onError() }
 * returns { element, loaded (Promise), hasSelection(), exportArea(opts), reset(), destroy() }
 */
export function createViewer({ src, alt, t, announce = () => {}, onSelect = () => {}, onError = () => {} }) {
  const state = { zoom: 1, panX: 0, panY: 0, rot: 0, contrast: 0, invert: false, selecting: false, selection: null };
  const image = new Image();
  let loaded = false;
  let failed = false;
  let frame = 0;
  let dragging = null; // { id, x, y } pan, or { id, x0, y0, x1, y1 } selection
  const pointers = new Map();
  let pinch = null;
  let keySelection = null; // selection being adjusted with the keyboard (image pixels)

  const canvas = h('canvas', {
    class: 'viewer-canvas',
    tabindex: '0',
    role: 'img',
    'aria-label': `${alt}. ${t('viewer.canvasHelp')}`
  });
  const box = h('div', { class: 'viewer-box', hidden: true });
  // the message of the picture; when the picture fails, a "Try again" button comes with it
  const messageText = h('span', null, t('viewer.loading'));
  const retryButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => tryAgain() }, icon('reset'), t('common.tryAgain'));
  const message = h('div', { class: 'viewer-message', role: 'status' }, messageText, retryButton);
  const stage = h('div', { class: 'viewer-stage' }, canvas, box, message);
  const hint = h('p', { class: 'viewer-hint', 'aria-live': 'polite' }, t('viewer.hintMove'));

  // The visible word comes first in the spoken name, then a few words that explain it.
  const tool = (name, label, long, onClick, extra) => h('button', {
    type: 'button', class: 'tool', onClick, 'aria-label': long ? `${label}. ${long}` : null, ...extra
  }, icon(name), h('span', null, label));
  const btnZoomIn = tool('zoomIn', t('viewer.zoomIn'), t('viewer.zoomInLong'), () => zoomBy(1.5));
  const btnZoomOut = tool('zoomOut', t('viewer.zoomOut'), t('viewer.zoomOutLong'), () => zoomBy(1 / 1.5));
  const btnSelect = tool('select', t('viewer.select'), t('viewer.selectLong'), () => toggleSelect(), { 'aria-pressed': 'false' });
  const btnContrast = tool('contrast', t('viewer.contrast'), t('viewer.contrastLong'), () => cycleContrast(), { 'aria-pressed': 'false' });
  const btnTurn = tool('rotate', t('viewer.turn'), t('viewer.turnLong'), () => turn());
  const btnInvert = tool('invert', t('viewer.invert'), t('viewer.invertLong'), () => toggleInvert(), { 'aria-pressed': 'false' });
  const btnReset = tool('reset', t('viewer.reset'), t('viewer.resetLong'), () => reset());
  const btnClear = h('button', { type: 'button', class: 'btn btn-secondary btn-small', hidden: true, onClick: () => clearSelection(true) }, t('viewer.clearBox'));
  // the essentials first (three buttons); the rest is one tap away
  const toolbar = h('div', { class: 'viewer-tools', role: 'toolbar', 'aria-label': t('viewer.toolbar') }, btnZoomIn, btnZoomOut, btnSelect);
  const more = h('details', { class: 'viewer-more' },
    h('summary', null, t('viewer.more')),
    h('div', { class: 'viewer-tools', role: 'toolbar', 'aria-label': t('viewer.moreToolbar') }, btnContrast, btnTurn, btnInvert, btnReset));
  const element = h('div', { class: 'viewer' }, stage, toolbar, hint, btnClear, more);

  // ---------- drawing ----------

  const size = () => ({ cw: stage.clientWidth || 300, ch: stage.clientHeight || 300 });
  const view = () => ({ ...size(), iw: image.naturalWidth, ih: image.naturalHeight, rot: state.rot, zoom: state.zoom, panX: state.panX, panY: state.panY });

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function draw() {
    if (!loaded) return;
    const { cw, ch } = size();
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const pw = Math.round(cw * ratio);
    const ph = Math.round(ch * ratio);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const v = view();
    const clamped = clampPan(v);
    state.panX = clamped.panX;
    state.panY = clamped.panY;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(cw / 2 + state.panX, ch / 2 + state.panY);
    ctx.rotate((state.rot * Math.PI) / 180);
    const s = scaleOf(v);
    ctx.scale(s, s);
    ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    canvas.classList.toggle('is-contrast-1', state.contrast === 1);
    canvas.classList.toggle('is-contrast-2', state.contrast === 2);
    canvas.classList.toggle('is-inverted', state.invert);
    canvas.classList.toggle('can-pan', state.zoom > MIN_ZOOM && !state.selecting);
    canvas.classList.toggle('is-selecting', state.selecting);
    drawBox();
  }

  function drawBox() {
    const rect = dragging?.kind === 'select'
      ? { x: Math.min(dragging.x0, dragging.x1), y: Math.min(dragging.y0, dragging.y1), w: Math.abs(dragging.x1 - dragging.x0), h: Math.abs(dragging.y1 - dragging.y0) }
      : viewRectOfSelection();
    if (!rect) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.style.left = `${rect.x}px`;
    box.style.top = `${rect.y}px`;
    box.style.width = `${rect.w}px`;
    box.style.height = `${rect.h}px`;
  }

  function viewRectOfSelection() {
    if (!state.selection) return null;
    const v = view();
    const a = imageToView(v, state.selection.x, state.selection.y);
    const b = imageToView(v, state.selection.x + state.selection.w, state.selection.y + state.selection.h);
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  // ---------- actions ----------

  function zoomBy(factor) {
    if (!loaded) return;
    const { cw, ch } = size();
    Object.assign(state, pick(zoomAround(view(), state.zoom * factor, cw / 2, ch / 2)));
    schedule();
  }

  const pick = ({ zoom, panX, panY }) => ({ zoom, panX, panY });

  function turn() {
    state.rot = normalizeRotation(state.rot + 90);
    state.panX = 0;
    state.panY = 0;
    // the chosen box stays on the same part of the picture
    announce(t('viewer.turned'));
    schedule();
  }

  function cycleContrast() {
    state.contrast = (state.contrast + 1) % CONTRAST_LEVELS.length;
    btnContrast.setAttribute('aria-pressed', String(state.contrast > 0));
    announce(t(`viewer.contrastLevel${state.contrast}`));
    schedule();
  }

  function toggleInvert() {
    state.invert = !state.invert;
    btnInvert.setAttribute('aria-pressed', String(state.invert));
    announce(t(state.invert ? 'viewer.invertOn' : 'viewer.invertOff'));
    schedule();
  }

  function toggleSelect(force) {
    state.selecting = typeof force === 'boolean' ? force : !state.selecting;
    btnSelect.setAttribute('aria-pressed', String(state.selecting));
    updateHint();
    schedule();
  }

  function updateHint() {
    if (state.selecting) hint.textContent = t('viewer.hintSelect');
    else hint.textContent = state.selection ? t('viewer.hintHasArea') : t('viewer.hintMove');
  }

  function setSelection(rect, say) {
    state.selection = rect;
    btnClear.hidden = !rect;
    if (say) announce(rect ? t('viewer.areaChosen') : t('viewer.areaCleared'));
    updateHint();
    onSelect(rect);
    schedule();
  }

  function clearSelection(say) {
    keySelection = null;
    setSelection(null, say);
    toggleSelect(false);
  }

  function reset() {
    Object.assign(state, { zoom: 1, panX: 0, panY: 0, rot: 0, contrast: 0, invert: false });
    btnContrast.setAttribute('aria-pressed', 'false');
    btnInvert.setAttribute('aria-pressed', 'false');
    clearSelection(false);
    announce(t('viewer.wasReset'));
    schedule();
  }

  // ---------- pointer, wheel and keyboard ----------

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!loaded) return;
    canvas.setPointerCapture?.(event.pointerId);
    const p = localPoint(event);
    pointers.set(event.pointerId, p);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom: state.zoom };
      dragging = null;
      return;
    }
    if (state.selecting) dragging = { kind: 'select', id: event.pointerId, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    else dragging = { kind: 'pan', id: event.pointerId, x: p.x, y: p.y };
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const p = localPoint(event);
    pointers.set(event.pointerId, p);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      Object.assign(state, pick(zoomAround(view(), pinch.zoom * (distance / pinch.distance), (a.x + b.x) / 2, (a.y + b.y) / 2)));
      schedule();
      return;
    }
    if (!dragging || dragging.id !== event.pointerId) return;
    if (dragging.kind === 'pan') {
      state.panX += p.x - dragging.x;
      state.panY += p.y - dragging.y;
      dragging.x = p.x;
      dragging.y = p.y;
    } else {
      dragging.x1 = Math.max(0, Math.min(size().cw, p.x));
      dragging.y1 = Math.max(0, Math.min(size().ch, p.y));
    }
    schedule();
  });

  const endPointer = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (dragging && dragging.id === event.pointerId) {
      if (dragging.kind === 'select') {
        const rect = Math.abs(dragging.x1 - dragging.x0) >= MIN_SELECTION_PX && Math.abs(dragging.y1 - dragging.y0) >= MIN_SELECTION_PX
          ? selectionToImageRect(view(), { x1: dragging.x0, y1: dragging.y0, x2: dragging.x1, y2: dragging.y1 })
          : null;
        dragging = null;
        if (rect) {
          setSelection(rect, true);
          toggleSelect(false);
        } else {
          drawBox();
        }
      } else {
        dragging = null;
      }
    }
    schedule();
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (event) => {
    // a plain wheel scrolls the page; only a pinch on a trackpad (or Ctrl and the wheel) zooms the picture
    if (!loaded || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const p = localPoint(event);
    const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    Object.assign(state, pick(zoomAround(view(), state.zoom * factor, p.x, p.y)));
    schedule();
  }, { passive: false });

  canvas.addEventListener('keydown', (event) => {
    if (!loaded || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    if (key === '+' || key === '=') { zoomBy(1.5); event.preventDefault(); return; }
    if (key === '-' || key === '_') { zoomBy(1 / 1.5); event.preventDefault(); return; }
    if (key === 'r' || key === 'R') { turn(); event.preventDefault(); return; }
    if (key === 'Escape' && (state.selecting || state.selection)) { clearSelection(true); event.preventDefault(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!arrows[key]) return;
    event.preventDefault();
    const [dx, dy] = arrows[key];
    if (state.selecting || keySelection) {
      moveSelectionWithKeys(dx, dy, event.shiftKey);
    } else {
      state.panX -= dx * 40;
      state.panY -= dy * 40;
      schedule();
    }
  });

  function moveSelectionWithKeys(dx, dy, resize) {
    const iw = image.naturalWidth;
    const ih = image.naturalHeight;
    const v = view();
    // an arrow moves the box by 5 % of what is shown, in view directions
    const step = (5 / 100) * Math.min(iw, ih) / Math.max(1, state.zoom);
    const origin = viewToImage(v, 0, 0);
    const unit = viewToImage(v, 1, 0);
    const unitY = viewToImage(v, 0, 1);
    const vec = { x: (unit.x - origin.x) * dx + (unitY.x - origin.x) * dy, y: (unit.y - origin.y) * dx + (unitY.y - origin.y) * dy };
    const length = Math.hypot(vec.x, vec.y) || 1;
    const move = { x: (vec.x / length) * step, y: (vec.y / length) * step };
    let rect = state.selection || { x: Math.round(iw * 0.25), y: Math.round(ih * 0.25), w: Math.round(iw * 0.5), h: Math.round(ih * 0.5) };
    rect = resize
      ? { ...rect, w: Math.max(20, rect.w + move.x), h: Math.max(20, rect.h + move.y) }
      : { ...rect, x: rect.x + move.x, y: rect.y + move.y };
    rect.x = Math.max(0, Math.min(iw - 20, rect.x));
    rect.y = Math.max(0, Math.min(ih - 20, rect.y));
    rect.w = Math.min(iw - rect.x, rect.w);
    rect.h = Math.min(ih - rect.y, rect.h);
    keySelection = rect;
    setSelection({ x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }, false);
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;
  resizeObserver?.observe(stage);

  // ---------- loading ----------

  let destroyed = false;
  let retry = createRetry({ reload: () => { image.src = src; }, isCancelled: () => destroyed });
  const loadedPromise = new Promise((resolve) => {
    image.onload = () => {
      loaded = true;
      message.hidden = true;
      schedule();
      resolve(true);
    };
    image.onerror = () => {
      if (!destroyed && retry()) return; // a busy server: try again a little later
      failed = true;
      message.hidden = false;
      messageText.textContent = t('viewer.error');
      retryButton.hidden = false;
      for (const button of element.querySelectorAll('button')) if (button !== retryButton) button.disabled = true;
      hint.hidden = true;
      onError();
      resolve(false);
    };
  });

  /** The person pressed "Try again": a fresh series of tries, the tools come back when the picture does. */
  function tryAgain() {
    if (destroyed) return;
    failed = false;
    retry = createRetry({ reload: () => { image.src = src; }, isCancelled: () => destroyed });
    messageText.textContent = t('viewer.loading');
    retryButton.hidden = true;
    for (const button of element.querySelectorAll('button')) button.disabled = false;
    hint.hidden = false;
    image.src = src;
  }
  image.decoding = 'async';
  image.src = src;

  // ---------- export ----------

  /**
   * The chosen area (or the whole picture) as a PNG, turned as shown.
   * options: { filters (apply contrast and inversion), maxSide, minSide }
   * Returns a Blob, or null when the picture cannot be read.
   */
  async function exportArea({ filters = false, maxSide = 2000, minSide = 0 } = {}) {
    if (!loaded || failed) return null;
    const rect = state.selection || { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight };
    const out = outputSize(rect, state.rot, maxSide, minSide);
    const surface = document.createElement('canvas');
    surface.width = out.width;
    surface.height = out.height;
    const ctx = surface.getContext('2d', { willReadFrequently: filters });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (filters) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate((state.rot * Math.PI) / 180);
    ctx.scale(out.factor, out.factor);
    ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, -rect.w / 2, -rect.h / 2, rect.w, rect.h);
    try {
      if (filters) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        applyPixelFilters(ctx, out.width, out.height, state.contrast, state.invert);
      }
      return await new Promise((resolve) => surface.toBlob((blob) => resolve(blob), 'image/png'));
    } catch {
      return null; // the picture came from another site and cannot be read
    }
  }

  return {
    element,
    loaded: loadedPromise,
    hasSelection: () => Boolean(state.selection),
    exportArea,
    reset,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      pointers.clear();
    }
  };
}
