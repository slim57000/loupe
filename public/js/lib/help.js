// The numbers to call in immediate danger. Pure functions, no DOM.
//
// The number does NOT depend on the program the person is working on: a volunteer in Spain can look at an
// American object. So the four numbers are always shown together, and the one of the region of the browser
// comes first. (Names of the places are made by the caller, with the language of the person.)

// "150" is the code of Europe in the list of regions of the browsers.
export const EMERGENCY_GROUPS = [
  { number: '911', regions: ['US', 'CA'] },
  { number: '112', regions: ['150'] },
  { number: '999', regions: ['GB'] },
  { number: '000', regions: ['AU'] }
];

// Places where 112 is the number (European Union, European Economic Area, Switzerland).
const EUROPE = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO',
  'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH', 'MC', 'SM', 'AD', 'VA'
]);
// Places where 911 is the number (some more than the two listed: the browser region is what matters).
const NORTH_AMERICA = new Set(['US', 'CA', 'MX', 'PR']);

/** "fr-CA" -> "CA"; "fr" -> "FR" (the most likely region of the language); unknown -> ''. */
export function regionOf(tag) {
  const text = String(tag ?? '').trim();
  if (!text) return '';
  try {
    const locale = new Intl.Locale(text);
    return (locale.region || locale.maximize().region || '').toUpperCase();
  } catch {
    const match = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(text);
    return match ? match[1].toUpperCase() : '';
  }
}

function groupIndexOf(region) {
  if (!region) return -1;
  if (NORTH_AMERICA.has(region)) return 0;
  if (EUROPE.has(region)) return 1;
  if (region === 'GB') return 2;
  if (region === 'AU') return 3;
  return -1;
}

/**
 * The four numbers, the one of the person's region first.
 * languages: the list of the browser (navigator.languages). Returns [{ number, regions: [code, ...] }].
 */
export function emergencyNumbers(languages = []) {
  const list = Array.isArray(languages) ? languages : [languages];
  let first = -1;
  for (const tag of list) {
    first = groupIndexOf(regionOf(tag));
    if (first >= 0) break;
  }
  const groups = EMERGENCY_GROUPS.map((group) => ({ number: group.number, regions: [...group.regions] }));
  if (first <= 0) return groups;
  return [groups[first], ...groups.filter((_, index) => index !== first)];
}
