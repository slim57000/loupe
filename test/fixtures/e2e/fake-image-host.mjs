#!/usr/bin/env node
/**
 * fake-image-host.mjs - serves FAKE pictures so that Loupe can be tested without any network.
 * Used by test/e2e/smoke.e2e.js (port 4030). No dependency, Node >= 18.
 *
 *   node test/fixtures/e2e/fake-image-host.mjs [port]     # default http://127.0.0.1:4030
 *
 * With the Loupe server (the host is only accepted when NODE_ENV=test):
 *   NODE_ENV=test PORT=3800 LOUPE_SEED_SNAPSHOT=test/fixtures/e2e/snapshot.json \
 *   LOUPE_TEST_IMAGE_HOST=127.0.0.1:4030 node proxy/server.js
 *
 * The PNG files are drawn on the fly with READABLE TEXT (enlarged 5x7 font, plain background and
 * a pattern), to test reading, zoom and cropping. The brand names are MADE UP (ZORVEX, KALMINA...):
 * no real picture, no person.
 *
 * Routes:
 *   /img/<id>.png                 picture of an object of the snapshot (for example /img/europol-c46012025.png)
 *   /img/free.png?text=ACME&sub=SPORT&w=640&h=480&bg=ffffff&fg=000000&pattern=tiles|stripes|plain
 *   /bad/not-an-image             text/html          (the relay must refuse: not an image)
 *   /bad/svg                      image/svg+xml      (the relay must refuse: no SVG)
 *   /bad/fake-png                 image/png with an HTML body (refused: wrong signature)
 *   /bad/huge.png                 valid PNG then 12 MB of zeros, no Content-Length (refused: > 10 MB)
 *   /bad/404                      404
 *   /slow.png?ms=3000             slow picture (tests slow loading)
 */
import http from 'node:http';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const FONT = {"A": [14, 17, 17, 31, 17, 17, 17], "B": [30, 17, 17, 30, 17, 17, 30], "C": [14, 17, 16, 16, 16, 17, 14], "D": [30, 17, 17, 17, 17, 17, 30], "E": [31, 16, 16, 30, 16, 16, 31], "F": [31, 16, 16, 30, 16, 16, 16], "G": [14, 17, 16, 23, 17, 17, 14], "H": [17, 17, 17, 31, 17, 17, 17], "I": [14, 4, 4, 4, 4, 4, 14], "J": [7, 2, 2, 2, 2, 18, 12], "K": [17, 18, 20, 24, 20, 18, 17], "L": [16, 16, 16, 16, 16, 16, 31], "M": [17, 27, 21, 21, 17, 17, 17], "N": [17, 25, 21, 19, 17, 17, 17], "O": [14, 17, 17, 17, 17, 17, 14], "P": [30, 17, 17, 30, 16, 16, 16], "Q": [14, 17, 17, 17, 21, 18, 13], "R": [30, 17, 17, 30, 20, 18, 17], "S": [15, 16, 16, 14, 1, 1, 30], "T": [31, 4, 4, 4, 4, 4, 4], "U": [17, 17, 17, 17, 17, 17, 14], "V": [17, 17, 17, 17, 17, 10, 4], "W": [17, 17, 17, 21, 21, 27, 17], "X": [17, 17, 10, 4, 10, 17, 17], "Y": [17, 17, 10, 4, 4, 4, 4], "Z": [31, 1, 2, 4, 8, 16, 31], "0": [14, 17, 19, 21, 25, 17, 14], "1": [4, 12, 4, 4, 4, 4, 14], "2": [14, 17, 1, 2, 4, 8, 31], "3": [14, 17, 1, 6, 1, 17, 14], "4": [2, 6, 10, 18, 31, 2, 2], "5": [31, 16, 30, 1, 1, 17, 14], "6": [6, 8, 16, 30, 17, 17, 14], "7": [31, 1, 2, 4, 8, 8, 8], "8": [14, 17, 17, 14, 17, 17, 14], "9": [14, 17, 17, 15, 1, 2, 12], " ": [0, 0, 0, 0, 0, 0, 0], "-": [0, 0, 0, 31, 0, 0, 0], ".": [0, 0, 0, 0, 0, 12, 12], ",": [0, 0, 0, 0, 12, 4, 8], ":": [0, 12, 12, 0, 12, 12, 0], "/": [1, 1, 2, 4, 8, 16, 16], "!": [4, 4, 4, 4, 4, 0, 4], "?": [14, 17, 1, 2, 4, 0, 4], "&": [12, 18, 20, 8, 21, 18, 13], "'": [4, 4, 8, 0, 0, 0, 0], "(": [2, 4, 8, 8, 8, 4, 2], ")": [8, 4, 2, 2, 2, 4, 8]};

