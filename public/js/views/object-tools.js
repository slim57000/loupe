// Step 2 of the sheet: look closely and search. One card per tool, one open at a time.

import { h, icon, announce, downloadBlob } from '../dom.js';
import { t, getLanguage, countryName } from '../i18n.js';
import { createViewer } from '../tools/viewer.js';
import { createReader } from '../tools/ocr.js';
import { lookupBrand, ApiError } from '../api.js';
import { externalLink, nextId, notice, stepHeading } from '../components.js';
import { imageSearchLinks, areaSearchLinks, textSearchLinks, mapSearchLinks } from '../lib/engines.js';
import { shopLinks, defaultShopCountry, SHOP_COUNTRIES } from '../lib/shops.js';
import { buildQueries } from '../lib/queries.js';
import { sanitizeWords } from '../lib/ocr-clean.js';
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
const TOOL_ICON = { whole: 'search', area: 'select', ocr: 'writing', words: 'search', brand: 'package' };

function supportsImageClipboard() {
  return typeof window.ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function' && window.isSecureContext;
}

/**
 * ctx: { object, program, getWork, update(patch), onNext, onBack }
 * returns { node, dispose }
 */
export function buildToolsStep({ object, getWork, update, onNext, onBack }) {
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
      alt: t('sheet.pictureAlt', { title: object.title || t('list.untitled') }),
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
    const progress = h('progress', { class: 'progress', max: '100', value: '0', hidden: true, 'aria-label': t('tools.ocr.progress') });
    const state = h('p', { class: 'ocr-state', role: 'status', 'aria-live': 'polite' });
    const stopButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true, onClick: () => stopReading() }, t('common.stop'));
    const readButton = h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => readNow() }, icon('writing'), t('tools.ocr.read'));
    let busy = false;

    const updateButtonLabel = () => {
      readButton.replaceChildren(icon('writing'), viewer?.hasSelection() ? t('tools.ocr.readArea') : t('tools.ocr.read'));
    };
    const previous = selectionChanged;
    selectionChanged = (rect) => { previous(rect); updateButtonLabel(); };
    updateButtonLabel();

    let typing = 0;
    textarea.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        update({ words: sanitizeWords(textarea.value) });
        refreshWords();
      }, 400);
    });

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
          textarea.value = sanitizeWords(found.text);
          update({ words: textarea.value });
          refreshWords();
          state.textContent = t('tools.ocr.done');
          announce(t('tools.ocr.done'));
        } else {
          state.textContent = t('tools.ocr.nothing');
          announce(t('tools.ocr.nothing'));
        }
      } catch (error) {
        setBusy(false);
        if (error?.code === 'cancelled') return;
        state.textContent = error?.code === 'unavailable' ? t('tools.ocr.unavailable') : t('tools.ocr.failed');
        announce(state.textContent);
      }
    }

    return toolCard('ocr', t('tools.ocr.title'), t('tools.ocr.hint'), [
      h('p', null, t('tools.ocr.intro')),
      h('div', { class: 'actions' }, readButton, stopButton),
      progress,
      state,
      h('label', { class: 'field-label', for: textareaId }, t('tools.ocr.label')),
      h('p', { class: 'field-hint' }, t('tools.ocr.check')),
      textarea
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

    const queries = () => buildQueries({
      title: object.title, description: object.description, words: getWork().words, brand: getWork().brand
    });

    function paintIdeas() {
      const list = queries();
      if (!queryEdited) {
        queryText = list[0]?.text || object.title || '';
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
      const q = input.value.trim();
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
      input,
      ideas,
      h('h4', { class: 'subhead' }, t('tools.words.web')),
      webLinks,
      showShops ? [
        h('h4', { class: 'subhead' }, t('tools.words.shops')),
        h('label', { class: 'field-label', for: countryId }, t('tools.words.country')),
        country,
        shopList
      ] : null,
      showMaps ? [
        h('h4', { class: 'subhead' }, t('tools.words.maps')),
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

    input.addEventListener('change', () => { update({ brand: input.value.trim().slice(0, 60) }); refreshWords(); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); check(); } });

    async function check() {
      const name = input.value.trim();
      if (!name) {
        result.replaceChildren(notice('info', t('tools.brand.empty')));
        input.focus();
        return;
      }
      update({ brand: name.slice(0, 60) });
      refreshWords();
      button.disabled = true;
      result.replaceChildren(h('p', { role: 'status' }, t('tools.brand.checking')));
      try {
        const data = await lookupBrand(name);
        result.replaceChildren(brandAnswer(data));
      } catch (error) {
        const key = error instanceof ApiError && error.code === 'limit' ? 'tools.brand.limit' : 'tools.brand.error';
        result.replaceChildren(notice('warning', t(key)));
      } finally {
        button.disabled = false;
      }
    }

    return toolCard('brand', t('tools.brand.title'), t('tools.brand.hint'), [
      h('label', { class: 'field-label', for: inputId }, t('tools.brand.label')),
      input,
      h('div', { class: 'actions' }, button),
      result
    ]);
  }

  function brandAnswer(data) {
    const origin = [...new Set(data.matches.flatMap((match) => match.originCountries))];
    const sold = data.openFacts?.countriesSold || [];
    const made = data.openFacts?.manufacturingPlaces || [];
    if (!data.matches.length && !sold.length && !made.length) return notice('info', t('tools.brand.nothing', { name: data.query }));
    return h('div', { class: 'panel brand-panel' },
      h('h4', null, t('tools.brand.about', { name: data.matches[0]?.label || data.query })),
      data.matches[0]?.description ? h('p', { class: 'muted' }, data.matches[0].description) : null,
      h('dl', { class: 'facts' },
        origin.length ? [h('dt', null, t('tools.brand.origin')), h('dd', null, `${origin.map(prettyCountry).join(', ')} ${t('tools.brand.sourceWikidata')}`)] : null,
        sold.length ? [h('dt', null, t('tools.brand.sold')), h('dd', null, `${sold.map(prettyCountry).join(', ')} ${t('tools.brand.sourceFacts')}`)] : null,
        made.length ? [h('dt', null, t('tools.brand.made')), h('dd', null, `${made.map(prettyCountry).join(', ')} ${t('tools.brand.sourceFacts')}`)] : null),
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
    stepHeading(t('tools.title')),
    h('p', { class: 'muted' }, t('tools.intro')),
    viewerHost,
    h('div', { class: 'tool-cards' }, toolNodes),
    h('div', { class: 'actions step-actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: onNext }, t('tools.next'), icon('next')),
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: onBack }, icon('back'), t('common.back'))));

  return {
    node,
    dispose() {
      viewer?.destroy();
      reader.dispose();
    }
  };
}
