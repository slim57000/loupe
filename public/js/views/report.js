// The report: a short English message to copy, and the official page to paste it in. Loupe sends nothing.
// The only people the volunteer may contact are the agency (official page, phone, e-mail). Nobody else.

import { h, icon, announce } from '../dom.js';
import { t } from '../i18n.js';
import { externalLink, nextId, notice, stepHeading } from '../components.js';
import { buildReport, mailtoInfo, telLink, cleanEmail, programLabelEn } from '../lib/report.js';
import { checkText } from '../lib/safety.js';

export function buildReportScreen({ object, program, getWork, update, navigate }) {
  const message = h('pre', { class: 'message', tabindex: '0', 'aria-label': t('report.messageLabel'), lang: 'en' });
  const feedback = h('p', { class: 'form-status', role: 'status' });
  const text = () => buildReport({ program, object, work: getWork() });

  const tip = (object.tip && (object.tip.url || object.tip.phone || object.tip.email)) ? object.tip : (program?.tip || {});
  const officialUrl = tip.url || object.pageUrl || program?.pageUrl || '';
  const phone = tip.phone ? { label: tip.phone, href: telLink(tip.phone) } : null;
  const label = programLabelEn(program);
  const subject = `${label.name || 'Loupe'} - ${object.reference || object.title || ''}`.trim();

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

  // The e-mail link is rebuilt each time the message changes, so it always holds what is on screen.
  const address = cleanEmail(tip.email);
  const mailLink = h('a', { class: 'btn btn-secondary', hidden: true, href: '#' }, t('report.email', { address }));
  const mailWarning = notice('warning',
    h('p', null, t('report.mailTooLong')),
    h('button', { type: 'button', class: 'btn btn-secondary', onClick: copy }, icon('copy'), t('report.copy')));
  mailWarning.hidden = true;

  function refresh() {
    const body = text();
    message.textContent = body;
    const info = mailtoInfo(tip, subject, body);
    mailLink.hidden = !info.href;
    if (info.href) mailLink.href = info.href;
    mailWarning.hidden = !info.truncated;
  }
  refresh();

  // Free details: the same guard as for notes (no e-mail, no @name, no phone number).
  const whenId = nextId('when');
  const whereId = nextId('where');
  const whenError = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const whereError = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const whenInput = h('input', { id: whenId, class: 'input', type: 'text', maxlength: '60', autocomplete: 'off', value: getWork().details.when });
  const whereInput = h('input', { id: whereId, class: 'input', type: 'text', maxlength: '80', autocomplete: 'off', value: getWork().details.where });
  function bindDetail(input, errorElement, field, max) {
    input.addEventListener('input', () => {
      const checked = checkText(input.value, { max });
      if (!checked.ok) {
        errorElement.textContent = t(`found.err.note-${checked.reason}`);
        errorElement.hidden = false;
        return;
      }
      errorElement.hidden = true;
      update((work) => ({ details: { ...work.details, [field]: checked.text } }));
      refresh();
    });
  }
  bindDetail(whenInput, whenError, 'when', 60);
  bindDetail(whereInput, whereError, 'where', 80);

  const node = h('div', { class: 'report-step' },
    stepHeading(label.agency ? t('report.title', { agency: label.agency }) : t('report.titlePlain')),
    object.state === 'removed' ? notice('warning', h('p', null, t('ready.removed'))) : null,
    h('p', { class: 'muted' }, t('report.intro')),
    message,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-xl', onClick: copy }, icon('copy'), t('report.copy'))),
    feedback,
    notice('info', h('p', null, h('strong', null, t('report.nothingSent')), ' ', t('report.nothingSentText'))),
    h('h3', { class: 'subhead' }, t('report.whereTitle')),
    h('p', null, t('report.onlyAgency')),
    h('div', { class: 'actions' },
      officialUrl ? externalLink({ label: t('report.openOfficial'), href: officialUrl, className: 'btn btn-secondary' }) : null,
      phone && phone.href ? h('a', { class: 'btn btn-secondary', href: phone.href }, icon('hand'), t('report.call', { phone: phone.label })) : null,
      mailLink),
    mailWarning,
    h('details', { class: 'more' },
      h('summary', null, t('report.detailsTitle')),
      h('p', { class: 'field-hint warn-hint' }, icon('warning', 'icon icon-small'), t('report.detailsWarning')),
      h('label', { class: 'field-label', for: whenId }, t('report.when')),
      whenInput, whenError,
      h('label', { class: 'field-label', for: whereId }, t('report.where')),
      whereInput, whereError),
    h('div', { class: 'actions step-actions' },
      h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => { update({ status: 'done' }); navigate('/list'); } }, icon('check'), t('report.finished')),
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => navigate(`/o/${encodeURIComponent(object.id)}/ready`) }, icon('back'), t('common.back'))));
  return { node };
}
