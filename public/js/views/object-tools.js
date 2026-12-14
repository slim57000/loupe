// Step 2 of the sheet: look closely and search. One card per tool, one open at a time.

import { h, icon, announce, downloadBlob } from '../dom.js';
import { t, getLanguage, countryName } from '../i18n.js';
import { createViewer } from '../tools/viewer.js';
import { createReader } from '../tools/ocr.js';
import { lookupBrand, ApiError } from '../api.js';
import { externalLink, helpBlock, helpShortcut, nextId, noNameHint, notice, stepHeading } from '../components.js';
import { imageSearchLinks, areaSearchLinks, textSearchLinks, mapSearchLinks } from '../lib/engines.js';
import { shopLinks, defaultShopCountry, SHOP_COUNTRIES } from '../lib/shops.js';
import { buildQueries } from '../lib/queries.js';
import { sanitizeWords } from '../lib/ocr-clean.js';
import { checkText, cleanReadText } from '../lib/safety.js';
import { countryCodeFromName } from '../lib/countries.js';

// Which tools to show, first one open, depending on what the person sees.
const TOOL_ORDER = {
  package: ['whole', 'ocr', 'words', 'brand', 'area'],
  clothing: ['whole', 'area', 'words', 'ocr', 'brand'],
  toy: ['whole', 'area', 'words', 'ocr', 'brand'],
  place: ['whole', 'area', 'words', 'ocr'],
  writing: ['ocr', 'words', 'brand', 'area', 'whole'],
  unsure: ['whole', 'ocr', 'area', 'words', 'brand']
};
const HELP_ID = 'help-box';
const TOOL_ICON = { whole: 'search', area: 'select', ocr: 'writing', words: 'search', brand: 'package' };

function supportsImageClipboard() {
  return typeof window.ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function' && window.isSecureContext;
}

/**
 * ctx: { object, program, getWork, update(patch), onNext, onBack }
 * returns { node, dispose }
 */
