// The report: a short English message to copy, and the official page to paste it in. Loupe sends nothing.

import { h, icon, announce } from '../dom.js';
import { t } from '../i18n.js';
import { externalLink, nextId, notice, stepHeading } from '../components.js';
import { buildReport, mailtoLink, telLink, cleanEmail } from '../lib/report.js';

export function buildReportScreen({ object, program, getWork, update, navigate }) {
  const message = h('pre', { class: 'message', tabindex: '0', 'aria-label': t('report.messageLabel'), lang: 'en' });
  const feedback = h('p', { class: 'form-status', role: 'status' });
  const text = () => buildReport({ program, object, work: getWork() });
  const refresh = () => { message.textContent = text(); };
  refresh();

  const tip = (object.tip && (object.tip.url || object.tip.phone || object.tip.email)) ? object.tip : (program?.tip || {});
  const officialUrl = tip.url || object.pageUrl || program?.pageUrl || '';
  const phone = tip.phone ? { label: tip.phone, href: telLink(tip.phone) } : null;
  const subject = `${program?.name || 'Loupe'} - ${object.reference || object.title || ''}`.trim();
  const mailHref = mailtoLink(tip, subject, text());

  async function copy() {
    const value = text();
    try {
      await navigator.clipboard.writeText(value);
      feedback.textContent = t('report.copied');
      announce(t('report.copied'));
    } catch {
      // no clipboard: select the text so a long press or Ctrl+C works
      const range = document.createRange();
      range.selectNodeContents(message);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message.focus();
      feedback.textContent = t('report.copyFailed');
      announce(t('report.copyFailed'));
    }
    update({ reportedAt: new Date().toISOString() });
  }

  const whenId = nextId('when');
  const whereId = nextId('where');
  const whenInput = h('input', { id: whenId, class: 'input', type: 'text', maxlength: '60', autocomplete: 'off', value: getWork().details.when });
  const whereInput = h('input', { id: whereId, class: 'input', type: 'text', maxlength: '80', autocomplete: 'off', value: getWork().details.where });
  const saveDetails = () => {
    update((work) => ({ details: { when: whenInput.value, where: whereInput.value } }));
    refresh();
  };
  whenInput.addEventListener('input', saveDetails);
  whereInput.addEventListener('input', saveDetails);

  const node = h('div', { class: 'report-step' },
    stepHeading(t('report.title', { agency: program?.agency || '' })),
    h('p', { class: 'muted' }, t('report.intro')),
    message,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: copy }, icon('copy'), t('report.copy'))),
    feedback,
    notice('info', h('p', null, h('strong', null, t('report.nothingSent')), ' ', t('report.nothingSentText'))),
    h('h3', { class: 'subhead' }, t('report.whereTitle')),
    h('div', { class: 'actions' },
      officialUrl ? externalLink({ label: t('report.openOfficial'), href: officialUrl, className: 'btn btn-secondary' }) : null,
      phone && phone.href ? h('a', { class: 'btn btn-secondary', href: phone.href }, icon('hand'), t('report.call', { phone: phone.label })) : null,
      mailHref ? h('a', { class: 'btn btn-secondary', href: mailHref }, t('report.email', { address: cleanEmail(tip.email) })) : null),
    h('details', { class: 'more' },
      h('summary', null, t('report.detailsTitle')),
      h('p', { class: 'field-hint warn-hint' }, icon('warning', 'icon icon-small'), t('report.detailsWarning')),
      h('label', { class: 'field-label', for: whenId }, t('report.when')),
      whenInput,
      h('label', { class: 'field-label', for: whereId }, t('report.where')),
      whereInput),
    h('div', { class: 'actions step-actions' },
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { update({ status: 'done' }); navigate('/list'); } }, icon('check'), t('report.finished')),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => navigate(`/o/${encodeURIComponent(object.id)}/ready`) }, icon('back'), t('common.back'))));
  return { node };
}
