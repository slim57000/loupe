// Safety guard-rails. Pure functions, no DOM.
//
// Loupe never works on people: a lead must be a shop, a catalog, a product page or a place, never a
// personal profile on a social network, never a short link or a copy of a page (we could not see
// where it leads), and free notes must not contain names, e-mails, phone numbers or @usernames.

import { registrableDomain } from './evidence.js';

const MAX_URL_LENGTH = 2000;

// Hosts of programs and agencies: they are the source of the picture, not a lead.
export const OFFICIAL_HOSTS = [
  'europol.europa.eu', 'dhs.gov', 'fbi.gov', 'ncmec.org', 'missingkids.org', 'cybertip.org', 'cybertip.ca',
  'accce.gov.au', 'afp.gov.au', 'inhope.org', 'iwf.org.uk'
];

// Social networks and "link in bio" pages: the pages are almost always about people.
const STRICT_SOCIAL = [
  'instagram.com', 'instagr.am', 'ig.me', 'tiktok.com', 'x.com', 'twitter.com', 'snapchat.com', 'threads.net', 'threads.com',
  'vk.com', 'vk.ru', 'ok.ru', 'weibo.com', 'weibo.cn', 'telegram.me', 'telegram.dog', 't.me', 'discord.com', 'discord.gg',
  'discordapp.com', 'onlyfans.com', 'fansly.com', 'fanvue.com', 'justfor.fans', 'kik.com', 'bsky.app', 'tumblr.com',
  'linktr.ee', 'beacons.ai', 'bio.link', 'linkin.bio', 'lnk.bio', 'allmylinks.com', 'solo.to', 'campsite.bio', 'tap.bio',
  'about.me', 'lemon8-app.com', 'whatsapp.com', 'wa.me', 'line.me', 'vsco.co', 'mastodon.social', 'mstdn.social',
  'mastodon.online', 'fosstodon.org', 'pixelfed.social', 'misskey.io', 'bereal.com', 'gab.com', 'truthsocial.com',
  'gettr.com', 'parler.com', 'mewe.com', 'minds.com', 'twitch.tv', 'kick.com', 'xiaohongshu.com', 'xhslink.com',
  'douyin.com', 'kuaishou.com', 'wechat.com', 'weixin.qq.com', 'patreon.com', 'ko-fi.com', 'buymeacoffee.com',
  'cash.app', 'venmo.com', 'paypal.me', 'deviantart.com', 'behance.net', 'dribbble.com', 'm.me', 'messenger.com',
  'signal.me', 'viber.com', 'space.bilibili.com'
];
const SOCIAL_HOST_PATTERNS = [/(^|\.)nitter\.[a-z.]+$/, /(^|\.)pinterest\.[a-z.]+$/];
const FACEBOOK = ['facebook.com', 'fb.com', 'fb.me', 'fb.watch'];
const LINKEDIN = ['linkedin.com'];
const YOUTUBE = ['youtube.com', 'youtu.be'];
const REDDIT = ['reddit.com'];

// Sites that show people: refused as pages about a person.
const PEOPLE_SEARCH = [
  'whitepages.com', 'spokeo.com', 'pipl.com', 'truepeoplesearch.com', 'fastpeoplesearch.com', 'beenverified.com',
  'radaris.com', 'peekyou.com', 'intelius.com', 'thatsthem.com', 'zabasearch.com', 'mylife.com', '192.com'
];

