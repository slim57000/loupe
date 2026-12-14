// Evidence rules. Pure functions, no DOM: tested with node:test.
//
// A report is ready when there are at least two leads at level "exact" on two DIFFERENT sites.
// A "site" is a shop or a website, whatever its country or its other names: amazon.com and amazon.co.uk
// are ONE site, so are www.example.com and shop.example.com, fb.com and facebook.com, youtu.be and
// youtube.com (this is stricter than "two registrable domains", which stays true as well).
// "Nothing found" is a valid way to finish a sheet.

export const LEVELS = ['exact', 'brand', 'similar', 'unsure'];

// Public suffixes made of two labels (the registrable domain then has three). The list is not complete:
// a suffix that is missing only makes two sites look like one (never the opposite), which is the safe way.
const MULTI_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
  'co.nz', 'org.nz', 'net.nz', 'govt.nz', 'ac.nz', 'school.nz', 'geek.nz', 'gen.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp', 'ed.jp', 'gr.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr', 'ac.kr', 're.kr',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'org.hk', 'net.hk', 'edu.hk', 'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'com.sg', 'edu.sg', 'org.sg', 'net.sg', 'gov.sg',
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'gov.in',
  'co.za', 'org.za', 'net.za', 'web.za',
  'com.br', 'net.br', 'org.br', 'edu.br', 'gov.br',
  'com.ar', 'net.ar', 'org.ar', 'gob.ar', 'com.mx', 'org.mx', 'net.mx', 'gob.mx', 'edu.mx',
  'com.co', 'net.co', 'org.co', 'edu.co', 'com.pe', 'org.pe', 'net.pe', 'com.ve', 'co.ve', 'com.uy', 'com.ec', 'com.py', 'com.bo',
  'com.pa', 'co.cr', 'ac.cr', 'go.cr', 'com.do', 'org.do', 'com.gt', 'com.hn', 'com.sv', 'com.ni', 'com.cu', 'com.pr', 'com.jm',
  'com.tr', 'net.tr', 'org.tr', 'gen.tr', 'web.tr', 'com.ua', 'org.ua', 'net.ua', 'in.ua',
  'com.pl', 'net.pl', 'org.pl', 'com.pt', 'com.es', 'org.es', 'nom.es', 'com.gr', 'com.ro', 'com.ru', 'com.hr', 'com.mt', 'com.lv',
  'com.ee', 'com.cy', 'org.cy', 'net.cy', 'co.rs', 'org.rs', 'com.ba', 'com.mk', 'com.al', 'com.by', 'com.az', 'com.am', 'com.ge',
  'com.kz', 'co.uz',
  'com.my', 'net.my', 'org.my', 'edu.my', 'com.ph', 'org.ph', 'net.ph', 'com.vn', 'net.vn', 'co.id', 'or.id', 'ac.id', 'web.id', 'my.id',
  'co.th', 'in.th', 'ac.th', 'or.th', 'go.th', 'co.il', 'org.il', 'ac.il', 'gov.il',
  'com.eg', 'edu.eg', 'gov.eg', 'com.sa', 'co.ae', 'net.ae', 'org.ae', 'ac.ae', 'gov.ae', 'com.qa', 'com.kw', 'com.bh', 'com.om',
  'com.jo', 'com.lb', 'com.iq', 'com.dz', 'com.tn', 'co.ma', 'ac.ma', 'com.ly', 'co.ir', 'ac.ir',
  'com.ng', 'org.ng', 'net.ng', 'co.ke', 'or.ke', 'ac.ke', 'co.ug', 'co.tz', 'co.zm', 'co.zw', 'com.gh', 'com.et', 'com.na', 'com.mu',
  'com.pk', 'org.pk', 'net.pk', 'edu.pk', 'gov.pk', 'com.bd', 'net.bd', 'org.bd', 'com.lk', 'com.np', 'com.mm', 'com.kh', 'com.bn',
  'com.mv', 'com.mo', 'com.fj', 'co.tt',
  'com.de', 'co.at', 'or.at', 'ac.at', 'gv.at', 'co.hu', 'com.be'
]);

// Hosting platforms where every subdomain belongs to a different owner.
const PRIVATE_SUFFIXES = [
  'myshopify.com', 'blogspot.com', 'blogspot.co.uk', 'blogspot.fr', 'blogspot.de', 'wordpress.com', 'wixsite.com',
  'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'herokuapp.com', 'tumblr.com', 'weebly.com',
  'squarespace.com', 'webflow.io', 'web.app', 'firebaseapp.com', 'appspot.com', 'azurewebsites.net', 'bigcartel.com',
  'storenvy.com', 'myspreadshop.com', 'carrd.co', 'jimdofree.com', 'jimdosite.com', 'sites.google.com', 'neocities.org',
  'glitch.me', 'repl.co', 'mystrikingly.com', 'myportfolio.com'
];

