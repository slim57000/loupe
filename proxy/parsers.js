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

// Texte brut sûr : balises retirées, entités décodées (deux passes pour « &amp;nbsp; »),
// espaces normalisés, < et > supprimés (défense en profondeur si l'interface utilisait innerHTML).
function cleanText(value, max = 1000) {
  // Le contenu des balises script/style n'est jamais du texte à afficher (y compris non refermées).
  let text = String(value ?? '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(script|style)\b[\s\S]*$/i, ' ');
  for (let pass = 0; pass < 2; pass += 1) {
    if (!/[<&]/.test(text)) break;
    const withBreaks = text.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|li|h[1-6])>/gi, ' ');
    text = parse(`<div>${withBreaks}</div>`).text;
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
// retombe sur « Object <référence> » : mieux vaut un titre sobre qu'un titre faux.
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
  ['painting', 'Painting'], ['poster', 'Poster'], ['picture', 'Picture'], ['flag', 'Flag'],
  ['tapestry', 'Tapestry'], ['sofa', 'Sofa'], ['couch', 'Couch'], ['furniture', 'Furniture'], ['bed', 'Bed'],
  ['lamp', 'Lamp'], ['toy', 'Toy'], ['ball', 'Ball'], ['doll', 'Doll'], ['game', 'Game'],
  ['bottle', 'Bottle'], ['packaging', 'Packaging'], ['box', 'Box'], ['mug', 'Mug'], ['cup', 'Cup'],
  ['watch', 'Watch'], ['necklace', 'Necklace'], ['bracelet', 'Bracelet'], ['jewellery', 'Jewellery'],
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

function parseIdentify2Protect(html, baseUrl) {
  const root = parse(String(html || ''));
  const containers = root.querySelectorAll('div.field__item');
  const items = [];
  const seen = new Set();
  for (const container of containers) {
    // Carte la plus intérieure seulement : un conteneur englobant ne doit pas absorber les voisines.
    const nested = container.querySelectorAll('div.field__item')
      .some((inner) => inner !== container && inner.querySelectorAll('a.usa-button').some((a) => /^mailto:/i.test(a.getAttribute('href') || '')));
    if (nested) continue;
    const button = container.querySelectorAll('a.usa-button').find((link) => /^mailto:/i.test(link.getAttribute('href') || ''));
    if (!button) continue;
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
    for (const paragraph of container.querySelectorAll('p')) {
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
  cleanText,
  httpsUrl,
  stripTipText,
  deriveTitle,
  extractJsonObject,
  mailtoParts,
  parseTraceObject,
  parseIdentify2Protect
};
