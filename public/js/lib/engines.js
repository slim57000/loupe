// Search engine addresses. Pure functions, no DOM.
// Every engine is opened by the volunteer, in their own browser, one window at a time.

const enc = encodeURIComponent;

/** Engines that can look at a whole picture from its public address. */
export const IMAGE_ENGINES = [
  { id: 'lens', name: 'Google Lens', byUrl: (imageUrl) => `https://lens.google.com/uploadbyurl?url=${enc(imageUrl)}`, pasteUrl: 'https://lens.google.com/' },
  { id: 'bing', name: 'Bing', byUrl: (imageUrl) => `https://www.bing.com/images/searchbyimage?FORM=IRSBIQ&cbir=sbi&imgurl=${enc(imageUrl)}`, pasteUrl: 'https://www.bing.com/visualsearch' },
  { id: 'yandex', name: 'Yandex', byUrl: (imageUrl) => `https://yandex.com/images/search?rpt=imageview&url=${enc(imageUrl)}`, pasteUrl: 'https://yandex.com/images/' },
  { id: 'tineye', name: 'TinEye', byUrl: (imageUrl) => `https://tineye.com/search?url=${enc(imageUrl)}`, pasteUrl: 'https://tineye.com/' }
];

/** Engines for words. */
export const TEXT_ENGINES = [
  { id: 'google', name: 'Google', url: (q) => `https://www.google.com/search?q=${enc(q)}` },
  { id: 'bing', name: 'Bing', url: (q) => `https://www.bing.com/search?q=${enc(q)}` },
  { id: 'images', name: 'Google Images', url: (q) => `https://www.google.com/search?tbm=isch&q=${enc(q)}` }
];

/** Map services for places. */
export const MAP_ENGINES = [
  { id: 'gmaps', name: 'Google Maps', url: (q) => `https://www.google.com/maps/search/?api=1&query=${enc(q)}` },
  { id: 'osm', name: 'OpenStreetMap', url: (q) => `https://www.openstreetmap.org/search?query=${enc(q)}` }
];

function isPublicHttps(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !!parsed.hostname;
  } catch {
    return false;
  }
}

/** One link per engine for the whole picture. Empty when the picture has no public address. */
export function imageSearchLinks(imageUrl) {
  if (!isPublicHttps(imageUrl)) return [];
  return IMAGE_ENGINES.map((engine) => ({ id: engine.id, name: engine.name, url: engine.byUrl(imageUrl) }));
}

/** Links to open an engine home page to paste a copied area into. */
export function areaSearchLinks() {
  return IMAGE_ENGINES.map((engine) => ({ id: engine.id, name: engine.name, url: engine.pasteUrl }));
}

function cleanQuery(query) {
  return String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function textSearchLinks(query) {
  const q = cleanQuery(query);
  if (!q) return [];
  return TEXT_ENGINES.map((engine) => ({ id: engine.id, name: engine.name, url: engine.url(q) }));
}

export function mapSearchLinks(query) {
  const q = cleanQuery(query);
  if (!q) return [];
  return MAP_ENGINES.map((engine) => ({ id: engine.id, name: engine.name, url: engine.url(q) }));
}