// ---------------------------------------------------------------- PNG

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function encodePng(width, height, rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // profondeur
  header[9] = 2; // RGB
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// ---------------------------------------------------------------- dessin

function hex(value, fallback) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value || ''));
  const text = match ? match[1] : fallback;
  return [parseInt(text.slice(0, 2), 16), parseInt(text.slice(2, 4), 16), parseInt(text.slice(4, 6), 16)];
}

// Chaque glyphe 5x7 est agrandi par interpolation bilinéaire puis seuillé : les angles
// s'arrondissent et les diagonales deviennent lisses (un OCR lit bien mieux que des gros pixels carrés).
function glyphInk(rows, u, v) {
  const at = (col, row) => (col < 0 || col > 4 || row < 0 || row > 6 ? 0 : (rows[row] >> (4 - col)) & 1);
  const c0 = Math.floor(u);
  const r0 = Math.floor(v);
  const fu = u - c0;
  const fv = v - r0;
  return (at(c0, r0) * (1 - fu) + at(c0 + 1, r0) * fu) * (1 - fv) + (at(c0, r0 + 1) * (1 - fu) + at(c0 + 1, r0 + 1) * fu) * fv;
}

function drawText(canvas, width, text, scale, centerX, top, color) {
  const chars = [...String(text).toUpperCase()];
  const cell = 6 * scale; // 5 colonnes + 1 d'espacement
  const total = chars.length * cell - scale;
  let x = Math.round(centerX - total / 2);
  for (const char of chars) {
    const rows = FONT[char] || FONT['?'];
    for (let dy = 0; dy < 7 * scale; dy += 1) {
      for (let dx = 0; dx < 5 * scale; dx += 1) {
        if (glyphInk(rows, (dx + 0.5) / scale - 0.5, (dy + 0.5) / scale - 0.5) < 0.5) continue;
        const px = x + dx;
        const py = top + dy;
        if (px < 0 || px >= width) continue;
        const index = (py * width + px) * 3;
        if (index < 0 || index + 2 >= canvas.length) continue;
        canvas[index] = color[0];
        canvas[index + 1] = color[1];
        canvas[index + 2] = color[2];
      }
    }
    x += cell;
  }
}

// Léger flou 3x3 : bords adoucis comme une vraie photo, texte toujours lisible.
function blur(canvas, width, height) {
  const out = Buffer.from(canvas);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += canvas[((y + dy) * width + x + dx) * 3 + c];
        out[(y * width + x) * 3 + c] = Math.round(sum / 9);
      }
    }
  }
  return out;
}

