// Small rules about the objects of the official list. Pure functions, no DOM.

// Words that show the picture could be a part of a person's body (a tattoo, a scar...). Used ONLY when the
// server did not say anything: the server's "sensitive" field always wins. The list must contain at least
// every word of the server's one (proxy/lists.js); a test compares them.
const BODY_WORDS = /\b(tattoo(?:s|ed|ing)?|tatoos?|scar(?:s|red)?|birth[-\s]?marks?|skin|bod(?:y|ies)|faces?|facial|moles?|piercings?|pierced|freckles?|wounds?|bruises?|bruised|nude|naked|nudity|genitals?)\b/i;

/**
 * Is this object a body part or a mark on a person? Such objects get NO picture search, no reading
 * of the picture and no search tool: only a calm message and the link to the official page.
 */
export function isSensitive(raw) {
  if (typeof raw?.sensitive === 'boolean') return raw.sensitive;
  return BODY_WORDS.test(`${raw?.title ?? ''} ${raw?.description ?? ''}`);
}

/**
 * The title as the official source wrote it, or '' when the server only guessed it from the
 * police's sentence. A guessed title is never shown as if it were official.
 */
export function officialTitle(object) {
  if (!object || object.titleGuessed === true) return '';
  const title = String(object.title ?? '').trim();
  // the server's own fallback when it found no noun at all ("Object C46012025"): not a title
  if (/^object(\s+[\w-]+)?$/i.test(title)) return '';
  return title;
}
