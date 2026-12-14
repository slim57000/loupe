// Safety guard-rails for what a person types or reads. Pure functions, no DOM.
//
// Loupe never works on people. Addresses (leads) are checked in urlguard.js, re-exported here.
// Free texts (note, brand, words read in the picture, words to search, details of the report) must not
// hold e-mails, @usernames, links to a profile or a real phone number. We cannot recognize a NAME, so the
// interface says "no name of any person" under every free field.
//
// Like the lists of addresses, these checks are never complete: they catch the usual ways to write a
// contact (spaces around the @, "at"/"dot", "ig: name", full-width letters, digits of other scripts, a
// phone number glued to "tel"), not every trick. A text that is refused is never erased in silence:
// the person is told why and keeps what they typed.

import { personPageReason } from './urlguard.js';

export * from './urlguard.js';

const MAX_NOTE = 200;

// ---------- reading a text the way it was meant ----------

const INVISIBLE_CHAR = /[­​-‏‪-‮⁠-⁤﻿]/;

// First character of the ten digits of other scripts (Arabic-Indic, Devanagari, Thai...): "٥٠٥" is "505".
const DIGIT_ZEROS = [0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x17E0, 0x1810];

function otherScriptDigit(code) {
  for (const zero of DIGIT_ZEROS) {
    if (code >= zero && code <= zero + 9) return String(code - zero);
  }
  return null;
}

/**
 * The text as it reads: invisible characters dropped, full-width letters and digits and the digits of
 * other scripts turned into ASCII. `map[i]` is the place in the original text of character i.
 */
function prepare(original) {
  let scan = '';
  const map = [];
  for (let i = 0; i < original.length; i += 1) {
    const char = original[i];
    if (INVISIBLE_CHAR.test(char)) continue;
    const code = char.charCodeAt(0);
    let out = char;
    if (code >= 0xFF01 && code <= 0xFF5E) out = String.fromCharCode(code - 0xFEE0);
    else if (code === 0x3000) out = ' ';
    else if (code >= 0x0660) out = otherScriptDigit(code) ?? char;
    scan += out;
    map.push(i);
  }
  map.push(original.length);
  // 505-555-O134: the letter O typed for a zero, between digits (same length, so places stay right)
  scan = scan.replace(/(?<=\d[ .-]?)[Oo](?=\d)|(?<=\d)[Oo](?=[ .-]?\d)/g, '0');
  return { scan, map };
}

// ---------- e-mails, user names, links to profiles ----------

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
// "bob @ example.com", "bob[at]example[dot]com", "bob (at) example.com"
const EMAIL_SPACED = /(?=[a-z0-9._%+-]*[a-z])[a-z0-9._%+-]+[ \t]*(?:@|[[({<][ \t]*at[ \t]*[\])}>])[ \t]*[a-z0-9-]+(?:[ \t]*(?:\.|[[({<][ \t]*dot[ \t]*[\])}>])[ \t]*[a-z0-9-]+)*[ \t]*(?:\.|[[({<][ \t]*dot[ \t]*[\])}>])[ \t]*[a-z]{2,}(?![a-z0-9])/gi;
// "bob at example dot com" (only when "dot" is spelled: "sold at amazon.com" is not an address)
const EMAIL_WORDS = /\b[a-z0-9._%+-]{2,}[ \t]+at[ \t]+[a-z0-9-]+[ \t]+dot[ \t]+[a-z]{2,}\b/gi;
// @name with at least one letter (an "@12.50" in a price is not a user name); "IG@name" and '"@name"' count too
const HANDLE = /@(?=[a-z0-9_.]*[a-z_])[a-z0-9_][a-z0-9_.]*/gi;
// Reddit style: u/johndoe, /u/johndoe
const REDDIT_USER = /(?<![\p{L}\p{N}_.\/-])\/?u\/[a-z0-9_-]{3,20}(?![\p{L}\p{N}\/])/giu;
// "find him on instagram as johndoe", "snapchat sous johndoe"
const SOCIAL_PHRASE = /(?<![\p{L}\p{N}])(?:instagram|insta|snapchat|snap|tiktok|facebook|telegram|twitter|discord|onlyfans|youtube|linkedin)[ \t]+(?:as|sous|como|alias|als|named?|username|handle|pseudo|user)[ \t]+@?(?!(?:seen|shown|well|usual|a|an|the|my|our|your|his|her|their|it|this|that|you|we|they|part|one|in|on|for|of|to|ad|ads)\b)[\p{L}\p{N}_.]{3,}/giu;
// "ig: johndoe", "insta - johndoe", "snap=johndoe"
const SOCIAL_LABEL = /(?<![\p{L}\p{N}])(?:ig|insta|instagram|snap|snapchat|tiktok|tik[ \t]?tok|fb|facebook|twitter|telegram|tg|discord|kik|wechat|whatsapp|skype|onlyfans|youtube|yt|twitch|linkedin|vk)[ \t]*(?:[:=]|-[ \t])[ \t]*@?[\p{L}\p{N}_.]{3,}/giu;
// anything that looks like an address, with or without "https://"
const ADDRESS_TOKEN = /(?<![\p{L}\p{N}@._-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s"'<>]*)?/giu;

function addMatches(spans, kind, regex, text) {
  for (const match of text.matchAll(regex)) {
    spans.push({ kind, start: match.index, end: match.index + match[0].length });
  }
}

/** Links to the page of a person (profile, seller...) written inside a text. */
function addProfileLinks(spans, text) {
  for (const match of text.matchAll(ADDRESS_TOKEN)) {
    const token = match[0].replace(/[.,;:!?)\]]+$/, '');
    if (!token) continue;
    const address = /^https?:\/\//i.test(token) ? token : `https://${token}`;
    if (!personPageReason(address)) continue;
    // "instagram.com" alone is only a name; "instagram.com/johndoe" and "johndoe.tumblr.com" are accounts
    let host = '';
    try {
      host = new URL(address).hostname.toLowerCase();
    } catch {
      continue;
    }
    const hasPath = /^https?:\/\/[^/]+\/[^/\s]/i.test(address);
    const hasSubdomain = host.replace(/^(www|m|mobile|touch|web|mbasic)\./, '').split('.').length > 2;
    if (hasPath || hasSubdomain) spans.push({ kind: 'profile', start: match.index, end: match.index + token.length });
  }
}