export function renderImage({ width = 640, height = 480, bg = 'f4efe6', fg = '1a1a1a', pattern = 'plain', lines = [] }) {
  const background = hex(bg, 'f4efe6');
  const foreground = hex(fg, '1a1a1a');
  const canvas = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let shade = 0;
      if (pattern === 'tiles') shade = (x % 80 < 3 || y % 80 < 3) ? -50 : ((Math.floor(x / 80) + Math.floor(y / 80)) % 2 ? 8 : 0);
      else if (pattern === 'stripes') shade = Math.floor((x + y) / 24) % 2 ? -14 : 0;
      const index = (y * width + x) * 3;
      for (let c = 0; c < 3; c += 1) canvas[index + c] = Math.max(0, Math.min(255, background[c] + shade));
    }
  }
  const sizes = lines.map((line) => line.scale || 6);
  const heights = sizes.map((scale) => 7 * scale);
  const gap = 24;
  const total = heights.reduce((a, b) => a + b, 0) + gap * Math.max(0, lines.length - 1);
  let top = Math.round((height - total) / 2);
  lines.forEach((line, index) => {
    // Plaque claire derrière le texte quand le motif est chargé : lisibilité garantie.
    if (pattern !== 'plain') {
      const plateWidth = Math.min(width - 20, ([...line.text].length * 6 * sizes[index]) + 40);
      const left = Math.round((width - plateWidth) / 2);
      for (let y = top - 12; y < top + heights[index] + 12; y += 1) {
        for (let x = left; x < left + plateWidth; x += 1) {
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          const at = (y * width + x) * 3;
          canvas[at] = 250; canvas[at + 1] = 250; canvas[at + 2] = 250;
        }
      }
    }
    drawText(canvas, width, line.text, sizes[index], width / 2, top, foreground);
    top += heights[index] + gap;
  });
  return encodePng(width, height, blur(canvas, width, height));
}

// ---------------------------------------------------------------- catalogue des objets du snapshot

const CATALOG = {
  'europol-c46012025': { pattern: 'tiles', bg: 'cfe3e8', lines: [{ text: 'CASA BELLA', scale: 8 }, { text: 'TILES 30X30', scale: 5 }] },
  'europol-c45012025': { pattern: 'plain', bg: 'e8e0f0', lines: [{ text: 'KALMINA', scale: 10 }, { text: 'SPORT CLUB', scale: 5 }] },
  'europol-c24012025': { pattern: 'stripes', bg: 'f3dede', lines: [{ text: 'ROSEMARY', scale: 8 }, { text: 'BLOUSES', scale: 6 }] },
  'europol-c12012025': { pattern: 'plain', bg: 'e3ecd9', lines: [{ text: 'NORDLICHT', scale: 8 }, { text: 'EST. 1987', scale: 5 }] },
  'europol-c59012024': { pattern: 'plain', bg: 'f6f1d4', lines: [{ text: 'ZORVEX', scale: 12 }, { text: 'SPORT', scale: 6 }] },
  'europol-c35012025': { pattern: 'plain', bg: 'ffffff', lines: [{ text: 'MIRANDO', scale: 10 }, { text: 'CAFE & BAR', scale: 5 }] },
  'europol-c34012025': { pattern: 'stripes', bg: 'dfe7f5', lines: [{ text: 'OCEAN KIDS', scale: 8 }, { text: 'SIZE 10-12', scale: 5 }] },
  'europol-c20012025': { pattern: 'plain', bg: 'f5e6c8', lines: [{ text: 'TREVISO', scale: 10 }, { text: 'PIZZA', scale: 8 }] },
  'europol-c18012025': { pattern: 'plain', bg: 'd8eadd', lines: [{ text: 'VELORA', scale: 10 }, { text: 'FITNESS', scale: 6 }] },
  'europol-c56012024': { pattern: 'plain', bg: 'f0f0f0', lines: [{ text: 'DELTAMAX', scale: 10 }, { text: 'TOOLS', scale: 6 }] },
  'dhs-27-0003': { pattern: 'plain', bg: 'dbe6f1', lines: [{ text: 'PALM COURT', scale: 8 }, { text: 'APARTMENTS', scale: 6 }, { text: 'BLDG 4', scale: 5 }] },
  'dhs-27-0002': { pattern: 'stripes', bg: 'f1e0e8', lines: [{ text: 'SOFTNEST', scale: 9 }, { text: '100% COTTON', scale: 5 }] },
  'dhs-25-0003': { pattern: 'plain', bg: 'c9d8f0', lines: [{ text: 'TAPESTRY', scale: 9 }, { text: 'AZURE WAVE', scale: 6 }] },
  'dhs-25-0006': { pattern: 'plain', bg: 'f6dfc4', lines: [{ text: 'MONKEY BALL', scale: 7 }, { text: 'JUNGLE FUN', scale: 6 }] },
  'dhs-25-0007': { pattern: 'plain', bg: 'efe9dc', lines: [{ text: 'SUNSET BAY', scale: 8 }, { text: 'PAINTING 24X36', scale: 4 }] },
  'dhs-25-0008': { pattern: 'tiles', bg: 'e4f0f0', lines: [{ text: 'HOTEL SAKURA', scale: 7 }, { text: 'TILES 2010', scale: 5 }] },
  'dhs-25-0009': { pattern: 'stripes', bg: 'e8f0e0', lines: [{ text: 'TIDEWATER', scale: 9 }, { text: 'SHIRT AND BLANKET', scale: 4 }] },
  'dhs-25-0010': { pattern: 'plain', bg: 'f2e4e4', lines: [{ text: 'ROOM 12', scale: 10 }, { text: 'WALL ART', scale: 6 }] }
};

