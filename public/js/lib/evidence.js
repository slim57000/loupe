// Evidence rules. Pure functions, no DOM: tested with node:test.
//
// Contract (docs/ARCHITECTURE.md): a report is ready when there are at least
// two leads at level "exact" on two DIFFERENT registrable domains.
// "Nothing found" is a valid way to finish a sheet.

export const LEVELS = ['exact', 'brand', 'similar', 'unsure'];

// Public suffixes made of two labels (the registrable domain then has three).
const MULTI_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'org.nz', 'net.nz', 'govt.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'com.hk', 'org.hk', 'com.tw', 'org.tw', 'com.sg', 'edu.sg',
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in',
  'co.za', 'org.za', 'net.za',
  'com.br', 'net.br', 'org.br', 'com.ar', 'com.mx', 'org.mx', 'com.co', 'com.pe', 'com.ve', 'com.uy', 'com.ec',
  'com.tr', 'net.tr', 'org.tr', 'com.ua', 'com.pl', 'net.pl', 'org.pl', 'com.pt', 'com.es', 'org.es', 'nom.es',
  'com.gr', 'com.ro', 'com.ru', 'com.my', 'com.ph', 'com.vn', 'co.id', 'or.id', 'co.th', 'in.th', 'co.il', 'org.il',
  'com.eg', 'com.sa', 'com.ng', 'co.ke', 'co.ug', 'co.tz', 'com.pk', 'com.bd', 'com.lk', 'com.np', 'com.de',
  'co.at', 'or.at', 'co.hu', 'com.be'
]);

// Hosting platforms where every subdomain belongs to a different owner.
const PRIVATE_SUFFIXES = [
  'myshopify.com', 'blogspot.com', 'blogspot.co.uk', 'blogspot.fr', 'blogspot.de', 'wordpress.com', 'wixsite.com',
  'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'herokuapp.com', 'tumblr.com', 'weebly.com',
  'squarespace.com', 'webflow.io', 'web.app', 'firebaseapp.com', 'appspot.com', 'azurewebsites.net', 'bigcartel.com',
  'storenvy.com', 'myspreadshop.com', 'carrd.co', 'jimdofree.com', 'jimdosite.com', 'sites.google.com', 'neocities.org',
  'glitch.me', 'repl.co', 'mystrikingly.com', 'myportfolio.com'
];

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function cleanHost(input) {
  return String(input || '').trim().toLowerCase().replace(/\.$/, '');
}

/** Host name of a URL string, or '' when it cannot be parsed. */
export function hostOf(url) {
  try {
    return cleanHost(new URL(url).hostname);
  } catch {
    return '';
  }
}

function privateSuffixOf(host) {
  return PRIVATE_SUFFIXES.find((suffix) => host === suffix || host.endsWith(`.${suffix}`)) || null;
}

/**
 * Registrable domain ("example.co.uk" for "shop.example.co.uk"). Takes a host name.
 * Hosting platforms (myshopify.com, blogspot.com...) keep one label more.
 */
export function registrableDomain(hostname) {
  const host = cleanHost(hostname);
  if (!host) return '';
  if (host.includes(':') || IPV4.test(host)) return host; // IP addresses stay as they are
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2 && !MULTI_SUFFIXES.has(labels.join('.'))) return labels.join('.');
  const privateSuffix = privateSuffixOf(host);
  if (privateSuffix) {
    if (host === privateSuffix) return host;
    const rest = host.slice(0, -(privateSuffix.length + 1)).split('.');
    return `${rest[rest.length - 1]}.${privateSuffix}`;
  }
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_SUFFIXES.has(lastTwo) && labels.length >= 3) return labels.slice(-3).join('.');
  return lastTwo;
}

/** Same as registrableDomain but starting from a full URL. */
export function domainOfUrl(url) {
  return registrableDomain(hostOf(url));
}

/**
 * "Shop name" of a host: amazon.de and amazon.fr both give "amazon".
 * Used only to warn when two sources look like the same shop; the readiness
 * rule itself follows the contract (different registrable domains).
 */
export function siteName(hostname) {
  const domain = registrableDomain(hostname);
  if (!domain) return '';
  if (privateSuffixOf(domain)) return domain;
  return domain.split('.')[0];
}

function validLevel(level) {
  return LEVELS.includes(level) ? level : 'unsure';
}

/**
 * Evaluate a list of leads ({ url, level }).
 * ready === at least two "exact" leads on two different registrable domains.
 */
export function evaluate(leads) {
  const list = Array.isArray(leads) ? leads : [];
  const exact = list.filter((lead) => validLevel(lead?.level) === 'exact' && lead?.url);
  const exactDomains = [...new Set(exact.map((lead) => domainOfUrl(lead.url)).filter(Boolean))];
  const ready = exactDomains.length >= 2;
  const sites = [...new Set(exactDomains.map((domain) => siteName(domain)))];
  return {
    ready,
    total: list.length,
    exactCount: exact.length,
    exactDomains,
    domainsMissing: Math.max(0, 2 - exactDomains.length),
    // true when the sources are ready but look like one shop in several countries
    sameShopWarning: ready && sites.length < 2,
    byLevel: LEVELS.reduce((acc, level) => {
      acc[level] = list.filter((lead) => validLevel(lead?.level) === level).length;
      return acc;
    }, {})
  };
}

export function isReady(leads) {
  return evaluate(leads).ready;
}

/**
 * Suggest what to try next. Returns idea identifiers (translated by the interface),
 * most useful first, never more than three.
 */
export function nextIdeas(work) {
  const w = work || {};
  const leads = Array.isArray(w.leads) ? w.leads : [];
  const result = evaluate(leads);
  const ideas = [];
  const add = (id) => { if (!ideas.includes(id)) ideas.push(id); };

  if (result.exactCount === 0 && leads.length === 0) {
    add('wholePicture');
    if (!String(w.words || '').trim()) add('readWords');
    add('area');
  } else if (result.exactCount === 0) {
    add('betterMatch');
    if (!String(w.words || '').trim()) add('readWords');
    add('area');
  } else if (result.exactCount === 1) {
    add('otherWebsite');
    add('otherCountry');
  } else if (!result.ready) {
    // two exact leads, but on the same domain
    add('otherWebsite');
    add('otherCountry');
  }
  if (!String(w.brand || '').trim() && w.kind !== 'place') add('brand');
  if (w.kind === 'place') add('map');
  if (!result.ready) add('zoomDetail');
  return ideas.slice(0, 3);
}
