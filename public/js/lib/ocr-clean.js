// Clean up what the on-device reader found. Pure functions, no DOM.
// The result is NEVER presented as certain: the person can always edit it.

const MIN_CONFIDENCE = 55;

function stripEdges(token) {
  return token.replace(/^[^\p{L}\p{N}&%+]+|[^\p{L}\p{N}&%+]+$/gu, '');
}

/** Does this token look like a real word, a number or a code (and not scanner noise)? */
export function isPlausibleToken(raw) {
  const token = stripEdges(String(raw ?? ''));
  if (!token) return false;
  const letters = (token.match(/\p{L}/gu) || []).length;
  const digits = (token.match(/\p{N}/gu) || []).length;
  const useful = letters + digits;
  if (useful === 0) return false;
  if (token.length === 1) return false; // single characters are almost always noise
  if (useful / token.length < 0.7) return false;
  if (/(.)\1{3,}/u.test(token)) return false; // "IIII", "ooooo"
  // many case flips inside a word ("aBcDeF") are noise
  const flips = (token.match(/\p{Ll}\p{Lu}/gu) || []).length;
  if (flips >= 3) return false;
  return true;
}

function splitLines(text) {
  return String(text ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Clean the answer of the reader.
 * data: { text?: string, words?: [{ text, confidence }] }
 * Returns { text, words } where text has one line per row of the picture
 * and words is a list of distinct plausible words.
 */
export function cleanOcr(data) {
  const raw = data || {};
  const confident = Array.isArray(raw.words)
    ? new Set(
        raw.words
          .filter((word) => Number(word?.confidence) >= MIN_CONFIDENCE)
          .map((word) => stripEdges(String(word?.text ?? '')).toLowerCase())
          .filter(Boolean)
      )
    : null;

  const lines = [];
  for (const line of splitLines(raw.text)) {
    const tokens = line.split(' ');
    const kept = tokens.filter((token) => {
      if (!isPlausibleToken(token)) return false;
      if (!confident) return true;
      return confident.has(stripEdges(token).toLowerCase());
    });
    if (!kept.length) continue;
    // drop a row where most of the words were noise (lone symbols are only separators, they do not count)
    const wordlike = tokens.filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
    if (!wordlike || kept.length / wordlike < 0.5) continue;
    lines.push(kept.join(' '));
  }

  const seen = new Set();
  const words = [];
  for (const line of lines) {
    for (const token of line.split(' ')) {
      const word = stripEdges(token);
      const key = word.toLowerCase();
      if (word.length >= 2 && !seen.has(key)) {
        seen.add(key);
        words.push(word);
      }
    }
  }
  return { text: lines.join('\n'), words };
}

/** Keep what a person typed or edited within safe limits. */
export function sanitizeWords(value, max = 1000) {
  return String(value ?? '')
    .replace(/\r/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}