// Blogger answers on a different ending in every country: "a.blogspot.co.uk" and "a.blogspot.com" are the same blog.
const BLOGSPOT = /^(?:.+\.)?([^.]+)\.blogspot\.((?:com?\.)?[a-z]{2,3})$/;

// One shop or network, several names: its short address, its other country-less name, the host of its pictures.
// The key is the first label of the registrable domain, the value is the name of the site.
// Not complete (a missing alias only makes two sites look different), so it is easy to add to.
const SITE_ALIASES = {
  // Amazon
  amzn: 'amazon', 'ssl-images-amazon': 'amazon', 'images-amazon': 'amazon', 'media-amazon': 'amazon', 'amazon-adsystem': 'amazon',
  // eBay and its small ads site
  // (Kleinanzeigen was "eBay Kleinanzeigen": the old name and the new one are the same site, counted with eBay to be safe)
  ebayimg: 'ebay', ebaystatic: 'ebay', 'ebay-kleinanzeigen': 'ebay', kleinanzeigen: 'ebay', ebaycdn: 'ebay',
  // other shops and their picture hosts
  etsystatic: 'etsy', alicdn: 'aliexpress', 'aliexpress-media': 'aliexpress', walmartimages: 'walmart',
  ltwebstatic: 'shein', kwcdn: 'temu', pinimg: 'pinterest', mercadolivre: 'mercadolibre', mlstatic: 'mercadolibre',
  allegroimg: 'allegro', olxcdn: 'olx',
  // social networks and video
  fb: 'facebook', fbcdn: 'facebook', youtu: 'youtube', 'youtube-nocookie': 'youtube', ytimg: 'youtube', twimg: 'twitter',
  x: 'twitter', cdninstagram: 'instagram', instagr: 'instagram', redd: 'reddit', redditmedia: 'reddit', redditstatic: 'reddit'
};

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
  const blog = BLOGSPOT.exec(host);
  if (blog) return `${blog[1]}.blogspot.${blog[2]}`;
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
 * "Site" of a host: the name of the shop or website without its country ending or its sub-domains.
 * amazon.com, www.amazon.co.uk and smile.amazon.de all give "amazon". Hosting platforms
 * (myshopify.com, blogspot.com...) keep the owner's name: shop-a.myshopify.com is its own site.
 */
export function siteName(hostname) {
  const domain = registrableDomain(hostname);
  if (!domain) return '';
  const blog = BLOGSPOT.exec(domain);
  if (blog) return `${blog[1]}.blogspot.com`;
  if (privateSuffixOf(domain)) return domain;
  if (IPV4.test(domain) || domain.includes(':')) return domain;
  const name = domain.split('.')[0];
  return SITE_ALIASES[name] || name;
}

/**
 * A key that is the same for the same page written in slightly different ways:
 * www or no www, a trailing slash, upper case in the host, a different order of the parameters.
 */
export function leadKey(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^(www|m)\./, '').replace(/\.$/, '');
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    const params = [...parsed.searchParams.entries()].map(([key, value]) => `${key}=${value}`).sort().join('&');
    return `${host}${path}${params ? `?${params}` : ''}`;
  } catch {
    return String(url ?? '');
  }
}

function validLevel(level) {
  return LEVELS.includes(level) ? level : 'unsure';
}

/**
 * Evaluate a list of leads ({ url, level }).
 * ready === at least two "exact" leads on two different sites (see the top of this file).
 */
export function evaluate(leads) {
  const list = Array.isArray(leads) ? leads : [];
  const exact = list.filter((lead) => validLevel(lead?.level) === 'exact' && lead?.url);
  const exactDomains = [...new Set(exact.map((lead) => domainOfUrl(lead.url)).filter(Boolean))];
  const exactSites = [...new Set(exactDomains.map((domain) => siteName(domain)).filter(Boolean))];
  const ready = exactSites.length >= 2;
  // one domain to show per site (amazon.com and amazon.fr are shown as amazon.com)
  const siteDomains = exactSites.map((site) => exactDomains.find((domain) => siteName(domain) === site));
  return {
    ready,
    total: list.length,
    exactCount: exact.length,
    exactDomains,
    exactSites,
    siteDomains,
    sitesMissing: Math.max(0, 2 - exactSites.length),
    domainsMissing: Math.max(0, 2 - exactDomains.length),
    // true when there are two addresses on different domains that are the same website for us
    // (another country, another name of the same shop, its picture host): the screen explains it
    sameShop: !ready && exactDomains.length >= 2,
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
    // two exact leads, but on the same site: another shop is needed, not another country of the same shop
    add('otherWebsite');
  }
  if (!String(w.brand || '').trim() && w.kind !== 'place') add('brand');
  if (w.kind === 'place') add('map');
  if (!result.ready) add('zoomDetail');
  return ideas.slice(0, 3);
}
