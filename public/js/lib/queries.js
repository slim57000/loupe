// Short search phrases built from what we know about an object. Pure functions.
// We keep them short (a few words) because long searches find nothing.
//
// Only plausible words are used: the cleaned title of the object, the brand typed by the person,
// and the words read in the picture AFTER the person checked them. The long description written by
// the police is never turned into a search ("Have", "familiar" or "depicted" find nothing useful).

const STOP_WORDS = new Set((
  'a an the this that these those it its is are was were be been being am do does did done doing can could would should ' +
  'will shall may might must you your yours we our us i me my he she they them their there here what which who whom ' +
  'whose when where why how and or but if then than so as of in on at by for with about into from to up down out ' +
  'over under again more most some any all each other such no not nor only own same too very just also please ' +
  'have has had having get got make makes made take takes give gives let say said ' +
  'help know knows known identify identified identification recognise recognize recognised recognized see seen ' +
  'look looks looking find found provide provided details detail information info image images picture pictures ' +
  'photo photos item items object objects part parts visible shown show shows appear appears anyone someone ' +
  'familiar able depicted depict depicts depicting share shared sharing before after behind hanging ' +
  'design designs type kind sort thing things something one two three portion portions different lighting conditions ' +
  'tip tips submit report reference number case investigation investigators police'
).split(' '));

const REFERENCE_LIKE = /^[a-z]{0,3}\d{3,}[a-z0-9-]*$/i;

function tokens(text) {
  return String(text ?? '')
    .replace(/&nbsp;|&amp;/g, ' ')
    .split(/[^\p{L}\p{N}'&+-]+/u)
    .map((token) => token.replace(/^['&+-]+|['&+-]+$/g, ''))
    .filter(Boolean);
}

/** Meaningful words of a text: no stop words, no reference codes, no duplicates. */
export function keywords(text, max = 5) {
  const seen = new Set();
  const result = [];
  for (const token of tokens(text)) {
    const lower = token.toLowerCase();
    if (lower.length < 3 && !/\d/.test(lower)) continue;
    if (STOP_WORDS.has(lower) || REFERENCE_LIKE.test(token) || seen.has(lower)) continue;
    seen.add(lower);
    result.push(token);
    if (result.length >= max) break;
  }
  return result;
}

/** Best words read from the picture: letters only, longest first, at most `max`. */
export function topReadWords(text, max = 4) {
  const seen = new Set();
  const words = tokens(text)
    .filter((token) => /^[\p{L}][\p{L}\p{N}'-]{2,}$/u.test(token))
    .filter((token) => !STOP_WORDS.has(token.toLowerCase()))
    .filter((token) => {
      const key = token.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return words
    .map((word, index) => ({ word, index }))
    .sort((a, b) => b.word.length - a.word.length || a.index - b.index)
    .slice(0, max)
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.word);
}

function clip(text, maxWords = 7) {
  return text.split(/\s+/).filter(Boolean).slice(0, maxWords).join(' ').slice(0, 90);
}

/**
 * Build up to four short searches: { id, text }.
 * id is one of: brand, words, phrase, title.
 * - title: the cleaned title of the object (never the description); a guessed title of one word is not used
 * - brand: what the person typed as a brand, with the title
 * - words, phrase: words read in the picture, only when the person has checked them
 *   (wordsChecked false means "read by the machine, not checked yet": not used)
 * A description given by an old caller is ignored on purpose.
 */
export function buildQueries({ title = '', titleGuessed = false, words = '', brand = '', wordsChecked = true } = {}) {
  const cleanBrand = String(brand).replace(/\s+/g, ' ').trim().slice(0, 60);
  // A title the server only guessed from the police's sentence, and that boils down to ONE generic word
  // ("Blanket", "Box"), would give a search that finds everything: the field stays empty, with help,
  // until the person types or confirms words.
  const guessedTooShort = titleGuessed === true && keywords(title, 3).length < 2;
  const topicWords = guessedTooShort ? [] : keywords(title, 3);
  const readText = wordsChecked === false ? '' : String(words ?? '');
  const read = topReadWords(readText, 4);

  const candidates = [];
  if (cleanBrand) candidates.push({ id: 'brand', text: clip([cleanBrand, ...topicWords.slice(0, 2)].join(' ')) });

  if (read.length) candidates.push({ id: 'words', text: clip([...read, ...topicWords.slice(0, 1)].join(' ')) });

  // an exact phrase: the longest line with two to four words
  const phraseLine = readText
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => {
      const count = line.split(' ').length;
      return count >= 2 && count <= 4 && line.length >= 8 && /\p{L}{3,}/u.test(line);
    })
    .sort((a, b) => b.length - a.length)[0];
  if (phraseLine) candidates.push({ id: 'phrase', text: `"${phraseLine.replace(/"/g, '')}"` });

  if (topicWords.length) candidates.push({ id: 'title', text: clip(topicWords.join(' ')) });

  const seen = new Set();
  const out = [];
  for (const candidate of candidates) {
    const key = candidate.text.toLowerCase();
    if (!candidate.text || seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
    if (out.length >= 4) break;
  }
  return out;
}