// Pages of a person on sites that are not social networks as a whole.
const PROFILE_PATHS = [
  { host: /(^|\.)flickr\.com$/, path: /^\/(photos|people)\/[^/]+/i },
  { host: /(^|\.)medium\.com$/, path: /^\/@/ },
  { host: /(^|\.)(github|gitlab)\.com$/, path: /^\/[^/]+\/?$/ },
  { host: /(^|\.)soundcloud\.com$/, path: /^\/[^/]+/ },
  { host: /(^|\.)vimeo\.com$/, path: /^\/(?!\d)[^/]+\/?$/ },
  { host: /(^|\.)quora\.com$/, path: /^\/profile\// },
  { host: /(^|\.)strava\.com$/, path: /^\/(athletes|pros)\// },
  { host: /(^|\.)spotify\.com$/, path: /^\/user\// },
  { host: /(^|\.)ravelry\.com$/, path: /^\/people\// },
  { host: /(^|\.)tripadvisor\.[a-z.]+$/, path: /\/Profile\// },
  { host: /(^|\.)yelp\.[a-z.]+$/, path: /^\/user_details/ },
  { host: /(^|\.)depop\.com$/, path: /^\/(?!products\/|search|category|explore|sell|sellers)[^/]+\/?$/ },
  { host: /(^|\.)zhihu\.com$/, path: /^\/people\// }
];

// Seller / member profile pages of marketplaces: they are about a person.
const MEMBER_PAGES = [
  { host: /(^|\.)ebay\.[a-z.]+$/, path: /^\/(usr|fdbk|mye)\//i },
  { host: /(^|\.)vinted\.[a-z.]+$/, path: /^\/member\//i },
  { host: /(^|\.)etsy\.com$/, path: /^\/([a-z-]+\/)?people\//i },
  { host: /(^|\.)amazon\.[a-z.]+$/, path: /^\/(gp\/(pdp\/)?profile|gp\/registry|hz\/wishlist|shop\/)/i },
  { host: /(^|\.)leboncoin\.fr$/, path: /^\/(profil|pro)\//i },
  { host: /(^|\.)kleinanzeigen\.de$/, path: /^\/(s-bestandsliste|s-seller)/i },
  { host: /(^|\.)(marktplaats\.nl|2dehands\.be|2ememain\.be)$/, path: /^\/u\//i },
  { host: /(^|\.)wallapop\.com$/, path: /^\/(app\/)?user\//i },
  { host: /(^|\.)subito\.it$/, path: /^\/utente\//i },
  { host: /(^|\.)olx\.[a-z.]+$/, path: /^\/(profil|d\/uzytkownik|d\/profil)\//i },
  { host: /(^|\.)allegro\.pl$/, path: /^\/uzytkownik\//i },
  { host: /(^|\.)poshmark\.[a-z.]+$/, path: /^\/closet\//i },
  { host: /(^|\.)mercari\.com$/, path: /^\/u\//i }
];

// Short links hide where they lead: the person must open them and copy the final address.
const SHORTENERS = [
  'bit.ly', 'bitly.com', 't.co', 'tinyurl.com', 'tiny.cc', 'goo.gl', 'g.co', 'lnkd.in', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly',
  'cutt.ly', 'rebrand.ly', 'rb.gy', 'shorturl.at', 't.ly', 'bl.ink', 'trib.al', 'dlvr.it', 'ift.tt', 'wp.me', 'amzn.to',
  'amzn.eu', 'amzn.asia', 'a.co', 'ebay.us', 'pin.it', 's.click.aliexpress.com', 'a.aliexpress.com', 'vm.tiktok.com',
  'vt.tiktok.com', 'smarturl.it', 'lnk.to', 'shope.ee', 'spoti.fi', 'dub.sh', 'qrco.de', 'adf.ly', 'bc.vc', 'ouo.io',
  'shorte.st', 'clck.ru', 'vk.cc', 'u.to', 'x.co', 'po.st', 'su.pr', 'fw.to', 'm.tb.cn', 'e.tb.cn', 's.click.taobao.com',
  'tidd.ly', 'snip.ly', 'short.io', 'shorturl.com', 'urlz.fr', 'hyperurl.co', 'gg.gg', 'chilp.it'
];

// Pages that only send the visitor somewhere else (tracking, affiliate and safety redirects).
const REDIRECTORS = [
  'l.facebook.com', 'lm.facebook.com', 'l.instagram.com', 'l.messenger.com', 'out.reddit.com', 'urldefense.com',
  'urldefense.proofpoint.com', 'linkprotect.cudasvc.com', 'safelinks.protection.outlook.com', 'click.linksynergy.com',
  'linksynergy.com', 'shareasale.com', 'awin1.com', 'prf.hn', 'anrdoezrs.net', 'jdoqocy.com', 'tkqlhce.com', 'dpbolvw.net',
  'kqzyfj.com', 'clickbank.net', 'go.redirectingat.com', 'redirectingat.com', 'skimresources.com', 'viglink.com',
  'sovrn.co', 'howl.me', 'rstyle.me', 'magik.ly', 'track.adtraction.com', 'ad.admitad.com', 'ad.doubleclick.net',
  'adclick.g.doubleclick.net', 'googleadservices.com', 'clk.tradedoubler.com', 'partnerize.com', 'pjtra.com', 'pntra.com',
  'pntrs.com', 'pntrac.com', 'sjv.io', 'evyy.net', 'ojrq.net', '7eer.net', 'r.srvtrck.com'
];
// Names of address parameters that carry the real destination of a redirect.
const REDIRECT_PARAMS = /^(url|u|link|redirect|redir|redirect_?url|redirect_?uri|target|dest|destination|goto|to|out|ru|continue|next|return|return_?url|r|q)$/i;

// Copies and mirrors of a page: the copy can differ from the real page and may hide a profile.
const MIRRORS = [
  'web.archive.org', 'archive.ph', 'archive.is', 'archive.today', 'archive.li', 'archive.vn', 'archive.fo', 'archive.md',
  'webcache.googleusercontent.com', 'cc.bingj.com', 'translate.goog', 'translate.google.com', 'translate.googleusercontent.com',
  'cdn.ampproject.org', 'r.jina.ai', '12ft.io', 'removepaywall.com', 'outline.com', 'googleweblight.com', 'cachedview.nl',
  'megalodon.jp', 'timetravel.mementoweb.org', 'perma.cc', 'ghostarchive.org'
];

const SEARCH_ENGINE_HOST = /(^|\.)(google\.[a-z.]+|bing\.com|yandex\.[a-z.]+|tineye\.com|duckduckgo\.com|baidu\.com|yahoo\.com|ecosia\.org|qwant\.com)$/;

function hostMatches(host, list) {
  return list.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

// Tracking and affiliate parameters: removed, so nobody else's affiliate tag travels into a report.
const TRACKING_KEYS = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'wbraid', 'gbraid', 'msclkid', 'igshid', 'igsh', 'mc_eid', 'mc_cid', 'yclid', '_ga', '_gl',
  'ref', 'tag', 'qid', 'sr', 'linkcode', 'linkid', 'ascsubtag', 'creative', 'creativeasin', 'camp', 'th', 'psc',
  '_encoding', 'keywords', 'crid', 'sprefix', 'spm', 'scm', 'smid', 'srsltid', 'mkevt', 'mkcid', 'mkrid', 'campid', 'toolid',
  'customid', 'mkgroupid', 'ttclid', 'twclid', 'li_fat_id', 'epik', 'cmpid', 'affid', 'aff_id', 'aff', 'affiliate',
  'affiliate_id', 'partner', 'partnerid', 'source', 'sourceid', 'campaign', 'trk', 'trkid', 'click_id', 'clickid', 'irclickid',
  'ranmid', 'raneaid', 'ransiteid', '_hsenc', '_hsmi', 'oly_enc_id', 'oly_anon_id', 'vero_id', 'vero_conv'
]);
const TRACKING_PREFIXES = ['utm_', 'pd_rd_', 'pf_rd_', 'ga_', 'hsa_', 'mtm_', 'pk_', 'ref_'];

function isTrackingKey(key) {
  const lower = key.toLowerCase();
  return TRACKING_KEYS.has(lower) || TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Turn what a person typed or pasted into a clean https/http address.
 * Returns { ok:true, url, host, domain } or { ok:false, reason } where reason is one of:
 * empty, too-long, invalid, scheme, private-host, credentials.
 */
export function normalizeUrl(input) {
  let text = String(input ?? '').trim().replace(/[\s​]+/g, '');
  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > MAX_URL_LENGTH) return { ok: false, reason: 'too-long' };
  // people may paste with surrounding quotes or angle brackets
  text = text.replace(/^[<"'“‘(]+|[>"'”’).,;]+$/g, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^https?:\/\//i.test(text)) {
    // "javascript:", "data:", "file:", "mailto:" and so on; but accept "example.com:8080/x"
    if (!/^[a-z0-9.-]+:\d+(\/|$)/i.test(text)) return { ok: false, reason: 'scheme' };
  }
  if (!/^https?:\/\//i.test(text)) text = `https://${text.replace(/^\/\//, '')}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'scheme' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|test|invalid)$/.test(host)) {
    return { ok: false, reason: host.includes('.') ? 'private-host' : 'invalid' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) {
    return { ok: false, reason: 'private-host' };
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.split('.').some((label) => !label || label.startsWith('-') || label.endsWith('-'))) {
    return { ok: false, reason: 'invalid' };
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (isTrackingKey(key)) url.searchParams.delete(key);
  }
  const clean = url.toString().replace(/\?$/, '');
  return { ok: true, url: clean, host, domain: registrableDomain(host) };
}

function parse(urlString) {
  try {
    return new URL(urlString);
  } catch {
    return null;
  }
}

/** Is this address a copy or a mirror of another page (web archive, cache, translation, AMP)? */
export function isMirrorUrl(urlString) {
  const url = parse(urlString);
  if (!url) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (hostMatches(host, MIRRORS)) return true;
  if (/(^|\.)archive\.org$/.test(host) && /^\/(web|wayback)\//i.test(url.pathname)) return true;
  if (/(^|\.)google\.[a-z.]+$/.test(host) && /^\/(amp|translate)/i.test(url.pathname)) return true;
  return false;
}

/** Is this a short link (bit.ly, t.co, amzn.to...)? */
export function isShortLink(urlString) {
  const url = parse(urlString);
  if (!url) return false;
  return hostMatches(url.hostname.toLowerCase().replace(/\.$/, ''), SHORTENERS);
}

/** Does this address only send the visitor somewhere else (tracking or safety redirect)? */
export function isRedirector(urlString) {
  const url = parse(urlString);
  if (!url) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (hostMatches(host, REDIRECTORS)) return true;
  if (/(^|\.)google\.[a-z.]+$/.test(host) && /^\/url\/?$/i.test(url.pathname)) return true;
  if (/(^|\.)duckduckgo\.com$/.test(host) && /^\/l\/?$/i.test(url.pathname)) return true;
  for (const [key, value] of url.searchParams.entries()) {
    if (REDIRECT_PARAMS.test(key) && /^(https?:)?\/\//i.test(value)) return true;
  }
  return false;
}

/**
 * Is this address a page about a person (profile)? Returns a reason or null:
 * 'social-profile' | 'person-page'.
 */
export function personPageReason(urlString) {
  const url = parse(urlString);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const path = url.pathname || '/';

  if (hostMatches(host, STRICT_SOCIAL) || SOCIAL_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    // a Pinterest pin is a picture of an object, not a person
    if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) return /^\/pin\//i.test(path) ? null : 'social-profile';
    return 'social-profile';
  }
  if (hostMatches(host, FACEBOOK)) {
    return /^\/marketplace\/item\/\d+/i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, LINKEDIN)) {
    return /^\/(company|showcase|school)\//i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, YOUTUBE)) {
    if (host.endsWith('youtu.be')) return path.length > 1 ? null : 'social-profile';
    return /^\/(watch|shorts|embed|playlist)/i.test(path) ? null : 'social-profile';
  }
  if (hostMatches(host, REDDIT)) {
    return /^\/(user|u)\//i.test(path) ? 'social-profile' : null;
  }
  if (hostMatches(host, PEOPLE_SEARCH)) return 'person-page';
  for (const rule of PROFILE_PATHS) {
    if (rule.host.test(host) && rule.path.test(path)) return 'social-profile';
  }
  for (const rule of MEMBER_PAGES) {
    if (rule.host.test(host) && rule.path.test(path)) return 'person-page';
  }
  return null;
}

function isSearchPage(urlString) {
  const url = parse(urlString);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (!SEARCH_ENGINE_HOST.test(host)) return false;
  const path = url.pathname;
  if (/^(lens|images)\.google\./.test(host)) return true;
  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    // Google Maps places and Shopping product pages are real sources
    if (/^\/(maps|shopping\/product|travel)/i.test(path) || /^maps\./.test(host)) return false;
    return true;
  }
  return true;
}

function isOfficial(host, officialHosts) {
  return hostMatches(host, officialHosts);
}

/**
 * Full check for a lead address.
 * ok:true  -> { url, host, domain }
 * ok:false -> { reason } with reason in: empty, too-long, invalid, scheme, private-host, credentials,
 *             mirror, short-link, redirector, social-profile, person-page, search-page, official
 */
export function checkLeadUrl(input, options = {}) {
  const normalized = normalizeUrl(input);
  if (!normalized.ok) return normalized;
  const refuse = (reason) => ({ ok: false, reason, host: normalized.host });
  if (isMirrorUrl(normalized.url)) return refuse('mirror');
  if (isShortLink(normalized.url)) return refuse('short-link');
  if (isRedirector(normalized.url)) return refuse('redirector');
  const person = personPageReason(normalized.url);
  if (person) return refuse(person);
  if (isSearchPage(normalized.url)) return refuse('search-page');
  if (isOfficial(normalized.host, options.officialHosts || OFFICIAL_HOSTS)) return refuse('official');
  return normalized;
}

// ---------- free text ----------

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
// @name with at least one letter (an "@12.50" in a price is not a user name)
const HANDLE = /(^|[\s(,;:])@(?=[a-z0-9_.]*[a-z_])[a-z0-9_][a-z0-9_.]{1,}/i;
const MAX_NOTE = 200;
const PHONE_RUN = /(?<![A-Za-z0-9_])\+?\(?\d[\d\s().\-‐-―]{5,}\d/g;

function isYear(group) {
  return /^(19|20)\d{2}$/.test(group);
}

// A product code with a valid check digit (EAN-8, UPC-A, EAN-13, GTIN-14).
function isGtin(digits) {
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i += 1) {
    const value = Number(digits[digits.length - 2 - i]);
    sum += value * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/**
 * Does this run of digits look like a phone number? Barcodes, dates, years, prices and sizes do not.
 * A real number looks like "+33 6 12 34 56 78", "505-555-0134", "(505) 555 0134" or "0612345678".
 */
function looksLikePhone(candidate) {
  const run = candidate.trim();
  const digits = run.replace(/\D/g, '');
  if (run.startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  const groups = run.split(/\D+/).filter(Boolean);
  if (/^\d+$/.test(run)) {
    if (digits.startsWith('00') && digits.length >= 11 && digits.length <= 16) return true;
    // 10 and 11 digits in one block are a phone number; 8, 12, 13 and 14 are barcodes and dates
    return digits.length === 10 || digits.length === 11;
  }
  if (groups.filter(isYear).length >= 2) return false; // "2019 03 2020"
  if (/^\d{1,6}[.,]\d{2}(\s+\d{1,6}[.,]\d{2})*$/.test(run)) return false; // "12.50 15.00 20.00"
  if (isGtin(digits)) return false; // a barcode written with spaces
  if (digits.length >= 9 && digits.length <= 15) return true;
  return /^\d{3}[\s.-]\d{4}$/.test(run); // 555-0134
}

function phoneRuns(text) {
  return (String(text ?? '').match(PHONE_RUN) || []).filter(looksLikePhone);
}

/**
 * Check a free text. We cannot recognize names, so the interface says "no names" and this refuses
 * the obvious personal data: e-mails, @usernames and, unless phone is false, phone numbers.
 * Returns { ok:true, text } or { ok:false, reason: 'email' | 'handle' | 'phone', text }.
 */
export function checkText(input, { max = MAX_NOTE, phone = true, keepLines = false } = {}) {
  const raw = String(input ?? '');
  const spaced = keepLines
    ? raw.replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n')
    : raw.replace(/\s+/g, ' ');
  const text = spaced.trim().slice(0, max);
  if (EMAIL.test(text)) return { ok: false, reason: 'email', text };
  if (HANDLE.test(text)) return { ok: false, reason: 'handle', text };
  if (phone && phoneRuns(text).length) return { ok: false, reason: 'phone', text };
  return { ok: true, text };
}

/** A short note about a clue. */
export function checkNote(input) {
  return checkText(input, { max: MAX_NOTE });
}

/**
 * Remove e-mails, @usernames and phone numbers from a text read from a picture
 * (a picture may show a shop's contact details: they have no place in a report).
 */
export function removePersonalData(input) {
  let text = String(input ?? '');
  text = text.replace(new RegExp(EMAIL.source, 'gi'), ' ');
  text = text.replace(new RegExp(HANDLE.source, 'gi'), '$1 ');
  for (const run of phoneRuns(text)) text = text.replace(run, ' ');
  return text.replace(/[^\S\n]{2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim();
}

export const NOTE_MAX_LENGTH = MAX_NOTE;
