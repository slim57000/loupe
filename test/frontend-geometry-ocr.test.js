const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const lib = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'lib', name)).href);

test('viewer: picture <-> view mapping round-trips for every rotation', async () => {
  const g = await lib('geometry.js');
  for (const rot of [0, 90, 180, 270]) {
    const view = { cw: 400, ch: 300, iw: 1000, ih: 500, rot, zoom: 2.5, panX: 30, panY: -20 };
    for (const [x, y] of [[0, 0], [500, 250], [999, 10], [123, 456]]) {
      const v = g.imageToView(view, x, y);
      const back = g.viewToImage(view, v.x, v.y);
      assert.ok(Math.abs(back.x - x) < 1e-6 && Math.abs(back.y - y) < 1e-6, `rot ${rot} (${x},${y})`);
    }
  }
});

test('viewer: whole picture fits at zoom 1 and the centre stays in the middle', async () => {
  const g = await lib('geometry.js');
  const view = { cw: 400, ch: 300, iw: 1000, ih: 500, rot: 0, zoom: 1, panX: 0, panY: 0 };
  assert.equal(g.fitScale(view), 0.4);
  const centre = g.imageToView(view, 500, 250);
  assert.deepEqual([centre.x, centre.y], [200, 150]);
  const turned = { ...view, rot: 90 };
  assert.equal(g.fitScale(turned), 0.3); // a turned picture is 500 wide and 1000 high
});

test('viewer: selection becomes a rectangle of the picture, clipped, and tiny ones are ignored', async () => {
  const g = await lib('geometry.js');
  const view = { cw: 400, ch: 300, iw: 1000, ih: 500, rot: 0, zoom: 1, panX: 0, panY: 0 };
  // the picture occupies x 0..400, y 50..250 in the view
  const rect = g.selectionToImageRect(view, { x1: 100, y1: 100, x2: 300, y2: 200 });
  assert.deepEqual(rect, { x: 250, y: 125, w: 500, h: 250 });
  const clipped = g.selectionToImageRect(view, { x1: -50, y1: 0, x2: 500, y2: 400 });
  assert.deepEqual(clipped, { x: 0, y: 0, w: 1000, h: 500 });
  assert.equal(g.selectionToImageRect(view, { x1: 10, y1: 100, x2: 12, y2: 101 }), null);
  // reversed corners give the same rectangle
  assert.deepEqual(g.selectionToImageRect(view, { x1: 300, y1: 200, x2: 100, y2: 100 }), rect);
});

test('viewer: selection works when the picture is rotated', async () => {
  const g = await lib('geometry.js');
  const view = { cw: 300, ch: 400, iw: 1000, ih: 500, rot: 90, zoom: 1, panX: 0, panY: 0 };
  const rect = g.selectionToImageRect(view, { x1: 0, y1: 0, x2: 300, y2: 400 });
  assert.ok(rect.w > 0 && rect.h > 0);
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= 1000 && rect.y + rect.h <= 500);
  const size = g.outputSize({ x: 0, y: 0, w: 600, h: 200 }, 90);
  assert.deepEqual([size.width, size.height], [200, 600]);
});

test('viewer: zoom stays in range, pan stays inside, zoom keeps the point under the finger', async () => {
  const g = await lib('geometry.js');
  const view = { cw: 400, ch: 300, iw: 1000, ih: 500, rot: 0, zoom: 1, panX: 0, panY: 0 };
  assert.equal(g.clampZoom(0.2), 1);
  assert.equal(g.clampZoom(99), g.MAX_ZOOM);
  const zoomed = g.zoomAround(view, 3, 100, 120);
  const before = g.viewToImage(view, 100, 120);
  const after = g.viewToImage(zoomed, 100, 120);
  assert.ok(Math.abs(before.x - after.x) < 1 && Math.abs(before.y - after.y) < 1);
  const far = g.clampPan({ ...zoomed, panX: 99999, panY: -99999 });
  const limit = (1000 * g.scaleOf(zoomed) - 400) / 2;
  assert.ok(Math.abs(far.panX - limit) < 1e-6);
  assert.deepEqual(g.clampPan({ ...view, panX: 50, panY: 50 }), { panX: 0, panY: 0 }); // fits: centred
});

