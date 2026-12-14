// Shops by country. Pure functions, no DOM.
// Each shop has a search address with the query encoded for that shop.

const enc = encodeURIComponent;
const plus = (q) => enc(q).replace(/%20/g, '+');
const joined = (q, separator) => q.trim().split(/\s+/).map(enc).join(separator);
const slug = (q) => joined(q, '-');

const SHOPS = {
  amazon: (tld) => ({ id: `amazon-${tld}`, name: 'Amazon', url: (q) => `https://www.amazon.${tld}/s?k=${plus(q)}` }),
  ebay: (tld) => ({ id: `ebay-${tld}`, name: 'eBay', url: (q) => `https://www.ebay.${tld}/sch/i.html?_nkw=${plus(q)}` }),
  etsy: () => ({ id: 'etsy', name: 'Etsy', url: (q) => `https://www.etsy.com/search?q=${plus(q)}` }),
  aliexpress: () => ({ id: 'aliexpress', name: 'AliExpress', url: (q) => `https://www.aliexpress.com/wholesale?SearchText=${plus(q)}` }),
  vinted: (tld) => ({ id: `vinted-${tld}`, name: 'Vinted', url: (q) => `https://www.vinted.${tld}/catalog?search_text=${plus(q)}` })
};

const walmartUs = { id: 'walmart-us', name: 'Walmart', url: (q) => `https://www.walmart.com/search?q=${plus(q)}` };
const walmartCa = { id: 'walmart-ca', name: 'Walmart', url: (q) => `https://www.walmart.ca/search?q=${plus(q)}` };

export const COUNTRY_SHOPS = {
  US: [SHOPS.amazon('com'), SHOPS.ebay('com'), walmartUs, SHOPS.etsy(), SHOPS.aliexpress()],
  CA: [SHOPS.amazon('ca'), SHOPS.ebay('ca'), walmartCa, SHOPS.etsy(), SHOPS.aliexpress()],
  MX: [
    SHOPS.amazon('com.mx'),
    { id: 'mercadolibre-mx', name: 'Mercado Libre', url: (q) => `https://listado.mercadolibre.com.mx/${slug(q)}` },
    SHOPS.ebay('com.mx'), SHOPS.etsy(), SHOPS.aliexpress()
  ],
  GB: [
    SHOPS.amazon('co.uk'), SHOPS.ebay('co.uk'), SHOPS.vinted('co.uk'), SHOPS.etsy(), SHOPS.aliexpress(),
    { id: 'zalando-gb', name: 'Zalando', kind: 'clothing', url: (q) => `https://www.zalando.co.uk/catalogue/?q=${plus(q)}` }
  ],
  FR: [
    SHOPS.amazon('fr'), SHOPS.ebay('fr'),
    { id: 'leboncoin', name: 'Leboncoin', url: (q) => `https://www.leboncoin.fr/recherche?text=${plus(q)}` },
    SHOPS.vinted('fr'), SHOPS.etsy(), SHOPS.aliexpress(),
    { id: 'zalando-fr', name: 'Zalando', kind: 'clothing', url: (q) => `https://www.zalando.fr/catalogue/?q=${plus(q)}` }
  ],
  DE: [
    SHOPS.amazon('de'), SHOPS.ebay('de'),
    { id: 'kleinanzeigen', name: 'Kleinanzeigen', url: (q) => `https://www.kleinanzeigen.de/s-suchanfrage.html?keywords=${plus(q)}` },
    SHOPS.vinted('de'), SHOPS.etsy(), SHOPS.aliexpress(),
    { id: 'zalando-de', name: 'Zalando', kind: 'clothing', url: (q) => `https://www.zalando.de/catalog/?q=${plus(q)}` }
  ],
  NL: [
    SHOPS.amazon('nl'),
    { id: 'bol-nl', name: 'bol', url: (q) => `https://www.bol.com/nl/nl/s/?searchtext=${plus(q)}` },
    { id: 'marktplaats', name: 'Marktplaats', url: (q) => `https://www.marktplaats.nl/q/${joined(q, '+')}/` },
    SHOPS.ebay('nl'), SHOPS.vinted('nl'), SHOPS.aliexpress()
  ],
  BE: [
    SHOPS.amazon('com.be'),
    { id: 'bol-be', name: 'bol', url: (q) => `https://www.bol.com/be/nl/s/?searchtext=${plus(q)}` },
    { id: '2dehands', name: '2dehands', url: (q) => `https://www.2dehands.be/q/${joined(q, '+')}/` },
    SHOPS.ebay('be'), SHOPS.vinted('be'), SHOPS.aliexpress()
  ],
  ES: [
    SHOPS.amazon('es'), SHOPS.ebay('es'),
    { id: 'wallapop', name: 'Wallapop', url: (q) => `https://es.wallapop.com/app/search?keywords=${plus(q)}` },
    SHOPS.vinted('es'), SHOPS.etsy(), SHOPS.aliexpress()
  ],
  IT: [
    SHOPS.amazon('it'), SHOPS.ebay('it'),
    { id: 'subito', name: 'Subito', url: (q) => `https://www.subito.it/annunci-italia/vendita/usato/?q=${plus(q)}` },
    SHOPS.vinted('it'), SHOPS.etsy(), SHOPS.aliexpress()
  ],
  PL: [
    { id: 'allegro', name: 'Allegro', url: (q) => `https://allegro.pl/listing?string=${plus(q)}` },
    { id: 'olx-pl', name: 'OLX', url: (q) => `https://www.olx.pl/oferty/q-${slug(q)}/` },
    SHOPS.amazon('pl'), SHOPS.ebay('pl'), SHOPS.vinted('pl'), SHOPS.aliexpress()
  ],
  AU: [SHOPS.amazon('com.au'), SHOPS.ebay('com.au'), SHOPS.etsy(), SHOPS.aliexpress()],
  XX: [SHOPS.amazon('com'), SHOPS.ebay('com'), SHOPS.etsy(), SHOPS.aliexpress()]
};

