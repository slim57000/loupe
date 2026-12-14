// Report text for the agencies. Pure functions, no DOM.
// ALWAYS in English: the agencies read it. Nothing is sent by Loupe: the person copies it.
// No personal data is asked for or written.

export const LEVEL_TEXT = {
  exact: 'The same object is clearly visible',
  brand: 'Same brand or maker only',
  similar: 'Looks similar only',
  unsure: 'Not sure'
};

export const KIND_TEXT = {
  package: 'packaging or a product',
  clothing: 'clothing or fabric',
  toy: 'a toy or an object',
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

function leadLine(lead, index) {
  const parts = [`${index}. ${lead.url}`];
  const country = countryName(lead.country);
  if (country) parts.push(`sold in: ${country}`);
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

  const countries = [...new Set(exact.map((lead) => countryName(lead.country)).filter(Boolean))];
  const where = String(details.where ?? '').trim() || countries.join(', ');

  const out = [];
  out.push('Message prepared by a volunteer using Loupe. It is a lead to check, not a certainty.');
  out.push('');
  out.push(line('Program', [program?.name, program?.agency && `(${program.agency})`].filter(Boolean).join(' ')));
  out.push(line(isDhs ? 'Object number' : 'Reference', object?.reference));
  out.push(line('Official page', object?.pageUrl));
  out.push(line('Object', object?.title));
  out.push(line('What it looks like', KIND_TEXT[w.kind] || ''));
  out.push(line('Brand or maker I read', w.brand));
  out.push(line('Where it was sold or seen', where));
  out.push(line('When', details.when));

  if (exact.length) {
    out.push('', 'Pages where the same object is clearly visible:');
    exact.forEach((lead, index) => out.push(leadLine(lead, index + 1)));
  }
  const weaker = [...brandOnly.map((lead) => ({ lead, text: LEVEL_TEXT.brand })), ...similar.map((lead) => ({ lead, text: LEVEL_TEXT.similar }))];
  if (weaker.length) {
    out.push('', 'Less certain pages:');
    weaker.slice(0, 6).forEach(({ lead, text }, index) => out.push(`${leadLine(lead, index + 1)}\n   (${text})`));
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

  out.push('', 'I checked these pages myself. I did not contact anyone and this message contains no personal information.');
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

/** Link to open the e-mail program with the message (only when the list gives an address). */
export function mailtoLink(tip, subject, body) {
  const address = cleanEmail(tip?.email);
  if (!address) return '';
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(String(body).slice(0, 1500))}`;
  return `mailto:${address}?${query}`;
}
