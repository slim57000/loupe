// Report text for the agencies. Pure functions, no DOM.
// ALWAYS in English: the agencies read it. Nothing is sent by Loupe: the person copies it.
// No personal data is asked for or written. The volunteer's opinion is written as an opinion
// ("believes"), never as a fact, and Loupe makes no promise on the volunteer's behalf.
// A title that the server only guessed is never written as if the agency had published it.
import { officialTitle } from './objects.js';

// Names of the programs in the report: always English, whatever the language of the screen or the
// language the list gave (a French or Spanish word has no place in a message to an agency).
const REPORT_PROGRAMS = {
  europol: { name: 'Trace an Object', agency: 'Europol' },
  dhs: { name: 'Identify2Protect', agency: 'DHS / HSI' },
  ecap: { name: 'Endangered Child Alert Program', agency: 'FBI / NCMEC' },
  accce: { name: 'Trace an Object (Australia)', agency: 'ACCCE / AFP' }
};

/** Program and agency names to write in an English text. */
export function programLabelEn(program) {
  const known = REPORT_PROGRAMS[program?.id];
  return {
    name: known?.name || String(program?.name ?? '').trim(),
    agency: known?.agency || String(program?.agency ?? '').trim()
  };
}

export const LEVEL_TEXT = {
  exact: 'Volunteer believes this is the same object',
  brand: 'Same brand or maker only',
  similar: 'Looks similar only',
  unsure: 'Not sure'
};

export const KIND_TEXT = {
  package: 'packaging or a product',
  clothing: 'clothing or fabric',
  toy: 'a toy, a tool or another object',
  place: 'a place (room, building or outdoors)',
  writing: 'writing or a logo',
  unsure: 'not sure'
};

function line(label, value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text ? `${label}: ${text}` : null;
}

function countryName(code) {
  const upper = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(upper) || upper;
  } catch {
    return upper;
  }
}

function leadLine(lead, index, kind) {
  const parts = [`${index}. ${lead.url}`];
  const country = countryName(lead.country);
  if (country) parts.push(kind === 'place' ? `country: ${country}` : `sold in: ${country}`);
  let text = parts.join(' | ');
  const note = String(lead.note ?? '').replace(/\s+/g, ' ').trim();
  if (note) text += `\n   Note: ${note}`;
  return text;
}

/** Normalise a phone or e-mail coming from the list (the e-mail may start with "mailto:"). */
export function cleanEmail(value) {
  const text = String(value ?? '').trim().replace(/^mailto:/i, '').split('?')[0];
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : '';
}

/**
 * Build the message.
 * program: item of programs[] of the list; object: item of objects[];
 * work: { kind, leads, words, brand, details:{ when, where } }
 */
export function buildReport({ program, object, work }) {
  const w = work || {};
  const leads = Array.isArray(w.leads) ? w.leads : [];
  const exact = leads.filter((lead) => lead.level === 'exact');
  const brandOnly = leads.filter((lead) => lead.level === 'brand');
  const similar = leads.filter((lead) => lead.level === 'similar');
  const isDhs = program?.id === 'dhs';
  const details = w.details || {};
  const label = programLabelEn(program);

  const countries = [...new Set(exact.map((lead) => countryName(lead.country)).filter(Boolean))];
  const where = String(details.where ?? '').trim() || countries.join(', ');

  const out = [];
  out.push('Message prepared by a volunteer using Loupe. It is a lead to check, not a certainty.');
  out.push('');
  out.push(line('Program', [label.name, label.agency && `(${label.agency})`].filter(Boolean).join(' ')));
  out.push(line(isDhs ? 'Object number' : 'Reference', object?.reference));
  out.push(line('Official page', object?.pageUrl));
  out.push(line('Object', officialTitle(object)));
  if (object?.state === 'removed') {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(String(object.removedAt ?? ''))?.[0];
    out.push(`Note: this object is no longer listed on the official page${day ? ` (it disappeared on ${day})` : ''}. It may already be solved.`);
  }
  out.push(line('What it looks like', KIND_TEXT[w.kind] || ''));
  out.push(line('Brand or maker I read', w.brand));
  out.push(line('Where it was sold or seen', where));
  out.push(line('When', details.when));

  if (exact.length) {
    out.push('', 'Pages where the volunteer believes the same object is shown:');
    exact.forEach((lead, index) => out.push(leadLine(lead, index + 1, w.kind)));
  }
  const weaker = [...brandOnly.map((lead) => ({ lead, text: LEVEL_TEXT.brand })), ...similar.map((lead) => ({ lead, text: LEVEL_TEXT.similar }))];
  if (weaker.length) {
    out.push('', 'Less certain pages:');
    weaker.slice(0, 6).forEach(({ lead, text }, index) => out.push(`${leadLine(lead, index + 1, w.kind)}\n   (${text})`));
  }

  const words = String(w.words ?? '').replace(/\s+/g, ' ').trim();
  if (words) {
    out.push('', `Words I read in the picture (may contain mistakes): ${words.slice(0, 300)}`);
  }

  if (isDhs) {
    const tip = object?.tip || program?.tip || {};
    const contact = [line('Tipline', tip.phone), line('E-mail', cleanEmail(tip.email))].filter(Boolean);
    if (contact.length) out.push('', ...contact);
  }

  return out.filter((entry) => entry !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const KEYPAD = { a: 2, b: 2, c: 2, d: 3, e: 3, f: 3, g: 4, h: 4, i: 4, j: 5, k: 5, l: 5, m: 6, n: 6, o: 6, p: 7, q: 7, r: 7, s: 7, t: 8, u: 8, v: 8, w: 9, x: 9, y: 9, z: 9 };

/** "1-833-591-KNOW" -> "tel:+18335915669" (letters of a phone keypad become digits). Empty when it is not a number. */
export function telLink(phone) {
  let digits = String(phone ?? '').toLowerCase().replace(/[a-z]/g, (letter) => String(KEYPAD[letter])).replace(/[^\d+]/g, '');
  if (digits.length < 7 || digits.length > 16) return '';
  if (!digits.startsWith('+') && digits.length === 11 && digits.startsWith('1')) digits = `+${digits}`;
  return `tel:${digits}`;
}

// Most e-mail programs refuse or cut a link longer than about 2000 characters.
export const MAILTO_MAX_LENGTH = 1600;

/**
 * Link to open the e-mail program with the message (only when the list gives an address).
 * Returns { href, truncated }. The body is shortened by whole lines when the link would be too long:
 * the person is then told to copy the full text instead.
 */
export function mailtoInfo(tip, subject, body, maxLength = MAILTO_MAX_LENGTH) {
  const address = cleanEmail(tip?.email);
  if (!address) return { href: '', truncated: false };
  const build = (text) => `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const full = String(body ?? '');
  if (build(full).length <= maxLength) return { href: build(full), truncated: false };
  const marker = '\n[...]';
  const lines = full.split('\n');
  while (lines.length > 1 && build(lines.join('\n') + marker).length > maxLength) lines.pop();
  let text = lines.join('\n');
  while (text.length > 0 && build(text + marker).length > maxLength) text = text.slice(0, Math.floor(text.length * 0.9));
  return { href: build(text + marker), truncated: true };
}

/** Same as mailtoInfo, only the address ("" when the list gives no e-mail). */
export function mailtoLink(tip, subject, body) {
  return mailtoInfo(tip, subject, body).href;
}