/** Country codes we know shops for, "worldwide" last. */
export const SHOP_COUNTRIES = Object.keys(COUNTRY_SHOPS).filter((code) => code !== 'XX').concat('XX');

const LANGUAGE_COUNTRY = { fr: 'FR', es: 'ES', de: 'DE', nl: 'NL', it: 'IT', pl: 'PL' };

/**
 * Pick a starting country from the browser's languages (["en-US", "fr"] -> "US").
 * Falls back to the language's main country, then to worldwide ("XX").
 */
export function defaultShopCountry(languages) {
  const list = Array.isArray(languages) ? languages : [];
  for (const tag of list) {
    const region = String(tag || '').split(/[-_]/)[1];
    if (region && COUNTRY_SHOPS[region.toUpperCase()]) return region.toUpperCase();
  }
  for (const tag of list) {
    const base = String(tag || '').split(/[-_]/)[0].toLowerCase();
    if (LANGUAGE_COUNTRY[base]) return LANGUAGE_COUNTRY[base];
  }
  return list.length && /^en/i.test(String(list[0])) ? 'US' : 'XX';
}

/** Shop links for a country and a short search. Clothing-only shops are kept for clothing. */
export function shopLinks(country, query, kind) {
  const q = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q) return [];
  const code = COUNTRY_SHOPS[String(country || '').toUpperCase()] ? String(country).toUpperCase() : 'XX';
  return COUNTRY_SHOPS[code]
    .filter((shop) => !shop.kind || shop.kind === kind)
    .map((shop) => ({ id: shop.id, name: shop.name, url: shop.url(q) }));
}

/** Countries a person can pick for "where it is sold" (codes only; names come from the browser). */
export const ALL_COUNTRIES = [
  'US', 'CA', 'MX', 'GB', 'IE', 'FR', 'BE', 'NL', 'LU', 'DE', 'AT', 'CH', 'ES', 'PT', 'IT', 'PL', 'CZ', 'SK', 'HU', 'RO', 'BG',
  'GR', 'SE', 'NO', 'DK', 'FI', 'EE', 'LV', 'LT', 'HR', 'SI', 'TR', 'UA', 'RU', 'AU', 'NZ', 'JP', 'KR', 'CN', 'HK', 'IN', 'SG',
  'AE', 'SA', 'IL', 'EG', 'ZA', 'NG', 'KE', 'BR', 'AR', 'CL', 'CO', 'PE'
];
