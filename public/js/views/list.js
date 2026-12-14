// The list of pictures: cards, filters, "pick one for me", official pages, other ways to report.

import { h, icon, announce, replaceChildrenOf } from '../dom.js';
import { t, tn, formatDate } from '../i18n.js';
import { loadObjects, ApiError } from '../api.js';
import { statusOf } from '../store.js';
import { externalLink, languagePicker, notice, pageHeading, statusChip } from '../components.js';
import { HOTLINES } from '../lib/hotlines.js';

let filter = 'all'; // kept while moving around the site

const ORDER = { todo: 1, doing: 0, skipped: 3, done: 4 };

function sortObjects(objects) {
  return [...objects]
    .map((object, index) => ({ object, index }))
    .sort((a, b) => {
      const removedA = a.object.state === 'removed' ? 1 : 0;
      const removedB = b.object.state === 'removed' ? 1 : 0;
      if (removedA !== removedB) return removedA - removedB;
      const statusA = ORDER[statusOf(a.object)] ?? 1;
      const statusB = ORDER[statusOf(b.object)] ?? 1;
      return statusA - statusB || a.index - b.index;
    })
    .map((entry) => entry.object);
}

function pictureBox(object) {
  const box = h('div', { class: 'card-image' });
  if (!object.image) {
    box.append(missingPicture());
    return box;
  }
  const img = h('img', { src: object.image, alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => box.replaceChildren(missingPicture()), { once: true });
  box.append(img);
  return box;
}

function missingPicture() {
  return h('div', { class: 'card-missing' }, icon('question', 'icon icon-large'), h('span', null, t('list.noPicture')));
}

function objectCard(object, program) {
  const status = statusOf(object);
  const removed = object.state === 'removed';
  const badges = [];
  if (object.state === 'new') badges.push(h('span', { class: 'badge badge-new' }, t('list.badgeNew')));
  if (removed) badges.push(h('span', { class: 'badge badge-removed' }, t('list.badgeSolved')));
  badges.push(statusChip(status));
  return h('li', { class: 'card-item' },
    h('a', { class: `card${removed ? ' is-removed' : ''}`, href: `#/o/${encodeURIComponent(object.id)}` },
      pictureBox(object),
      h('div', { class: 'card-body' },
        h('h3', { class: 'card-title' }, object.title || t('list.untitled')),
        h('p', { class: 'card-meta' }, [program?.name, object.reference].filter(Boolean).join(' · ')),
        h('div', { class: 'badges' }, badges),
        removed ? h('p', { class: 'card-hint' }, t('list.removedHint')) : null
      )));
}

function linkOnlySection(programs) {
  if (!programs.length) return null;
  return h('section', { class: 'block', 'aria-labelledby': 'official-title' },
    h('h2', { id: 'official-title' }, t('list.officialTitle')),
    h('p', { class: 'muted' }, t('list.officialIntro')),
    h('ul', { class: 'plain-list' }, programs.map((program) => {
      const explain = t(`list.linkOnly.${program.id}`) !== `list.linkOnly.${program.id}` ? t(`list.linkOnly.${program.id}`) : t('list.linkOnly.default');
      const tipUrl = program.tip?.url && program.tip.url !== program.pageUrl ? program.tip.url : '';
      return h('li', { class: 'panel' },
        h('h3', null, program.name),
        h('p', { class: 'card-meta' }, program.agency),
        h('p', null, explain),
        h('div', { class: 'actions' },
          program.pageUrl ? externalLink({ label: t('list.openOfficial'), href: program.pageUrl, className: 'btn btn-secondary' }) : null,
          tipUrl ? externalLink({ label: t(`list.tip.${program.id}`) !== `list.tip.${program.id}` ? t(`list.tip.${program.id}`) : t('list.sendTip'), href: tipUrl, className: 'btn btn-secondary' }) : null
        ));
    })));
}

function hotlinesSection() {
  return h('section', { class: 'block', 'aria-labelledby': 'report-title' },
    h('h2', { id: 'report-title' }, t('list.reportTitle')),
    h('p', { class: 'muted' }, t('list.reportIntro')),
    h('ul', { class: 'plain-list' }, HOTLINES.map((line) => h('li', { class: 'panel' },
      h('h3', null, t(`hotline.${line.id}.name`)),
      h('p', null, t(`hotline.${line.id}.desc`)),
      h('div', { class: 'actions' }, externalLink({ label: t(`hotline.${line.id}.action`), href: line.url, className: 'btn btn-secondary' }))
    ))));
}

function skeleton() {
  return h('ul', { class: 'cards', 'aria-hidden': 'true' }, [1, 2, 3].map(() =>
    h('li', { class: 'card-item' }, h('div', { class: 'card skeleton' }, h('div', { class: 'card-image' }), h('div', { class: 'card-body' }, h('div', { class: 'skeleton-line' }), h('div', { class: 'skeleton-line short' }))))));
}

export function render({ navigate, rerender }) {
  const content = h('div', { class: 'list-content' });
  const message = h('p', { class: 'pick-message', 'aria-live': 'polite', role: 'status' });
  let snapshot = null;

  function visibleObjects() {
    if (!snapshot) return [];
    const importable = new Set(snapshot.data.programs.filter((p) => !p.linkOnly).map((p) => p.id));
    return snapshot.data.objects.filter((o) => importable.has(o.program) && (filter === 'all' || o.program === filter));
  }

  function pickOne() {
    const open = visibleObjects().filter((o) => o.state !== 'removed' && statusOf(o) === 'todo');
    if (!open.length) {
      message.textContent = t('list.nothingLeft');
      announce(t('list.nothingLeft'));
      return;
    }
    const choice = open[Math.floor(Math.random() * open.length)];
    navigate(`/o/${encodeURIComponent(choice.id)}`);
  }

  function paint() {
    const { programs } = snapshot.data;
    const importable = programs.filter((p) => !p.linkOnly);
    const linkOnly = programs.filter((p) => p.linkOnly);
    const programById = new Map(programs.map((p) => [p.id, p]));
    const objects = sortObjects(visibleObjects());
    const total = snapshot.data.objects.filter((o) => importable.some((p) => p.id === o.program)).length;

    const filterBar = importable.length > 1 && total > 0
      ? h('div', { class: 'filters', role: 'group', 'aria-label': t('list.filterTitle') },
        [{ id: 'all', label: t('list.filterAll') }, ...importable.map((p) => ({ id: p.id, label: p.name }))].map((entry) => h('button', {
          type: 'button',
          class: 'filter',
          'aria-pressed': String(filter === entry.id),
          onClick: () => { filter = entry.id; paint(); announce(t('list.filterChanged', { name: entry.label })); }
        }, entry.label)))
      : null;

    const problems = importable.filter((p) => p.status === 'stale' || (p.status === 'error' && p.count === 0)).map((p) =>
      notice('warning', p.status === 'stale' ? t('list.programStale', { name: p.name }) : t('list.programError', { name: p.name })));

    const offline = snapshot.source === 'cache'
      ? notice('warning', h('p', null, t('list.offline', { date: formatDate(snapshot.savedAt) || '' })),
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => start(true) }, t('common.tryAgain')))
      : null;

    let grid;
    if (!total) {
      grid = notice('info', h('p', null, t('list.empty')));
    } else if (!objects.length) {
      grid = notice('info', h('p', null, t('list.emptyFilter')));
    } else {
      grid = h('ul', { class: 'cards' }, objects.map((object) => objectCard(object, programById.get(object.program))));
    }

    replaceChildrenOf(content,
      offline,
      ...problems,
      total ? h('p', { class: 'muted count' }, tn('list.count', total)) : null,
      filterBar,
      grid,
      linkOnlySection(linkOnly),
      hotlinesSection()
    );
  }

  function showError(error) {
    const code = error instanceof ApiError ? error.code : 'server';
    const key = code === 'offline' ? 'list.errorOffline' : (code === 'bad' ? 'list.errorBad' : 'list.errorServer');
    replaceChildrenOf(content,
      notice('danger', h('p', null, t(key)), h('button', { type: 'button', class: 'btn btn-primary', onClick: () => start(true) }, t('common.tryAgain'))),
      hotlinesSection()
    );
  }

  async function start(force) {
    replaceChildrenOf(content, h('p', { class: 'loading', role: 'status' }, t('common.loadingList')), skeleton());
    try {
      snapshot = await loadObjects({ force });
      paint();
    } catch (error) {
      showError(error);
    }
  }

  const goOnline = () => { if (snapshot?.source === 'cache') start(true); };
  window.addEventListener('online', goOnline);

  const node = h('section', { class: 'list' },
    pageHeading(t('list.title')),
    h('p', { class: 'lead' }, t('list.intro')),
    h('div', { class: 'pick' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: pickOne }, icon('search'), t('list.pickOne')),
      message),
    content,
    h('footer', { class: 'list-footer' },
      h('p', null, h('a', { class: 'link-big', href: '#/how' }, icon('book'), t('home.how'))),
      h('p', null, h('a', { class: 'link-big', href: '#/work' }, icon('folder'), t('work.link'))),
      languagePicker(() => rerender('language')))
  );
  start(false);
  return { title: t('list.title'), node, dispose: () => window.removeEventListener('online', goOnline) };
}
