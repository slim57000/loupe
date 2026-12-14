// Safety guard-rails. Pure functions, no DOM.
//
// Loupe never works on people: a lead must be a shop, a catalogue, a product
// page or a place, never a personal profile on a social network, and free
// notes must not contain names, e-mails, phone numbers or @usernames.

import { registrableDomain } from './evidence.js';

const MAX_URL_LENGTH = 2000;

// Hosts of programs and agencies: they are the source of the picture, not a lead.
export const OFFICIAL_HOSTS = [
  'europol.europa.eu', 'dhs.gov', 'fbi.gov', 'ncmec.org', 'missingkids.org', 'cybertip.org', 'cybertip.ca',
  'accce.gov.au', 'afp.gov.au', 'inhope.org', 'iwf.org.uk'
];

// Social networks where pages are almost always about people.
const STRICT_SOCIAL = [
  'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'snapchat.com', 'threads.net', 'vk.com', 'ok.ru',
  'weibo.com', 'telegram.me', 't.me', 'discord.com', 'discord.gg', 'onlyfans.com', 'fansly.com', 'kik.com',
  'bsky.app', 'tumblr.com', 'linktr.ee', 'about.me', 'lemon8-app.com', 'whatsapp.com', 'wa.me', 'line.me',
  'vsco.co', 'mastodon.social', 'mstdn.social', 'bereal.com'
];
const FACEBOOK = ['facebook.com', 'fb.com', 'fb.me', 'fb.watch', 'messenger.com'];
const LINKEDIN = ['linkedin.com'];
const YOUTUBE = ['youtube.com', 'youtu.be'];
const REDDIT = ['reddit.com'];
const PINTEREST = ['pinterest.com', 'pinterest.fr', 'pinterest.de', 'pinterest.es', 'pinterest.it', 'pinterest.co.uk'];

// Seller / member profile pages of marketplaces: they are about a person.
const MEMBER_PAGES = [
  { host: /(^|\.)ebay\.[a-z.]+$/, path: /^\/(usr|fdbk|mye)\//i },
  { host: /(^|\.)vinted\.[a-z.]+$/, path: /^\/member\//i },
  { host: /(^|\.)etsy\.com$/, path: /^\/([a-z-]+\/)?people\//i },
  { host: /(^|\.)amazon\.[a-z.]+$/, path: /^\/gp\/(pdp\/)?profile/i },
  { host: /(^|\.)leboncoin\.fr$/, path: /^\/(profil|pro)\//i },
  { host: /(^|\.)kleinanzeigen\.de$/, path: /^\/(s-bestandsliste|s-seller)/i },
  { host: /(^|\.)(marktplaats\.nl|2dehands\.be|2ememain\.be)$/, path: /^\/u\//i },
  { host: /(^|\.)wallapop\.com$/, path: /^\/(app\/)?user\//i },
  { host: /(^|\.)subito\.it$/, path: /^\/utente\//i },
  { host: /(^|\.)olx\.[a-z.]+$/, path: /^\/(profil|d\/uzytkownik|d\/profil)\//i },
  { host: /(^|\.)allegro\.pl$/, path: /^\/uzytkownik\//i }
];

const SEARCH_ENGINE_HOST = /(^|\.)(google\.[a-z.]+|bing\.com|yandex\.[a-z.]+|tineye\.com|duckduckgo\.com|baidu\.com|yahoo\.com|ecosia\.org|qwant\.com)$/;

function hostMatches(host, list) {
  return list.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

// Tracking parameters: removed to keep addresses short and clean.
const TRACKING = /^(utm_|fbclid$|gclid$|msclkid$|igshid$|mc_eid$|mc_cid$|yclid$|_ga$|ref_src$)/i;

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
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  const clean = url.toString().replace(/\?$/, '');
  return { ok: true, url: clean, host, domain: registrableDomain(host) };
}

/**
 * Is this address a page about a person (profile)? Returns a reason or null:
 * 'social-profile' | 'person-page'.
 */
export function personPageReason(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const path = url.pathname || '/';

  if (hostMatches(host, STRICT_SOCIAL)) return 'social-profile';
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
  if (hostMatches(host, PINTEREST)) {
    return /^\/pin\//i.test(path) ? null : 'social-profile';
  }
  for (const rule of MEMBER_PAGES) {
    if (rule.host.test(host) && rule.path.test(path)) return 'person-page';
  }
  return null;
}

function isSearchPage(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }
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
 *             social-profile, person-page, search-page, official
 */
export function checkLeadUrl(input, options = {}) {
  const normalized = normalizeUrl(input);
  if (!normalized.ok) return normalized;
  const reason = personPageReason(normalized.url);
  if (reason) return { ok: false, reason, host: normalized.host };
  if (isSearchPage(normalized.url)) return { ok: false, reason: 'search-page', host: normalized.host };
  if (isOfficial(normalized.host, options.officialHosts || OFFICIAL_HOSTS)) {
    return { ok: false, reason: 'official', host: normalized.host };
  }
  return normalized;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const HANDLE = /(^|[\s(,;:])@[a-z0-9_][a-z0-9_.]{1,}/i;
// +33 6 12 34 56 78, 505-555-0134, (505) 555 0134, 0612345678
const PHONE = /(\+\d[\d\s().-]{7,}\d)|(\(?\b\d{2,4}\)?[\s.-]\d{2,4}[\s.-]\d{2,4}([\s.-]\d{2,4})?\b)|(\b\d{10,}\b)/;
const MAX_NOTE = 200;

/**
 * Check a free note. We cannot recognise names, so the interface says
 * "no names" and this refuses the obvious personal data: e-mails, phone numbers, @usernames.
 */
export function checkNote(input) {
  const text = String(input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
  if (EMAIL.test(text)) return { ok: false, reason: 'email', text };
  if (HANDLE.test(text)) return { ok: false, reason: 'handle', text };
  if (PHONE.test(text)) return { ok: false, reason: 'phone', text };
  return { ok: true, text };
}

export const NOTE_MAX_LENGTH = MAX_NOTE;