export function buildToolsStep({ object, program, getWork, update, onNext, onBack }) {
  // An object that shows a person never gets a search tool (the sheet does not even ask for it).
  if (object.sensitive) {
    return { node: h('div', { class: 'tools-step' }, notice('info', h('p', null, t('sensitive.text'))), h('p', null, t('sensitive.text2'))), dispose() {} };
  }
  const reader = createReader();
  const work0 = getWork();
  const order = TOOL_ORDER[work0.kind] || TOOL_ORDER.unsure;
  const cards = new Map();
  let viewer = null;
  let selectionChanged = () => {};
  let queryText = '';
  let queryEdited = false;
  let refreshWords = () => {};

  // ---------- the picture ----------

  const viewerHost = h('div', { class: 'tool-viewer' });
  if (object.image) {
    viewer = createViewer({
      src: object.image,
      alt: t('sheet.pictureAlt', { reference: object.reference || '' }),
      t,
      announce,
      onSelect: (rect) => selectionChanged(rect),
      onError: () => announce(t('viewer.error'))
    });
    viewerHost.append(viewer.element);
  } else {
    viewerHost.append(notice('warning', t('viewer.noPicture')));
  }

  // ---------- helpers ----------

  const markChecked = (key, value = true) => update((work) => ({ checked: { ...work.checked, [key]: value } }));

  /** One link that opens a website, remembered as "looked at". */
  function engineRow(key, link, numbered) {
    const checkId = nextId('looked');
    const work = getWork();
    const check = h('input', {
      type: 'checkbox', id: checkId, checked: Boolean(work.checked[key]),
      onChange: () => markChecked(key, check.checked)
    });
    const open = externalLink({
      label: link.name,
      href: link.url,
      className: 'btn btn-secondary engine-link',
      onClick: () => { check.checked = true; markChecked(key, true); }
    });
    return h('li', { class: 'engine-row' },
      numbered ? h('span', { class: 'step-number', 'aria-hidden': 'true' }, String(numbered)) : null,
      open,
      h('label', { class: 'check', for: checkId }, check, h('span', null, t('tools.looked'))));
  }

  function toolCard(id, title, hint, bodyNodes) {
    const details = h('details', { class: 'tool-card', 'data-tool': id },
      h('summary', null,
        h('span', { class: 'tool-card-icon' }, icon(TOOL_ICON[id])),
        h('span', { class: 'tool-card-text' },
          h('span', { class: 'tool-card-title' }, title),
          h('span', { class: 'tool-card-hint' }, hint)),
        h('span', { class: 'tool-card-more', 'aria-hidden': 'true' }, icon('next'))),
      h('div', { class: 'tool-card-body' }, bodyNodes));
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      for (const other of cards.values()) if (other !== details) other.open = false;
    });
    cards.set(id, details);
    return details;
  }

  // ---------- whole picture ----------

  function wholeTool() {
    const links = imageSearchLinks(object.imageUrl);
    return toolCard('whole', t('tools.whole.title'), t('tools.whole.hint'), links.length
      ? [
        h('p', null, t('tools.whole.intro')),
        h('ol', { class: 'engine-list' }, links.map((link, index) => engineRow(`whole-${link.id}`, link, index + 1))),
        h('p', { class: 'muted' }, t('tools.whole.tip'))
      ]
      : [notice('info', t('tools.whole.noAddress'))]);
  }

  // ---------- chosen area ----------

  function areaTool() {
    const status = h('p', { class: 'area-status', role: 'status' });
    const result = h('p', { class: 'area-result', role: 'status' });
    const canCopy = supportsImageClipboard();
    const downloadLink = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => download() }, icon('download'), t('tools.area.download'));

    const showStatus = () => {
      status.textContent = viewer?.hasSelection() ? t('tools.area.boxChosen') : t('tools.area.noBox');
    };
    showStatus();
    const previous = selectionChanged;
    selectionChanged = (rect) => { previous(rect); showStatus(); result.textContent = ''; };

    async function download() {
      if (!viewer) return;
      const blob = await viewer.exportArea({ maxSide: 1600 });
      if (!blob) {
        result.textContent = t('tools.area.failed');
        return;
      }
      downloadBlob(blob, 'loupe-area.png');
      result.textContent = t('tools.area.saved');
      announce(t('tools.area.saved'));
    }

    async function copy() {
      if (!viewer) return;
      result.textContent = t('tools.area.working');
      try {
        const pending = viewer.exportArea({ maxSide: 1600 }).then((blob) => {
          if (!blob) throw new Error('empty');
          return blob;
        });
        // the picture is given as a promise: this keeps "copy" working on iPhone and Safari
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': pending })]);
        result.textContent = t('tools.area.copied');
        announce(t('tools.area.copied'));
      } catch {
        result.textContent = t('tools.area.copyFailed');
        downloadLink.hidden = false;
      }
    }

    const links = areaSearchLinks();
    return toolCard('area', t('tools.area.title'), t('tools.area.hint'), [
      h('p', null, t('tools.area.step1')),
      status,
      h('p', null, t('tools.area.step2')),
      h('div', { class: 'actions' },
        canCopy
          ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: copy }, icon('copy'), t('tools.area.copy'))
          : h('button', { type: 'button', class: 'btn btn-secondary', onClick: download }, icon('download'), t('tools.area.download')),
        downloadLink),
      canCopy ? null : notice('info', t('tools.area.noCopy')),
      result,
      h('p', null, t(canCopy ? 'tools.area.step3' : 'tools.area.step3download')),
      h('ol', { class: 'engine-list' }, links.map((link, index) => engineRow(`area-${link.id}`, link, index + 1)))
    ]);
  }

  // ---------- reading the words ----------

  function ocrTool() {
    const textareaId = nextId('words');
    const textarea = h('textarea', {
      id: textareaId, class: 'input', rows: '4', maxlength: '1000', spellcheck: 'false', autocapitalize: 'off',
      placeholder: t('tools.ocr.placeholder')
    });
    textarea.value = getWork().words;
    const textError = h('p', { class: 'field-error', role: 'alert', hidden: true });
    const progress = h('progress', { class: 'progress', max: '100', value: '0', hidden: true, 'aria-label': t('tools.ocr.progress') });
    const state = h('p', { class: 'ocr-state', role: 'status', 'aria-live': 'polite' });
    const stopButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => stopReading() }, t('common.stop'));
    const readButton = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => readNow() }, icon('writing'), t('tools.ocr.read'));
    // when the reader cannot start: go on without it
    const skipButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => skipReading() }, t('tools.ocr.skip'));
    // words read by the machine are used in the search ideas only after the person says they are right
    const confirmButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => confirmWords() }, icon('check'), t('tools.ocr.confirm'));
    let busy = false;

    const updateButtonLabel = () => {
      readButton.replaceChildren(icon('writing'), viewer?.hasSelection() ? t('tools.ocr.readArea') : t('tools.ocr.read'));
    };
    const previous = selectionChanged;
    selectionChanged = (rect) => { previous(rect); updateButtonLabel(); };
    updateButtonLabel();

    function showConfirm() {
      confirmButton.hidden = !(getWork().words && getWork().wordsChecked === false);
    }
    function confirmWords() {
      update({ wordsChecked: true });
      confirmButton.hidden = true;
      refreshWords();
      state.textContent = t('tools.ocr.confirmed');
      announce(t('tools.ocr.confirmed'));
    }
    function skipReading() {
      skipButton.hidden = true;
      state.textContent = '';
      // the card of the words is next: the person can type what they see
      const next = cards.get('words');
      if (next) {
        for (const other of cards.values()) other.open = false;
        next.open = true;
        next.querySelector('input')?.focus();
      }
    }

    let typing = 0;
    textarea.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        // no e-mail address, no @name, no link to a profile, no phone number: the words go into a message for the police
        const checked = checkText(textarea.value, { max: 1000, keepLines: true });
        if (!checked.ok) {
          textError.textContent = t(`found.err.note-${checked.reason}`);
          textError.hidden = false;
          return;
        }
        textError.hidden = true;
        // typed or fixed by the person: these words count as checked
        update({ words: sanitizeWords(textarea.value), wordsChecked: true });
        showConfirm();
        refreshWords();
      }, 400);
    });
    showConfirm();

    function setBusy(value) {
      busy = value;
      readButton.disabled = value;
      stopButton.hidden = !value;
      progress.hidden = !value;
    }

    async function stopReading() {
      await reader.cancel();
      setBusy(false);
      state.textContent = t('tools.ocr.stopped');
    }

    async function readNow() {
      if (!viewer || busy) return;
      setBusy(true);
      state.textContent = t('tools.ocr.preparing');
      skipButton.hidden = true;
      progress.removeAttribute('value'); // spinning while the reader loads
      try {
        const blob = await viewer.exportArea({ filters: true, maxSide: 2600, minSide: 1200 });
        if (!blob) throw new Error('image');
        const found = await reader.read(blob, (stage, fraction) => {
          progress.value = Math.round(fraction * 100);
          state.textContent = stage === 'reading' ? t('tools.ocr.reading', { n: Math.round(fraction * 100) }) : t('tools.ocr.preparing');
        });
        setBusy(false);
        if (found.text) {
          // a picture may show a phone number, an e-mail address or an account of a shop: they are not kept,
          // and the person is told so (nothing is taken out in silence)
          const cleaned = cleanReadText(found.text);
          textarea.value = sanitizeWords(cleaned.text);
          textError.hidden = true;
          update({ words: textarea.value, wordsChecked: false });
          showConfirm();
          refreshWords();
          state.textContent = cleaned.total ? `${t('tools.ocr.done')} ${t('tools.ocr.removed')}` : t('tools.ocr.done');
          announce(state.textContent);
        } else {
          state.textContent = t('tools.ocr.nothing');
          announce(t('tools.ocr.nothing'));
        }
      } catch (error) {
        setBusy(false);
        if (error?.code === 'cancelled') return;
        const unavailable = error?.code === 'unavailable' || error?.code === 'timeout';
        state.textContent = unavailable ? t('tools.ocr.unavailable') : t('tools.ocr.failed');
        skipButton.hidden = false;
        announce(state.textContent);
      }
    }

    return toolCard('ocr', t('tools.ocr.title'), t('tools.ocr.hint'), [
      h('p', null, t('tools.ocr.intro')),
      h('div', { class: 'actions' }, readButton, stopButton, skipButton),
      progress,
      state,
      h('label', { class: 'field-label', for: textareaId }, t('tools.ocr.label')),
      h('p', { class: 'field-hint' }, t('tools.ocr.check')),
      noNameHint(),
      textarea,
      textError,
      h('div', { class: 'actions' }, confirmButton)
    ]);
  }

  // ---------- searching with words ----------

  function wordsTool() {
    const work = getWork();
    const inputId = nextId('query');
    const countryId = nextId('shop-country');
    const kind = work.kind;
    const input = h('input', {
      id: inputId, class: 'input', type: 'text', maxlength: '120', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false'
    });
    const ideas = h('div', { class: 'chips', 'aria-label': t('tools.words.ideas') });
    const webLinks = h('ul', { class: 'button-row' });
    const shopList = h('ul', { class: 'button-row' });
    const mapList = h('ul', { class: 'button-row' });
    const country = h('select', { id: countryId, class: 'select', onChange: () => { update({ shopCountry: country.value }); paintLinks(); } },
      SHOP_COUNTRIES.map((code) => h('option', { value: code }, countryName(code))));
    country.value = SHOP_COUNTRIES.includes(work.shopCountry) ? work.shopCountry : defaultShopCountry(navigator.languages?.length ? navigator.languages : [getLanguage()]);

    // only plausible words: the title, the brand typed by the person, and words the person checked
    const queries = () => buildQueries({
      title: object.title, titleGuessed: object.titleGuessed, words: getWork().words, wordsChecked: getWork().wordsChecked, brand: getWork().brand
    });
    const empty = h('p', { class: 'field-hint', role: 'status' }, t('tools.words.empty'));
    const queryError = h('p', { class: 'field-error', role: 'alert', hidden: true });

    function paintIdeas() {
      const list = queries();
      if (!queryEdited) {
        queryText = list[0]?.text || '';
        input.value = queryText;
      }
      ideas.replaceChildren(...list.map((entry) => h('button', {
        type: 'button', class: 'chip-button',
        onClick: () => { input.value = entry.text; queryText = entry.text; queryEdited = true; paintLinks(); input.focus(); }
      }, entry.text)));
      ideas.hidden = list.length < 2;
      paintLinks();
    }

    function linkItem(key, link) {
      return h('li', null, externalLink({
        label: link.name, href: link.url, className: 'btn btn-secondary',
        onClick: () => markChecked(key, true)
      }));
    }

    function paintLinks() {
      // the words go to other websites: no e-mail, no @name, no link to a profile, no phone number. Nothing is
      // searched (and nothing is kept) while the field holds one; the person is told why.
      const checked = checkText(input.value, { max: 120 });
      if (!checked.ok) {
        queryError.textContent = t(`found.err.note-${checked.reason}`);
        queryError.hidden = false;
        empty.hidden = true;
        for (const list of [webLinks, shopList, mapList]) list.replaceChildren();
        return;
      }
      queryError.hidden = true;
      const q = checked.text;
      empty.hidden = Boolean(q);
      webLinks.replaceChildren(...textSearchLinks(q).map((link) => linkItem(`words-${link.id}`, link)));
      shopList.replaceChildren(...shopLinks(country.value, q, kind).map((link) => linkItem(`shop-${link.id}`, link)));
      mapList.replaceChildren(...mapSearchLinks(q).map((link) => linkItem(`map-${link.id}`, link)));
    }

    input.addEventListener('input', () => { queryEdited = true; queryText = input.value; paintLinks(); });
    refreshWords = paintIdeas;
    paintIdeas();

    const showShops = kind !== 'place';
    const showMaps = kind === 'place' || kind === 'unsure';

    return toolCard('words', t('tools.words.title'), t('tools.words.hint'), [
      h('label', { class: 'field-label', for: inputId }, t('tools.words.label')),
      h('p', { class: 'field-hint' }, t('tools.words.short')),
      noNameHint(),
      input,
      queryError,
      empty,
      ideas,
      h('h3', { class: 'subhead' }, t('tools.words.web')),
      webLinks,
      showShops ? [
        h('h3', { class: 'subhead' }, t('tools.words.shops')),
        h('label', { class: 'field-label', for: countryId }, t('tools.words.country')),
        country,
        shopList
      ] : null,
      showMaps ? [
        h('h3', { class: 'subhead' }, t('tools.words.maps')),
        mapList
      ] : null
    ]);
  }

  // ---------- brand ----------

  function brandTool() {
    const inputId = nextId('brand');
    const input = h('input', { id: inputId, class: 'input', type: 'text', maxlength: '60', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    input.value = getWork().brand;
    const result = h('div', { class: 'brand-result', 'aria-live': 'polite' });
    const button = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => check() }, t('tools.brand.check'));

    input.addEventListener('change', () => { if (saveBrand()) refreshWords(); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); check(); } });

    // the brand goes into a message for the police: no e-mail, no @name, no phone number
    function saveBrand() {
      const checked = checkText(input.value, { max: 60 });
      if (!checked.ok) {
        result.replaceChildren(notice('warning', t(`found.err.note-${checked.reason}`)));
        input.focus();
        return false;
      }
      update({ brand: checked.text });
      return true;
    }

    async function check() {
      const name = input.value.trim();
      if (!name) {
        result.replaceChildren(notice('info', t('tools.brand.empty')));
        input.focus();
        return;
      }
      if (!saveBrand()) return;
      refreshWords();
      button.disabled = true;
      result.replaceChildren(h('p', { role: 'status' }, t('tools.brand.checking')));
      try {
        const data = await lookupBrand(name);
        result.replaceChildren(brandAnswer(data));
      } catch (error) {
        const code = error instanceof ApiError ? error.code : '';
        const key = code === 'limit' ? 'tools.brand.limit' : (code === 'busy' ? 'tools.brand.busy' : 'tools.brand.error');
        result.replaceChildren(notice('warning', t(key)));
      } finally {
        button.disabled = false;
      }
    }

    return toolCard('brand', t('tools.brand.title'), t('tools.brand.hint'), [
      h('label', { class: 'field-label', for: inputId }, t('tools.brand.label')),
      noNameHint(),
      input,
      h('div', { class: 'actions' }, button),
      result
    ]);
  }

  function brandAnswer(data) {
    const origin = [...new Set(data.matches.flatMap((match) => match.originCountries))];
    const sold = data.openFacts?.countriesSold || [];
    const made = data.openFacts?.manufacturingPlaces || [];
    const stores = data.openFacts?.stores || [];
    const nothing = !data.matches.length && !sold.length && !made.length && !stores.length;
    // a check that only half worked is NOT "nothing found"
    if (nothing && data.incomplete) return notice('warning', t('tools.brand.incomplete'));
    if (nothing) return notice('info', t('tools.brand.nothing', { name: data.query }));
    return h('div', { class: 'panel brand-panel' },
      h('h3', null, t('tools.brand.about', { name: data.matches[0]?.label || data.query })),
      data.matches[0]?.description ? h('p', { class: 'muted' }, data.matches[0].description) : null,
      h('dl', { class: 'facts' },
        origin.length ? [h('dt', null, t('tools.brand.origin')), h('dd', null, `${origin.map(prettyCountry).join(', ')} ${t('tools.brand.sourceWikidata')}`)] : null,
        sold.length ? [h('dt', null, t('tools.brand.sold')), h('dd', null, `${sold.map(prettyCountry).join(', ')} ${t('tools.brand.sourceFacts')}`)] : null,
        made.length ? [h('dt', null, t('tools.brand.made')), h('dd', null, `${made.map(prettyCountry).join(', ')} ${t('tools.brand.sourceFacts')}`)] : null,
        stores.length ? [h('dt', null, t('tools.brand.stores')), h('dd', null, `${stores.join(', ')} ${t('tools.brand.sourceFacts')}`)] : null),
      data.incomplete ? notice('warning', t('tools.brand.incomplete')) : null,
      notice('warning', t('tools.brand.warning'))
    );
  }

  function prettyCountry(value) {
    const code = countryCodeFromName(value);
    if (code) return countryName(code);
    return String(value).replace(/^[a-z]{2}:/i, '').replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  // ---------- assemble ----------

  const builders = { whole: wholeTool, area: areaTool, ocr: ocrTool, words: wordsTool, brand: brandTool };
  const toolNodes = order.map((id) => builders[id]());
  cards.get(order[0]).open = true;

  const node = h('div', { class: 'tools-step' },
    helpShortcut(HELP_ID),
    stepHeading(t('tools.title')),
    h('p', { class: 'muted' }, t('tools.intro')),
    viewerHost,
    h('div', { class: 'tool-cards' }, toolNodes),
    h('div', { class: 'actions step-actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: onNext }, t('tools.next'), icon('next')),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: onBack }, icon('back'), t('common.back'))),
    // below the tools, so that the picture stays on the first screen of a phone
    helpBlock({ program, id: HELP_ID }));

  return {
    node,
    dispose() {
      viewer?.destroy();
      reader.dispose();
    }
  };
}