test('viewer: output size is capped and small areas are enlarged for reading', async () => {
  const g = await lib('geometry.js');
  assert.deepEqual(g.outputSize({ w: 4000, h: 2000 }, 0, 2000), { width: 2000, height: 1000, factor: 0.5 });
  const small = g.outputSize({ w: 200, h: 100 }, 0, 2000, 800);
  assert.equal(small.width, 800);
  assert.equal(g.outputSize({ w: 10, h: 10 }, 0, 2000, 800).factor, 4); // never more than 4x
});

test('reader clean-up removes noise and keeps real words', async () => {
  const { cleanOcr, isPlausibleToken, sanitizeWords } = await lib('ocr-clean.js');
  assert.equal(isPlausibleToken('BRIGHTLY'), true);
  assert.equal(isPlausibleToken('250ml'), true);
  assert.equal(isPlausibleToken('©'), false);
  assert.equal(isPlausibleToken('|||'), false);
  assert.equal(isPlausibleToken('IIIII'), false);
  assert.equal(isPlausibleToken('a'), false);
  assert.equal(isPlausibleToken('aBcDeFgH'), false);
  const result = cleanOcr({
    text: 'BRIGHTLY Lunch Box\n~~ ,, ;; ||\n250 ml  — -- ##\nMade in Portugal',
    words: [
      { text: 'BRIGHTLY', confidence: 91 }, { text: 'Lunch', confidence: 88 }, { text: 'Box', confidence: 90 },
      { text: '250', confidence: 80 }, { text: 'ml', confidence: 77 },
      { text: 'Made', confidence: 93 }, { text: 'in', confidence: 90 }, { text: 'Portugal', confidence: 20 }
    ]
  });
  assert.equal(result.text, 'BRIGHTLY Lunch Box\n250 ml\nMade in');
  assert.deepEqual(result.words, ['BRIGHTLY', 'Lunch', 'Box', '250', 'ml', 'Made', 'in']);
  assert.deepEqual(cleanOcr(null), { text: '', words: [] });
  assert.deepEqual(cleanOcr({ text: '' }), { text: '', words: [] });
  assert.equal(cleanOcr({ text: 'Plain text only here' }).text, 'Plain text only here');
  assert.equal(sanitizeWords('  a   b \n\n\n\n c '), 'a b\n\nc');
  assert.equal(sanitizeWords('x'.repeat(3000)).length, 1000);
});

const tool = (name) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'tools', name)).href);

test('reader: a language file that never arrives gives "unavailable" after the delay, not a screen that waits for ever', async () => {
  const { createReader } = await tool('ocr.js');
  const reader = createReader({ loadTimeoutMs: 40, readTimeoutMs: 1000, loadLibrary: () => new Promise(() => {}) });
  const started = Date.now();
  await assert.rejects(reader.read({}), (error) => error.code === 'unavailable');
  assert.ok(Date.now() - started < 1000);
  await reader.dispose();
});

test('reader: a reading that never ends gives "timeout", and stopping frees the screen at once', async () => {
  const { createReader } = await tool('ocr.js');
  const fake = { createWorker: async () => ({ recognize: () => new Promise(() => {}), terminate: async () => {} }) };
  const slow = createReader({ loadTimeoutMs: 1000, readTimeoutMs: 40, loadLibrary: async () => fake });
  await assert.rejects(slow.read({}), (error) => error.code === 'timeout');
  await slow.dispose();
  const stopped = createReader({ loadTimeoutMs: 1000, readTimeoutMs: 5000, loadLibrary: async () => fake });
  const pending = stopped.read({});
  setTimeout(() => stopped.cancel?.(), 20);
  await assert.rejects(pending, (error) => error.code === 'cancelled');
  await stopped.dispose();
});

test('the image retry waits, then gives up after the planned tries', async () => {
  const { createRetry } = await lib('retry.js');
  const waits = [];
  let reloads = 0;
  const onError = createRetry({ reload: () => { reloads += 1; }, delays: [10, 20], wait: (fn, ms) => { waits.push(ms); fn(); } });
  assert.equal(onError(), true);
  assert.equal(onError(), true);
  assert.equal(onError(), false);
  assert.deepEqual(waits, [10, 20]);
  assert.equal(reloads, 2);
  const cancelled = createRetry({ reload: () => { reloads += 1; }, delays: [10], wait: (fn) => fn(), isCancelled: () => true });
  cancelled();
  assert.equal(reloads, 2, 'a picture that left the screen is not reloaded');
});