// ---------- phone numbers ----------

const isYear = (group) => /^(19|20)\d{2}$/.test(group);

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

function isIsbn10(digits) {
  if (digits.length !== 10) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) sum += (10 - i) * Number(digits[i]);
  return sum % 11 === 0;
}

// 2024-06-15, 15.06.2024 12, 2021 06 15 14 30: a date, possibly followed by a time
function isDateLike(groups) {
  if (groups.length < 3) return false;
  const [a, b, c] = groups;
  const number = Number;
  if (isYear(a) && b.length <= 2 && c.length <= 2 && number(b) >= 1 && number(b) <= 12 && number(c) >= 1 && number(c) <= 31) return true;
  return a.length <= 2 && b.length <= 2 && isYear(c) && number(a) >= 1 && number(a) <= 31 && number(b) >= 1 && number(b) <= 31;
}

// What comes just before a number tells that it is a code ("EAN 4006381333931", "item #1234567890", "ISBN-10 ...")
const CODE_LABEL = /(?:\b(?:ean|gtin|upc|isbn|issn)(?:[- ]?\d{1,2}[a-z]?)?\b|\b(?:sku|asin|mpn|model|modele|modèle|modelo|part|style|item|art|article|artikel|ref|reference|référence|serial|sn|no|nr|num|code|barcode|id|lot|batch|order|pn|type|size)\b\.?|#|n°|№)[ \t.:#°–-]*(?:no\.?|nr\.?|number|num\.?|n°|#)?[ \t.:#–-]*$/i;

const GROUP_SHAPES = {
  northAmerica: new Set(['10', '11', '3-3-4', '1-3-3-4', '3-7', '1-3-7', '2-4-4']),
  nineDigits: new Set(['9', '3-3-3', '3-2-2-2', '2-3-2-2', '2-3-4'])
};

/**
 * Does this run of digits (with its spaces, dots and dashes) look like a phone number?
 * A real number looks like "+33 6 12 34 56 78", "505-555-0134", "(505) 555 0134", "0612345678",
 * "020 7946 0958" or "612 345 678". Barcodes, dates, years, prices, sizes and model numbers do not.
 * `before` is the text just before the run: a label such as "EAN" or "item #" says it is a code.
 */
function looksLikePhone(run, before) {
  const text = run.trim();
  const digits = text.replace(/\D/g, '');
  if (/^\(?\+/.test(text)) return digits.length >= 8 && digits.length <= 15;
  const groups = text.split(/\D+/).filter(Boolean);
  const shape = groups.map((group) => group.length).join('-');
  if (CODE_LABEL.test(before)) return false;
  if (isDateLike(groups)) return false;
  if (/^\d{1,6}[.,]\d{2}(\s+\d{1,6}[.,]\d{2})*$/.test(text)) return false; // 12.50 15.00 20.00
  if (groups.filter(isYear).length >= 2) return false; // 2019 03 2020
  if (isGtin(digits)) return false; // a barcode written with spaces
  if (groups.length === 4 && groups[3].length === 1 && isIsbn10(digits)) return false; // 0-306-40615-2
  if (digits.startsWith('00') && digits.length >= 11 && digits.length <= 16) return true; // 0033 6 12 34 56 78
  if (/^0[1-9]/.test(digits) && digits.length >= 9 && digits.length <= 11) return true; // 06 12 34 56 78, 020 7946 0958
  if (/^0[1-9]/.test(digits) && digits.length === 12 && ['4-8', '3-9', '5-7'].includes(shape)) return true; // 0151 12345678
  if (groups.length >= 9 && groups.every((group) => group.length === 1) && digits.length <= 15) return true; // 5 0 5 5 5 5 0 1 3 4
  if (/^1?[2-9]\d{2}[2-9]\d{2}\d{4}$/.test(digits) && GROUP_SHAPES.northAmerica.has(shape)) return true;
  if (/^\d{2}\d{4}\d{4}$/.test(digits) && shape === '2-4-4') return true; // 55 1234 5678
  if (digits.length === 9 && /^[4-9]/.test(digits) && GROUP_SHAPES.nineDigits.has(shape)) return true; // 612 345 678
  return /^\d{3}[ .-]\d{4}$/.test(text); // 555-0134
}

// A run of digits with the separators of a phone number, not glued to a longer word.
const PHONE_RUN = /(?<![\p{L}\p{N}_]|[\p{L}\p{N}_][-–])(?:\(?\+)?[ \t]?\(?\d[\d \t().\-‐-―/_·]{4,}\d/gu;
// "tel 505 555 0134", "tel:+33...", "tel5055550134": the word says it is a phone number
const PHONE_LABEL = /(?<![\p{L}\p{N}])(?:tel|tél|telf|tlf|phone|ph|mob|mobile|móvil|movil|cell|whatsapp|whats[ \t]?app|wa|sms|call|llame|llama|fax|handy|portable|telefon|telefono|teléfono|téléphone|telephone|appelez|appeler)\.?[ \t]*[:#=.–-]?[ \t]*(\+?\(?\d[\d \t().\-‐-―/_·]{5,}\d)/gdiu;
// "1-800-CALL-FBI", "(833) 591-KNOW", "1-800-FLOWERS": a number written with letters
const VANITY_PHONE = /(?<![\p{L}\p{N}])(?:\+?1[ .-])?\(?[2-9]\d{2}\)?[ .-]?[a-z0-9]{3,7}(?:[ .-][a-z0-9]{3,4})?(?![\p{L}\p{N}])/giu;
// seven or more digits spelled out: "five oh five five five five zero one three four"
const DIGIT_WORDS = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|z[ée]ro|deux|trois|quatre|cinq|sept|huit|neuf|null|eins|zwei|drei|vier|f[uü]nf|sechs|sieben|acht|neun)';
const SPELLED_PHONE = new RegExp(`(?<![\\p{L}\\p{N}])${DIGIT_WORDS}(?:[ \\t,.-]+${DIGIT_WORDS}){6,}(?![\\p{L}\\p{N}])`, 'giu');

// "505 five five five 0134": words and groups of digits mixed
const MIXED_PHONE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${DIGIT_WORDS}|\\d+)(?:[ \\t,.-]+(?:${DIGIT_WORDS}|\\d+)){3,}(?![\\p{L}\\p{N}])`, 'giu');

function addPhones(spans, text) {
  for (const match of text.matchAll(PHONE_LABEL)) {
    const [start, end] = match.indices[1];
    const digits = text.slice(start, end).replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) spans.push({ kind: 'phone', start, end });
  }
  for (const match of text.matchAll(PHONE_RUN)) {
    const before = text.slice(Math.max(0, match.index - 30), match.index);
    if (looksLikePhone(match[0], before)) spans.push({ kind: 'phone', start: match.index, end: match.index + match[0].length });
  }
  for (const match of text.matchAll(VANITY_PHONE)) {
    // needs the "1-" or the brackets of a real number, so that "123 456 ABCD" stays a part number
    if (!/^(\+?1[ .-])|\(/.test(match[0])) continue;
    const tail = match[0].replace(/^(?:\+?1[ .-])?\(?[2-9]\d{2}\)?[ .-]?/, '').replace(/[ .-]/g, '');
    if (tail.length === 7 && (tail.match(/[a-z]/gi) || []).length >= 3) spans.push({ kind: 'phone', start: match.index, end: match.index + match[0].length });
  }
  addMatches(spans, 'phone', SPELLED_PHONE, text);
  for (const match of text.matchAll(MIXED_PHONE)) {
    const tokens = match[0].split(/[ \t,.-]+/).filter(Boolean);
    const words = tokens.filter((token) => /^\D/.test(token)).length;
    const digits = tokens.reduce((sum, token) => sum + (/^\D/.test(token) ? 1 : token.length), 0);
    if (words >= 2 && digits >= 10 && digits <= 15) spans.push({ kind: 'phone', start: match.index, end: match.index + match[0].length });
  }
}

// ---------- scanning ----------

/**
 * Find e-mails, @usernames, accounts and phone numbers in a text.
 * Returns { text (as read), map, spans:[{ kind, start, end }] } with places in the text as read.
 * kind: 'email' | 'handle' | 'profile' | 'phone'.
 */
function scanPersonal(original, { phone = true } = {}) {
  const { scan, map } = prepare(String(original ?? ''));
  const spans = [];
  addMatches(spans, 'email', EMAIL, scan);
  if (/@|\bat\b|[[({<][ \t]*at[ \t]*[\])}>]/i.test(scan)) {
    addMatches(spans, 'email', EMAIL_SPACED, scan);
    addMatches(spans, 'email', EMAIL_WORDS, scan);
  }
  addMatches(spans, 'handle', HANDLE, scan);
  addMatches(spans, 'handle', SOCIAL_LABEL, scan);
  addMatches(spans, 'handle', SOCIAL_PHRASE, scan);
  addMatches(spans, 'handle', REDDIT_USER, scan);
  addProfileLinks(spans, scan);
  if (phone) addPhones(spans, scan);
  return { scan, map, spans };
}

const PRIORITY = ['email', 'handle', 'profile', 'phone'];

/**
 * Check a free text. We cannot recognize names, so the interface says "no names" and this refuses
 * the obvious personal data: e-mails, @usernames, links to a profile or an account and, unless phone is
 * false, phone numbers. Returns { ok:true, text } or { ok:false, reason: 'email'|'handle'|'profile'|'phone', text }.
 * The text is never changed: the person sees why it was refused and keeps what they typed.
 */
export function checkText(input, { max = MAX_NOTE, phone = true, keepLines = false } = {}) {
  const raw = String(input ?? '');
  const spaced = keepLines
    ? raw.replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n')
    : raw.replace(/\s+/g, ' ');
  const text = spaced.trim().slice(0, max);
  const { spans } = scanPersonal(text, { phone });
  for (const kind of PRIORITY) {
    if (spans.some((span) => span.kind === kind)) return { ok: false, reason: kind, text };
  }
  return { ok: true, text };
}

/** A short note about a clue. */
export function checkNote(input) {
  return checkText(input, { max: MAX_NOTE });
}

/**
 * Take e-mails, @usernames, links to accounts and phone numbers out of a text read from a picture
 * (a picture may show the contact details of a shop: they have no place in a report).
 * Returns { text, removed } where removed counts what was taken out, by kind, so the screen can say so:
 * nothing is removed in silence.
 */
export function cleanReadText(input) {
  const original = String(input ?? '');
  const { map, spans } = scanPersonal(original);
  const removed = { email: 0, handle: 0, profile: 0, phone: 0 };
  // merge overlapping places, from the end so that the places stay right
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push({ ...span });
      removed[span.kind] += 1;
    }
  }
  let text = original;
  for (const span of merged.reverse()) {
    text = `${text.slice(0, map[span.start])} ${text.slice(map[span.end - 1] + 1)}`;
  }
  text = text.replace(/[^\S\n]{2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  return { text, removed, total: removed.email + removed.handle + removed.profile + removed.phone };
}

/** Same as cleanReadText, only the text. */
export function removePersonalData(input) {
  return cleanReadText(input).text;
}

export const NOTE_MAX_LENGTH = MAX_NOTE;
