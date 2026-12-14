'use strict';

// Parseurs des pages officielles. Pures : HTML en entrée, liste d'objets bruts en sortie,
// aucune écriture, aucun réseau. Sélecteurs repris des parseurs d'origine (vérifiés en ligne
// le 2026-12-14 : Europol 10 objets, DHS 8 objets), nettoyés :
//   - entités HTML décodées (&nbsp;, &amp;, …),
//   - « Submit Tip… » retiré des descriptions,
//   - titre propre distinct de la description,
//   - DHS : adresse du bouton de signalement (mailto) lue sur la page.

const { parse } = require('node-html-parser');

const INVISIBLE = /[\u00a0\u1680\u2000-\u200f\u2028\u202f\u205f\u2060\u3000\ufeff]/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

// Entrée plafonnée AVANT tout traitement : un texte piégé ne coûte jamais plus que ce plafond.
const MAX_TEXT_INPUT = 20_000;

// ---------------------------------------------------------------------------------------------
// Garde-fous contre le HTML piégé. Les analyseurs de balises (regex paresseuses, parseur HTML) ont
// des coûts quadratiques sur des balises ouvertes sans être refermées ; une page piégée gèlerait
// toute la boucle d'événements. On mesure donc d'abord, en temps linéaire, le nombre de balises et
// la profondeur d'imbrication, et on refuse de passer au parseur si l'un dépasse son plafond.
// ---------------------------------------------------------------------------------------------

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
// Balises dont la fermeture est facultative en HTML : on ne les compte pas comme imbriquées.
const AUTO_CLOSE_TAGS = new Set(['p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'option', 'optgroup', 'thead', 'tbody', 'tfoot', 'colgroup', 'caption', 'head', 'body', 'html']);
// Éléments dont node-html-parser 9 ne lit pas le contenu comme du balisage (liste de sa version actuelle).
const RAW_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'pre', 'textarea', 'title', 'iframe', 'xmp', 'noembed', 'noframes']);
const CLOSERS = new Map([...RAW_TEXT_TAGS].map((name) => [name, new RegExp(`</${name}`, 'gi')]));

