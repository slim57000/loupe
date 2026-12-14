// Turn the English country names given by public data sources ("Germany", "en:united-states") into
// a country code, so the screen can show them in the language of the person. Pure, no DOM.

const ALIASES = {
  'united states of america': 'US', usa: 'US', 'u s a': 'US', uk: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB',
  'czech republic': 'CZ', 'russian federation': 'RU', 'republic of korea': 'KR', 'south korea': 'KR', holland: 'NL', 'the netherlands': 'NL',
  turkiye: 'TR', 'ivory coast': 'CI', burma: 'MM', 'republic of china': 'TW', 'people s republic of china': 'CN', 'viet nam': 'VN',
  'north macedonia': 'MK', macedonia: 'MK', 'swaziland': 'SZ'
};

// old codes that some devices still know: they must never win over the real country
const OLD_CODES = new Set(['AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'RH', 'SU', 'TP', 'UK', 'VD', 'YD', 'YU', 'ZR']);

let byName = null;

function normalize(text) {
  return String(text ?? '')
    .replace(/^[a-z]{2}:/i, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function build() {
  const map = new Map();
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (let a = 65; a <= 90; a += 1) {
      for (let b = 65; b <= 90; b += 1) {
        const code = String.fromCharCode(a, b);
        if (OLD_CODES.has(code)) continue;
        const name = names.of(code);
        if (name && name !== code && !map.has(normalize(name))) map.set(normalize(name), code);
      }
    }
  } catch {
    // no country names on this device: names are shown as they come
  }
  return map;
}

/** "Germany" -> "DE", "en:united-states" -> "US", "something odd" -> "" */
export function countryCodeFromName(text) {
  const key = normalize(text);
  if (!key) return '';
  if (ALIASES[key]) return ALIASES[key];
  if (!byName) byName = build();
  return byName.get(key) || '';
}
