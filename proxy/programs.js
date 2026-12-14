'use strict';

// Les quatre programmes du contrat (docs/ARCHITECTURE.md). Les identifiants sont stables.
// Tout texte d'agence ou de pays renvoyé par l'API est en ANGLAIS (l'interface le traduit si besoin,
// et le message envoyé à l'agence est toujours rédigé en anglais).

const { parseTraceObject, parseIdentify2Protect } = require('./parsers');

const DHS_TIP_PHONE = '1-833-591-KNOW';

const PROGRAMS = [
  {
    id: 'europol',
    name: 'Trace an Object',
    agency: 'Europol',
    region: 'EU',
    pageUrl: 'https://www.europol.europa.eu/stopchildabuse',
    linkOnly: false,
    hostSuffixes: ['europol.europa.eu'],
    referencePattern: /^[A-Z0-9][A-Z0-9-]{3,24}$/,
    emailDomains: [],
    pages: [
      { key: 'main', url: 'https://www.europol.europa.eu/stopchildabuse', parse: parseTraceObject, optional: false }
    ],
    tip(pageUrl) {
      return { kind: 'form', url: pageUrl || this.pageUrl, phone: null, email: null };
    }
  },
  {
    id: 'dhs',
    name: 'Identify2Protect',
    agency: 'DHS / HSI (United States)',
    region: 'US',
    pageUrl: 'https://www.dhs.gov/know2protect/identify2protect',
    linkOnly: false,
    hostSuffixes: ['dhs.gov'],
    referencePattern: /^\d{2}-\d{4}$/,
    emailDomains: ['dhs.gov'],
    pages: [
      { key: 'main', url: 'https://www.dhs.gov/know2protect/identify2protect', parse: parseIdentify2Protect, optional: false },
      // Seconde page d'objets : lue au mieux, un échec n'affecte jamais la première page.
      { key: 'extra', url: 'https://www.dhs.gov/know2protect/additional-identify2protect-objects', parse: parseIdentify2Protect, optional: true }
    ],
    tip(pageUrl, email) {
      return { kind: email ? 'email' : 'phone', url: pageUrl || this.pageUrl, phone: DHS_TIP_PHONE, email: email || null };
    }
  },
  {
    id: 'ecap',
    name: 'Endangered Child Alert Program',
    agency: 'FBI / NCMEC',
    region: 'US',
    pageUrl: 'https://www.fbi.gov/wanted/ecap',
    linkOnly: true,
    hostSuffixes: [],
    emailDomains: [],
    pages: [],
    tip() {
      return { kind: 'form', url: 'https://tips.fbi.gov/', phone: '1-800-CALL-FBI', email: null };
    }
  },
  {
    id: 'accce',
    name: 'Trace an Object (Australia)',
    agency: 'ACCCE / AFP',
    region: 'AU',
    pageUrl: 'https://www.accce.gov.au/',
    linkOnly: true,
    hostSuffixes: [],
    emailDomains: [],
    pages: [],
    tip() {
      return { kind: 'form', url: 'https://www.accce.gov.au/', phone: null, email: null };
    }
  }
];

module.exports = { PROGRAMS, DHS_TIP_PHONE };