function freeImage(query) {
  const text = query.get('text') || 'LOUPE TEST';
  const sub = query.get('sub');
  const width = Math.max(120, Math.min(1600, Number(query.get('w')) || 640));
  const height = Math.max(120, Math.min(1200, Number(query.get('h')) || 480));
  const scale = Math.max(2, Math.min(14, Math.floor(width / (6 * Math.max(4, [...text].length)))));
  const lines = [{ text, scale }];
  if (sub) lines.push({ text: sub, scale: Math.max(2, Math.floor(scale / 2)) });
  return renderImage({ width, height, bg: query.get('bg') || 'f4efe6', fg: query.get('fg') || '1a1a1a', pattern: query.get('pattern') || 'plain', lines });
}

// ---------------------------------------------------------------- serveur

const cache = new Map();
function catalogImage(id) {
  if (!cache.has(id)) cache.set(id, renderImage({ width: 640, height: 480, ...CATALOG[id] }));
  return cache.get(id);
}

export function startFakeImageHost({ port = 4030, host = '127.0.0.1' } = {}) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...extra });
      res.end(body);
    };
    const imageName = /^\/img\/([a-z0-9-]+)\.png$/.exec(url.pathname)?.[1];
    if (url.pathname === '/') {
      const links = Object.keys(CATALOG).map((id) => `<li><a href="/img/${id}.png">${id}</a></li>`).join('');
      return send(200, 'text/html; charset=utf-8', `<!doctype html><title>fake images</title><h1>Fake image host</h1><ul>${links}</ul>`);
    }
    if (imageName === 'free') return send(200, 'image/png', freeImage(url.searchParams));
    if (imageName && CATALOG[imageName]) return send(200, 'image/png', catalogImage(imageName));
    if (url.pathname === '/slow.png') {
      await new Promise((resolve) => setTimeout(resolve, Math.min(15000, Number(url.searchParams.get('ms')) || 3000)));
      return send(200, 'image/png', catalogImage('europol-c46012025'));
    }
    if (url.pathname === '/bad/not-an-image') return send(200, 'text/html; charset=utf-8', '<h1>not an image</h1>');
    if (url.pathname === '/bad/svg') return send(200, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
    if (url.pathname === '/bad/fake-png') return send(200, 'image/png', '<html>pretending to be a png</html>');
    if (url.pathname === '/bad/huge.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.write(catalogImage('europol-c46012025').subarray(0, 64));
      let sent = 0;
      const block = Buffer.alloc(64 * 1024);
      const pump = () => {
        while (sent < 12 * 1024 * 1024) {
          sent += block.length;
          if (!res.write(block)) return res.once('drain', pump);
        }
        return res.end();
      };
      req.on('close', () => { sent = Infinity; });
      return pump();
    }
    if (url.pathname === '/bad/404') return send(404, 'text/plain', 'not found');
    return send(404, 'text/plain', 'not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.argv[2]) || 4030;
  const server = await startFakeImageHost({ port });
  console.log(`Fake image host on http://127.0.0.1:${server.address().port}/  (Ctrl+C pour arrêter)`);
}