function isLetter(code) {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function isNameChar(code) {
  return isLetter(code) || (code >= 48 && code <= 57) || code === 45 || code === 58 || code === 95 || code === 46;
}

// true si le balisage reste dans les plafonds (nombre de balises, profondeur). Linéaire en la taille du texte
// (la recherche d'une balise fermante est bornée par la profondeur maximale).
function markupIsBounded(source, { maxTags = 150_000, maxDepth = 200 } = {}) {
  const text = String(source ?? '');
  const length = text.length;
  const stack = [];
  let tags = 0;
  let index = 0;
  while (index < length) {
    const lt = text.indexOf('<', index);
    if (lt < 0 || lt + 1 >= length) return true;
    index = lt + 1;
    const first = text.charCodeAt(lt + 1);
    if (first === 33) { // « <! » : commentaire, doctype, CDATA
      const end = text.startsWith('<!--', lt) ? text.indexOf('-->', lt + 4) : text.indexOf('>', lt + 2);
      if (end < 0) return true; // tout le reste est un commentaire : rien d'autre à compter
      index = end + 1;
      continue;
    }
    const closing = first === 47;
    const nameStart = closing ? lt + 2 : lt + 1;
    if (!isLetter(text.charCodeAt(nameStart))) continue; // un « < » qui n'ouvre aucune balise
    let nameEnd = nameStart + 1;
    while (nameEnd < length && isNameChar(text.charCodeAt(nameEnd))) nameEnd += 1;
    const name = text.slice(nameStart, nameEnd).toLowerCase();
    tags += 1;
    if (tags > maxTags) return false;
    const tagEnd = text.indexOf('>', nameEnd);
    if (tagEnd < 0) return true; // balise jamais refermée : le reste n'est pas du balisage exploitable
    index = tagEnd + 1;
    if (closing) {
      const at = stack.lastIndexOf(name);
      if (at >= 0) stack.length = at;
      continue;
    }
    if (VOID_TAGS.has(name) || text.charCodeAt(tagEnd - 1) === 47 || AUTO_CLOSE_TAGS.has(name)) continue;
    if (RAW_TEXT_TAGS.has(name)) {
      // Contenu brut : on saute jusqu'à la balise fermante (rien de tout cela n'est du balisage).
      const closer = CLOSERS.get(name);
      closer.lastIndex = index;
      const found = closer.exec(text);
      if (!found) return true;
      const closeEnd = text.indexOf('>', found.index);
      index = closeEnd < 0 ? length : closeEnd + 1;
      continue;
    }
    stack.push(name);
    if (stack.length > maxDepth) return false;
  }
  return true;
}

// Retire toutes les balises sans analyseur (repli quand le balisage dépasse les plafonds).
function stripAllTags(text) {
  let out = '';
  let index = 0;
  for (;;) {
    const lt = text.indexOf('<', index);
    if (lt < 0) return out + text.slice(index);
    out += `${text.slice(index, lt)} `;
    const gt = text.indexOf('>', lt + 1);
    if (gt < 0) return out;
    index = gt + 1;
  }
}

// Retire les blocs <script> et <style> (y compris non refermés) en une seule passe linéaire.
function stripScriptAndStyle(text) {
  const opener = /<(script|style)\b/gi;
  let out = '';
  let index = 0;
  for (;;) {
    opener.lastIndex = index;
    const open = opener.exec(text);
    if (!open) return out + text.slice(index);
    out += `${text.slice(index, open.index)} `;
    const closer = CLOSERS.get(open[1].toLowerCase());
    closer.lastIndex = open.index + open[0].length;
    const close = closer.exec(text);
    if (!close) return out; // bloc jamais refermé : tout le reste en fait partie
    const gt = text.indexOf('>', close.index);
    if (gt < 0) return out;
    index = gt + 1;
  }
}

// Texte brut sûr : balises retirées, entités décodées (deux passes pour « &amp;nbsp; »),
// espaces normalisés, < et > supprimés (défense en profondeur si l'interface utilisait innerHTML).
// Entrée plafonnée à 20 000 caractères, balisage borné : jamais de temps de calcul explosif.
function cleanText(value, max = 1000) {
  let text = String(value ?? '').slice(0, MAX_TEXT_INPUT);
  for (let pass = 0; pass < 2; pass += 1) {
    // Le contenu des balises script/style n'est jamais du texte à afficher (y compris non refermées).
    text = stripScriptAndStyle(text);
    if (!/[<&]/.test(text)) break;
    const withBreaks = text.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li|h[1-6])>/gi, ' ');
    text = markupIsBounded(withBreaks, { maxTags: 2000, maxDepth: 40 })
      ? parse(`<div>${withBreaks}</div>`).text
      : stripAllTags(withBreaks);
  }
  return text
    .replace(INVISIBLE, ' ')
    .replace(CONTROL, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Adresse https absolue ou chaîne vide (aucune autre forme n'est acceptée : ni http, ni data:, ni javascript:).
function httpsUrl(value, baseUrl) {
  const text = String(value || '').trim();
  // Une valeur vide se résoudrait en l'adresse de base elle-même : ce n'est pas une adresse d'image.
  if (!text) return '';
  try {
    const url = new URL(text, baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

// « Submit Tip for Object Number 27-0003 », « Submit a tip », etc.
function stripTipText(text) {
  return text
    .replace(/\bSubmit\s+(?:a\s+)?Tips?\b(?:\s+for\s+Object\s+Number\s*:?\s*\d{2}-\d{4})?\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Europol : « Trace an Object ». La page embarque un objet JSON `window.SERVER_DATA=…`.
// ---------------------------------------------------------------------------------------------

// Extrait l'objet JSON qui suit `marker`, en comptant les accolades hors chaînes
// (plus fiable qu'une expression régulière arrêtée au premier « }; </script> »).
function extractJsonObject(source, marker) {
  const start = source.indexOf(marker);
  if (start < 0) return null;
  const open = source.indexOf('{', start + marker.length);
  if (open < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(open, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// Noms d'objets courants → titre propre. Heuristique sur la question posée par Europol
// (« Can you provide more details about these tiles? » → « Tiles »). Sans correspondance on
// retombe sur « Object <référence> » : mieux vaut un titre sobre qu'un titre faux. Les mots trop généraux
// (« picture », « game », « watch », « bed » : toute image est une « picture », « please watch » est un verbe)
// n'y figurent pas.
const OBJECT_NOUNS = [
  ['clothing item', 'Clothing item'], ['item of clothing', 'Clothing item'], ['garment', 'Garment'],
  ['t-shirt', 'T-shirt'], ['tee shirt', 'T-shirt'], ['tshirt', 'T-shirt'], ['sweatshirt', 'Sweatshirt'],
  ['shirt', 'Shirt'], ['blouse', 'Blouse'], ['dress', 'Dress'], ['jacket', 'Jacket'], ['coat', 'Coat'],
  ['hoodie', 'Hoodie'], ['sweater', 'Sweater'], ['jumper', 'Jumper'], ['pyjamas', 'Pyjamas'],
  ['pajamas', 'Pyjamas'], ['swimsuit', 'Swimsuit'], ['underwear', 'Underwear'], ['uniform', 'Uniform'],
  ['trousers', 'Trousers'], ['shorts', 'Shorts'], ['jeans', 'Jeans'], ['skirt', 'Skirt'], ['socks', 'Socks'],
  ['shoes', 'Shoes'], ['shoe', 'Shoe'], ['sneakers', 'Sneakers'], ['sandals', 'Sandals'],
  ['cap', 'Cap'], ['hat', 'Hat'], ['scarf', 'Scarf'], ['bag', 'Bag'], ['backpack', 'Backpack'],
  ['logo', 'Logo'], ['tiles', 'Tiles'], ['tile', 'Tile'], ['wallpaper', 'Wallpaper'], ['curtains', 'Curtains'],
  ['curtain', 'Curtain'], ['blanket', 'Blanket'], ['bedsheet', 'Bedsheet'], ['bedding', 'Bedding'],
  ['duvet', 'Duvet'], ['pillow', 'Pillow'], ['towel', 'Towel'], ['carpet', 'Carpet'], ['rug', 'Rug'],
  ['painting', 'Painting'], ['poster', 'Poster'], ['flag', 'Flag'],
  ['tapestry', 'Tapestry'], ['sofa', 'Sofa'], ['couch', 'Couch'], ['furniture', 'Furniture'],
  ['lamp', 'Lamp'], ['toy', 'Toy'], ['ball', 'Ball'], ['doll', 'Doll'],
  ['bottle', 'Bottle'], ['packaging', 'Packaging'], ['box', 'Box'], ['mug', 'Mug'], ['cup', 'Cup'],
  ['necklace', 'Necklace'], ['bracelet', 'Bracelet'], ['jewellery', 'Jewellery'],
  ['jewelry', 'Jewelry'], ['sticker', 'Sticker'], ['book', 'Book'], ['bathroom', 'Bathroom'],
  ['room', 'Room'], ['building', 'Building']
];

function deriveTitle(summary, reference) {
  const text = ` ${String(summary || '').toLowerCase().replace(/[^a-z0-9' -]+/g, ' ')} `;
  let best = null;
  for (const [needle, label] of OBJECT_NOUNS) {
    const index = text.search(new RegExp(`[^a-z0-9]${needle.replace(/[-]/g, '[- ]?')}s?[^a-z0-9]`));
    if (index >= 0 && (!best || index < best.index || (index === best.index && needle.length > best.needle.length))) {
      best = { index, needle, label };
    }
  }
  if (!best) return reference ? `Object ${reference}` : 'Object';
  // « the logo on this clothing item » : on garde les deux informations.
  if (best.label === 'Logo') {
    const on = /\blogo\s+(?:on|of)\s+(?:this|the|a|an)\s+([a-z' -]{3,30}?)(?:\s+(?:familiar|look)|[?.,]|\s*$)/.exec(text.trim());
    if (on) {
      const nested = OBJECT_NOUNS.find(([needle]) => on[1].trim() === needle || on[1].trim() === `${needle}s`);
      if (nested) return `Logo on ${nested[1].toLowerCase()}`;
    }
  }
  return best.label;
}

function parseTraceObject(html, baseUrl) {
  const data = extractJsonObject(String(html || ''), 'window.SERVER_DATA=');
  const node = data?.NodeLoader?.node;
  const lists = Array.isArray(node?.lists) ? node.lists : [];
  const entries = lists.flatMap((list) => (Array.isArray(list?.items) ? list.items : []));
  const items = [];
  for (const entry of entries.slice(0, 300)) {
    if (!entry || typeof entry !== 'object') continue;
    const rawTitle = cleanText(entry.title, 200);
    const reference = (/\b([A-Z]\d{8})\b/i.exec(rawTitle)?.[1]
      || rawTitle.replace(/^trace\s+an\s+object\s*[-‐-―−:]*\s*/i, '')).toUpperCase().trim();
    const thumbs = Array.isArray(entry.mainImage?.thumbs) ? entry.mainImage.thumbs : [];
    const largest = [...thumbs].sort((left, right) => (Number(right?.width) || 0) - (Number(left?.width) || 0))[0];
    const description = stripTipText(cleanText(entry.summary, 1500));
    items.push({
      reference,
      title: deriveTitle(description, reference),
      description,
      imageUrl: httpsUrl(largest?.url || entry.mainImage?.url, baseUrl),
      pageUrl: httpsUrl(entry.alias, baseUrl),
      tipEmail: null
    });
  }
  return items;
}

// ---------------------------------------------------------------------------------------------
// DHS : Identify2Protect. Une carte par objet : div.field__item contenant image, h3, texte et
// le bouton a.usa-button dont le lien mailto: porte la référence.
// ---------------------------------------------------------------------------------------------

const OBJECT_NUMBER = /\(?\s*Object\s+Number\s*:?\s*\d{2}-\d{4}\s*\)?/gi;

function mailtoParts(href) {
  const raw = String(href || '').trim();
  if (!/^mailto:/i.test(raw)) return null;
  const rest = raw.slice('mailto:'.length);
  const [addressPart, query = ''] = rest.split('?');
  let address;
  try {
    address = decodeURIComponent(addressPart).trim().toLowerCase();
  } catch {
    return null;
  }
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,120}\.[a-z]{2,}$/.test(address)) return null;
  let subject = '';
  try {
    subject = decodeURIComponent(new URLSearchParams(query).get('subject') || '');
  } catch {
    subject = '';
  }
  return { address, subject };
}

// Plafonds de la page DHS : une page réelle compte quelques centaines de balises et une profondeur
// d'imbrication inférieure à 40 ; au-delà, la page est refusée sans être analysée.
const DHS_MAX_TAGS = 150_000;
const DHS_MAX_DEPTH = 200;
const DHS_MAX_CARDS = 500;
const DHS_MAX_PARAGRAPHS = 20;

class PageRejected extends Error {
  constructor(code) {
    super(code);
    this.name = 'PageRejected';
    this.code = code;
  }
}

function isMailtoButton(node) {
  return /^mailto:/i.test(node.getAttribute('href') || '');
}

function isCard(node) {
  return node.rawTagName?.toLowerCase() === 'div' && node.classList.contains('field__item');
}

// Chaque bouton « mailto » appartient à la carte la plus proche qui l'englobe. On remonte depuis les
// boutons au lieu de fouiller chaque conteneur : un seul passage, jamais de boucle imbriquée.
function findCards(root) {
  const buttons = root.querySelectorAll('a.usa-button').filter(isMailtoButton);
  if (buttons.length > DHS_MAX_CARDS) throw new PageRejected('page_not_strictly_valid');
  const cards = new Map();
  for (const button of buttons) {
    let node = button.parentNode;
    for (let hops = 0; node && hops <= DHS_MAX_DEPTH + 2 && !isCard(node); hops += 1) node = node.parentNode;
    if (node && isCard(node) && !cards.has(node)) cards.set(node, button);
  }
  // Une carte qui en englobe d'autres est ignorée au profit des cartes intérieures.
  const enclosing = new Set();
  for (const card of cards.keys()) {
    let node = card.parentNode;
    for (let hops = 0; node && hops <= DHS_MAX_DEPTH + 2; hops += 1) {
      if (cards.has(node)) enclosing.add(node);
      node = node.parentNode;
    }
  }
  return [...cards].filter(([card]) => !enclosing.has(card));
}

function parseIdentify2Protect(html, baseUrl) {
  const source = String(html || '');
  // Page piégée (balises ouvertes à la chaîne) : refusée avant d'atteindre le parseur, qui deviendrait quadratique.
  if (!markupIsBounded(source, { maxTags: DHS_MAX_TAGS, maxDepth: DHS_MAX_DEPTH })) throw new PageRejected('page_not_strictly_valid');
  const root = parse(source);
  const items = [];
  const seen = new Set();
  for (const [container, button] of findCards(root)) {
    const href = button.getAttribute('href') || '';
    const buttonText = cleanText(button.text, 200);
    let reference = /Object\s+Number\s*:?\s*(\d{2}-\d{4})/i.exec(buttonText)?.[1] || '';
    if (!reference) {
      let decoded = href;
      try {
        decoded = decodeURIComponent(href);
      } catch {
        decoded = href;
      }
      reference = /Object\s*:?\s*(\d{2}-\d{4})/i.exec(decoded)?.[1] || '';
    }
    if (!reference || seen.has(reference)) continue;
    seen.add(reference);
    const mail = mailtoParts(href);

    const headingNode = container.querySelector('h3');
    const heading = cleanText(headingNode?.text, 300).replace(OBJECT_NUMBER, ' ').replace(/\s+/g, ' ').trim();

    const paragraphs = [];
    for (const paragraph of container.querySelectorAll('p').slice(0, DHS_MAX_PARAGRAPHS)) {
      for (const link of paragraph.querySelectorAll('a.usa-button')) link.remove();
      const text = stripTipText(cleanText(paragraph.text, 1500));
      if (text) paragraphs.push(text);
    }

    const anchor = container.querySelectorAll('a').find((link) => link.getAttribute('target') === '_blank' && !/^mailto:/i.test(link.getAttribute('href') || ''));
    const imageUrl = httpsUrl(anchor?.getAttribute('href'), baseUrl) || httpsUrl(container.querySelector('img')?.getAttribute('src'), baseUrl);

    items.push({
      reference,
      title: heading || `Object ${reference}`,
      description: paragraphs.join(' ').slice(0, 1500),
      imageUrl,
      pageUrl: httpsUrl(baseUrl, baseUrl),
      tipEmail: mail?.address || null
    });
  }
  return items.slice(0, 300);
}

module.exports = {
  PageRejected,
  markupIsBounded,
  cleanText,
  httpsUrl,
  stripTipText,
  deriveTitle,
  extractJsonObject,
  mailtoParts,
  parseTraceObject,
  parseIdentify2Protect
};
