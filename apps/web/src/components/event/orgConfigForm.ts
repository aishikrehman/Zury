import { text, shell } from '@/lib/shell';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export interface FormCtx { d: Any; base: string; eventBase: string; creating?: boolean; action: string; submitLabel: string }

export function configFormHtml({ d, base, eventBase, creating = false, action, submitLabel }: FormCtx): string {
  const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
  const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
  const fmtN = (n: unknown) => text.value.formatNumber(n);
  const form: Any = d.form || {};
  const errors: Record<string, string> = d.errors || {};
  const type: string = form.type || d.type;
  const typeDef: Any = d.types[type];
  const can = (p: string) => !!(d.can && d.can[p]);
  const v = (k: string): Any => (form[k] == null ? '' : Array.isArray(form[k]) ? form[k].join('\n') : form[k]);
  const inv = (k: string) => (errors[k] ? ' is-invalid' : '');
  const err = (k: string) => (errors[k] ? `<div class="invalid-feedback d-block">${esc(t(errors[k]))}</div>` : '');
  const on = (k: string) => form[k] === true || form[k] === 'on' || form[k] === 'true';
  const wikiScopeList: string[] | null = d.wikiScopeList;
  const errorCount = Object.keys(errors).length;
  const listVal = (k: string): string[] => ([] as Any[]).concat(form[k] ?? []).flatMap((x) => String(x).split(/[\s,]+/)).filter(Boolean);
  const wikiMode = !!d.wikiMode;
  const marks = new Set<string>(wikiMode ? d.overridden || [] : []);
  const mark = (key: string) => (marks.has(key) ? `<span class="badge bg-orange-lt ms-1">${esc(t('this wiki'))}</span>` : '');
  const pageMode = false;
  const sideTabs = true;
  const extra = !creating ? databasePane(d, base, eventBase) : '';
  const judged = !typeDef || typeDef.entries !== false;
  const dateLabel: Record<string, string> = Object.fromEntries(d.dateFields || []);
  const origin = location.host;
  const names: Record<string, { name: string; localName: string }> = d.wikiNames || {};
  const wikiLocal = (db: string) => { const w = names[db]; if (!w) return db; return text.value.lang.code === 'en' ? w.name : w.localName || w.name; };
  const wikiText = (db: string) => { const w = names[db]; return w ? (w.localName ? `${w.name} · ${w.localName}` : w.name) : db; };
  const steps: [string, string, string][] = [
    ['basics', t('Basic info'), wikiMode ? t('Description, contact and dates') : t('Type, project, name, address and dates')],
    ['participation', t('Participation'), t('Who takes part and how')],
    ['submission', t('Submissions'), t('What can be submitted')],
    ...(judged ? [['judging', t('Review'), t('Who reviews entries and how')] as [string, string, string], ['results', t('Results'), t('What counts, when results show, appeals')] as [string, string, string]] : []),
    ...(creating ? [] : [['prizes', t('Recognition'), t('Prizes, certificates and wiki medals')] as [string, string, string]]),
    ['access', t('Other'), wikiMode ? t('Contact, images and more') : t('Contact, images, visibility, organizers and reviewers')],
    ...(extra ? [['database', t('Database'), t('Where it sits, wikis, downloads and clearing data')] as [string, string, string]] : []),
    ...(creating ? [['review', t('Review'), t('Check everything before creating')] as [string, string, string]] : []),
  ];
  const STEP_ICON: Record<string, string> = { basics: 'info-circle', participation: 'users', submission: 'upload', judging: 'grid-scan', results: 'trophy', aboutpage: 'info-circle', prizes: 'award', access: 'lock', database: 'database' };
  const csrf = esc(shell.csrfToken || '');

  let h = '';
  if (errorCount) h += `\n  <div class="alert alert-danger" role="alert">${esc(tn('Please fix the {n} highlighted field.', 'Please fix the {n} highlighted fields.', errorCount))}</div>\n`;
  h += `\n\n  <div class="row g-4">\n    <div class="col-12">\n      <div class="card z-config${sideTabs ? ' z-side-tabs' : ''}" data-wizard="${pageMode ? 'page' : creating ? 'steps' : 'tabs'}"${creating && !can('deleteAnything') ? ' data-guard' : ''}>\n`;
  h += `        <div class="card-header">\n          <ul class="nav nav-tabs card-header-tabs z-config-tabs" role="tablist">\n`;
  steps.forEach(([key, label, hint], i) => {
    h += `              <li class="nav-item step-item${i === 0 ? ' active' : ''}" role="presentation">\n                <a href="#step-${key}" class="nav-link" data-step-link="${i}" title="${esc(hint)}"><span class="z-step-num"><i class="ti ti-${STEP_ICON[key] || 'point'}"></i></span><span class="z-step-label">${esc(label)}</span></a>\n              </li>\n`;
  });
  h += `          </ul>\n        </div>\n`;
  h += `        <form method="post" action="${esc(action)}" novalidate class="z-form-contents"${!creating && d.contest ? ` data-event-id="${esc(d.contest.id)}"` : ''} data-event-form>\n        <input type="hidden" name="_csrf" value="${csrf}">\n`;
  if (wikiMode) h += `<input type="hidden" id="primaryWiki" value="${esc(v('primaryWiki'))}">`;
  if (!creating && !wikiMode) h += `<input type="hidden" name="type" value="${esc(type)}">`;
  h += `\n        <div class="card-body" data-form-body>\n\n`;

  h += `          <section class="wizard-pane" id="step-basics" data-step="0">\n`;
  if (d.project && !wikiMode) h += `<input type="hidden" name="project" value="${esc(d.project)}">`;
  h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-info-circle me-1"></i>${esc(t('Event'))}</div>\n`;
  let addr = '';
  if (!wikiMode) {
    if (creating && typeDef) {
      h += `                  <div class="z-set-row"><span class="z-set-label">${esc(t('Type of event'))}</span><div class="z-set-control"><input type="hidden" name="type" value="${esc(type)}"><strong>${esc(t(typeDef.label))}</strong></div></div>\n`;
    } else {
      const draftType = !!d.draftType;
      h += `                  <div class="z-set-row"><span class="z-set-label">${esc(t('Type of event'))}</span><div class="z-set-control is-stack">\n                    <div class="d-flex align-items-center gap-2"><strong title="${typeDef ? esc(t(typeDef.description)) : ''}">${typeDef ? esc(t(typeDef.label)) : ''}</strong>${draftType ? `<a class="small" href="#type-change" data-bs-toggle="collapse">${esc(t('Change'))}</a>` : ''}</div>\n`;
      if (draftType) {
        h += `                    <div class="collapse" id="type-change">\n                      <select class="form-select${inv('type')}" id="type" name="type" required data-type-select aria-label="${esc(t('Type of event'))}">\n                        <option value=""${type ? '' : ' selected'}>${esc(t('Choose…'))}</option>\n`;
        for (const [key, td] of Object.entries<Any>(d.types)) {
          h += `                          <option value="${esc(key)}"${type === key ? ' selected' : ''} data-defaults="${esc(JSON.stringify(td.defaults))}" data-namespaces="${esc(td.defaultNamespaces.join(', '))}" data-description="${esc(td.description)}" data-guide-rules="${esc((td.guide || {}).rules || '')}" data-guide-judging="${esc((td.guide || {}).judging || '')}">${esc(td.label)}</option>\n`;
        }
        h += `                      </select>\n                      ${err('type')}\n                    </div>`;
      }
      h += `\n                  </div></div>\n`;
    }
    h += `                <div class="z-set-row is-wide"><label class="z-set-label required" for="title">${esc(t('Title'))}</label><div class="z-set-control is-stack"><input class="form-control${inv('title')}" id="title" name="title" maxlength="200" minlength="3" required value="${esc(v('title'))}" placeholder="${esc(t('e.g. Wiki Loves Monuments 2026 in Bangladesh'))}">${err('title')}</div></div>\n`;
    addr = `                <div class="z-set-row is-wide"><label class="z-set-label" for="slug">${esc(t('Address'))}</label><div class="z-set-control is-stack">\n                  <div class="input-group">\n                    <span class="input-group-text" data-address-prefix data-origin="${esc(origin)}">${esc(origin)}/</span>\n                    <input class="form-control${inv('slug')}" id="slug" name="slug" maxlength="80" value="${esc(v('slug'))}" placeholder="${esc(t('made-from-the-title'))}" data-slug>\n                  </div>\n                  <div class="form-hint" data-address-hint></div>\n                  <div data-address-status aria-live="polite"></div>\n                  ${err('slug')}\n                </div></div>\n`;
  }
  h += `              <div class="z-set-row is-wide"><label class="z-set-label" for="description">${esc(t('Description'))}${mark('contest.description')}</label><div class="z-set-control is-stack"><textarea class="form-control${inv('description')}" id="description" name="description" rows="5" maxlength="5000">${esc(v('description'))}</textarea>${err('description')}</div></div>\n            </div>\n`;
  if (!wikiMode) {
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-world me-1"></i>${esc(t('Project'))}</div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label required" for="primaryWiki">${esc(t('Wiki'))}${wikiScopeList ? `<small class="d-block text-secondary fw-normal">${esc(t('You can use: {list}', { list: wikiScopeList.length ? wikiScopeList.map(wikiLocal).join(', ') : t('none') }))}${esc(form.primaryWiki && !wikiScopeList.includes(form.primaryWiki) ? t(' (or keep the current one)') : '')}</small>` : ''}</label><div class="z-set-control is-stack">\n                <select class="form-select${inv('primaryWiki')}" id="primaryWiki" name="primaryWiki" data-picker="wiki" data-bare required data-family="${esc(d.project || '')}" aria-label="${esc(t('Project site'))}">\n                  ${v('primaryWiki') ? `<option value="${esc(v('primaryWiki'))}" selected>${esc(wikiText(v('primaryWiki')))}</option>` : ''}\n                </select>\n                <input type="hidden" name="language" id="language" value="${esc(v('language'))}">\n                ${err('primaryWiki')}${err('language')}\n              </div></div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label" for="category">${esc(t('Project category'))}</label><div class="z-set-control">\n                <select class="form-select" id="category" name="category">\n                  <option value="">${esc(t('Choose…'))}</option>\n                  ${Object.entries<string>(d.projectCategories).map(([key, label]) => `<option value="${esc(key)}"${v('category') === key ? ' selected' : ''}>${esc(label)}</option>`).join('')}\n                </select>\n              </div></div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label" for="seriesSlug">${esc(t('Part of'))}</label><div class="z-set-control is-stack">\n                <select class="form-select${inv('seriesSlug')}" id="seriesSlug" name="seriesSlug" data-picker="series" placeholder="${esc(t('e.g. Wiki Loves Monuments'))}">\n                  ${v('seriesSlug') ? `<option value="${esc(v('seriesSlug'))}" selected>${esc(v('seriesSlug'))}</option>` : ''}\n                </select>\n                ${err('seriesSlug')}\n              </div></div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label" for="edition">${esc(t('Edition'))}</label><div class="z-set-control is-stack">\n                <select class="form-select${inv('edition')}" id="edition" name="edition" data-current="${esc(v('edition'))}" data-none-label="${esc(t('Directly under the series'))}">\n                  <option value="">${v('seriesSlug') ? esc(t('Directly under the series')) : '—'}</option>\n                  ${v('edition') ? `<option value="${esc(v('edition'))}" selected>${esc(v('edition'))}</option>` : ''}\n                </select>\n                ${err('edition')}\n              </div></div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label" for="previousEditionUrl">${esc(t('Previous edition'))}</label><div class="z-set-control is-stack"><input class="form-control${inv('previousEditionUrl')}" id="previousEditionUrl" name="previousEditionUrl" value="${esc(v('previousEditionUrl'))}" placeholder="${esc(t('https://…'))}">${err('previousEditionUrl')}</div></div>\n${addr}            </div>\n`;
  }
  const tzNow = v('timezone');
  const tmFmt = new Intl.DateTimeFormat(text.value.lang.locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone: 'UTC' });
  const two = new Intl.NumberFormat(text.value.lang.locale, { minimumIntegerDigits: 2 });
  h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-calendar me-1"></i>${esc(t('Dates'))}</div>\n              \n              \n              \n`;
  h += `              <div class="z-set-row"><label class="z-set-label required" for="timezone">${esc(t('Time zone'))}${mark('contest.timezone')}</label><div class="z-set-control is-stack">\n                <select class="form-select${inv('timezone')}" id="timezone" name="timezone" required${tzNow ? '' : ' data-tz-auto'}>\n                  `;
  h += (d.dayOptions as Any[]).map((o) => { const sign = o.offset < 0 ? '−' : '+'; const ab = Math.abs(o.offset); return `<option value="${esc(o.zone)}" data-off="${o.offset}" data-start="${esc(tmFmt.format(new Date(Date.UTC(2026, 0, 2) - o.offset * 6e4)))} UTC"${(tzNow ? tzNow === o.zone : o.zone === 'UTC') ? ' selected' : ''}>UTC${sign}${two.format(Math.floor(ab / 60))}:${two.format(ab % 60)}</option>`; }).join('');
  h += `\n                </select>\n                <small class="form-hint mt-1">${esc(t('Day starts'))}: <span data-day-start></span></small>\n                ${err('timezone')}\n              </div></div>\n`;
  for (const key of ['startDate', 'endDate']) {
    h += `                <div class="z-set-row"><label class="z-set-label" for="${key}">${esc(t(dateLabel[key]))}${mark('contest.' + key)}</label><div class="z-set-control is-stack"><input type="datetime-local" class="form-control${inv(key)}" id="${key}" name="${key}" value="${esc(v(key))}">${err(key)}</div></div>\n`;
  }
  h += `            </div>\n`;
  if (!wikiMode) {
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-eye me-1"></i>${esc(t('Who can see the event'))}</div>\n`;
    h += `              <div class="z-set-row"><label class="z-set-label" for="visibility">${esc(t('Who can see the event'))}<small class="d-block text-secondary fw-normal"><span data-show-when="visibility:public">${esc(t('Anyone can see it once published.'))}</span><span data-show-when="visibility:unlisted">${esc(t('Not listed anywhere; opens from its link.'))}</span><span data-show-when="visibility:private">${esc(t('Only people with a role in the event.'))}</span></small></label><div class="z-set-control">\n                <select class="form-select" id="visibility" name="visibility">\n                  <option value="public"${!['private', 'unlisted'].includes(v('visibility')) ? ' selected' : ''}>${esc(t('Public'))}</option>\n                  <option value="unlisted"${v('visibility') === 'unlisted' ? ' selected' : ''}>${esc(t('Link only'))}</option>\n                  <option value="private"${v('visibility') === 'private' ? ' selected' : ''}>${esc(t('Members only'))}</option>\n                </select>\n              </div></div>\n`;
    h += `            </div>\n`;
  }
  if (!wikiMode) {
    h += `            <div class="z-set-list">\n              <div class="z-set-head"><i class="ti ti-photo me-1"></i>${esc(t('Images'))}</div>\n`;
    for (const [key, label] of [['logoUrl', 'Logo'], ['bannerUrl', 'Banner']]) {
      const src = v(key);
      h += `                <div class="z-set-row"><label class="z-set-label" for="${key}">${esc(t(label))}</label><div class="z-set-control is-stack"><div class="z-img-field"><input class="form-control${inv(key)}" id="${key}" name="${key}" value="${esc(src)}" placeholder="${esc(t('File:Banner.svg'))}" data-img-url><span class="z-img-prev${key === 'bannerUrl' ? ' is-wide' : ''}">${/^https:\/\//.test(src) ? `<img src="${esc(src)}" alt="" loading="lazy">` : '<i class="ti ti-photo"></i>'}</span></div>${err(key)}</div></div>\n`;
    }
    h += `            </div>\n`;
  }
  h += `          </section>\n\n`;

  let talkHtml = '';
  let peopleHtml = '';
  if (!wikiMode) {
    let h = '';
    if (creating) {
      for (const [k, label] of [['organizers', 'Co-organizers'], ['jury', 'Reviewers']]) {
        h += `                <div class="z-set-row"><label class="z-set-label" for="${k}">${esc(t(label))}</label><div class="z-set-control is-stack">\n                  <select class="form-select" id="${k}" name="${k}" multiple data-picker="user" placeholder="${esc(t('Search Wikimedia users…'))}">\n                    ${([] as Any[]).concat(form[k] || []).filter(Boolean).map((u) => `<option value="${esc(u)}" selected>${esc(u)}</option>`).join('')}\n                  </select>\n                </div></div>\n`;
      }
    } else {
      h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Organizers, reviewers and participants'))}</span><div class="z-set-control"><a class="btn" href="${esc(base)}/participants"><i class="ti ti-users me-1"></i>${esc(t('People'))}</a></div></div>\n`;
    }
    peopleHtml = h;
  }
  h += panesHtml({ d, form, errors, type, typeDef, judged, eventBase: creating ? '' : eventBase, contestId: creating ? null : d.contest && d.contest.id, resultsStep: steps.findIndex(([k]) => k === 'results'), talk: (x: string) => { talkHtml = x; }, peopleHtml, v, on, inv, err, listVal, t });

  if (!creating) {
    const prizeRows = String(form.extras_prizes || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => { const i = l.indexOf('|'); return i >= 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : ['', l.trim()]; });
    h += `\n          \n          <section class="wizard-pane d-none" id="step-prizes" data-step="${steps.findIndex(([k]) => k === 'prizes')}">\n            \n            <textarea name="extras_prizes" id="extras_prizes" hidden>${esc(form.extras_prizes || '')}</textarea>\n            <div class="z-set-list">\n              <div class="z-set-head" title="${esc(t('Shown on the event’s About page, in this order.'))}"><i class="ti ti-trophy me-1"></i>${esc(t('Prizes'))}</div>\n              <div class="z-prize-rows" data-prize-rows>\n`;
    (prizeRows.length ? prizeRows : [['', '']]).forEach(([place, prize], i) => {
      h += `                  <div class="z-prize-row" data-prize-row>\n                    <span class="z-prize-n" data-prize-n>${esc(fmtN(i + 1))}</span>\n                    <input class="form-control" data-prize-place value="${esc(place)}" placeholder="${esc(t('Place, e.g. 1st'))}" aria-label="${esc(t('Place'))}">\n                    <input class="form-control" data-prize-text value="${esc(prize)}" placeholder="${esc(t('Prize, e.g. a book voucher'))}" aria-label="${esc(t('Prize'))}">\n                    <button type="button" class="btn btn-icon btn-ghost-secondary" data-prize-remove title="${esc(t('Remove'))}" aria-label="${esc(t('Remove'))}"><i class="ti ti-x"></i></button>\n                  </div>\n`;
    });
    h += `              </div>\n              <button type="button" class="btn btn-ghost-primary btn-sm z-prize-add" data-prize-add><i class="ti ti-plus me-1"></i>${esc(t('Add a place'))}</button>\n            </div>\n            \n            <div class="z-set-list">\n              <div class="z-set-head"><i class="ti ti-certificate me-1"></i>${esc(t('Certificates and wiki medals'))}</div>\n`;
    if (judged) h += `              <div class="z-set-row"><label class="z-set-label" for="certificateMin">${esc(t('Accepted entries for a certificate'))}</label><div class="z-set-control"><input type="number" min="0" max="10000" step="1" class="form-control z-num-sm" id="certificateMin" name="certificateMin" value="${esc(form.certificateMin == null || form.certificateMin === '' ? 1 : form.certificateMin)}" title="${esc(t('0: no certificate'))}"></div></div>\n`;
    h += `              <div class="z-set-row z-set-go"><span class="z-set-label">${esc(t('Designs and publishing'))}</span><div class="z-set-control"><a class="btn btn-icon" href="${esc(base)}/certificates" title="${esc(t('Certificates go out only when you publish them; once out, they stay.'))}"><i class="ti ti-arrow-right"></i></a></div></div>\n`;
    h += `              <div class="z-set-row z-set-go"><span class="z-set-label">${esc(t('Wiki medals'))}</span><div class="z-set-control"><a class="btn btn-icon" href="${esc(base)}/certificates#medals" title="${esc(t('Wiki medals'))}"><i class="ti ti-arrow-right"></i></a></div></div>\n            </div>\n          </section>\n`;
  }

  h += `\n          <section class="wizard-pane d-none" id="step-access" data-step="${steps.findIndex(([k]) => k === 'access')}">\n            \n            <input type="hidden" name="extras_present" value="1">\n`;
  if (!wikiMode) {
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-building-community me-1"></i>${esc(t('Organized by'))}</div>\n              \n              \n`;
    const asList = (k: string): string[] => (Array.isArray(form[k]) ? form[k] : form[k] ? [form[k]] : []);
    for (const [role, label] of [['organizer', 'Organizers'], ['partner', 'Partners'], ['sponsor', 'Sponsors']]) {
      const chosen = [...asList('org_' + role), ...(role === 'partner' ? asList('org_supporter') : [])];
      h += `                <div class="z-set-row"><label class="z-set-label" for="org_${role}">${esc(t(label))}</label><div class="z-set-control is-stack">\n                  <select class="form-select${inv('organizingCommunity')}" id="org_${role}" name="org_${role}" multiple data-picker="community" placeholder="${esc(t('Choose or type a name…'))}">\n                    ${chosen.map((n) => `<option value="${esc(n)}" selected>${esc(n)}</option>`).join('')}\n                  </select>\n                  ${role === 'organizer' ? `${err('organizingCommunity')}<div class="form-hint" data-inherited-groups hidden title="${esc(t('From the series'))}"><i class="ti ti-arrow-down-right me-1"></i><span></span></div>` : ''}\n                </div></div>\n`;
    }
    h += `            </div>\n`;
  }
  h += talkHtml;
  const ct: Any = (() => { try { const x = JSON.parse(v('contactInfo') || ''); return x && typeof x === 'object' ? x : { page: v('contactInfo') }; } catch { return { page: v('contactInfo') || '' }; } })();
  h += `            <div class="z-set-list">\n              <div class="z-set-head"><i class="ti ti-address-book me-1"></i>${esc(t('Contact'))}</div>\n`;
  for (const [k, label, , ph] of [['page', 'Contact page', 'message-circle', 'https://…'], ['eventPage', 'On-wiki event page', 'brand-wikipedia', 'https://…'], ['email', 'Email', 'mail', ''], ['phone', 'Phone', 'phone', ''], ['website', 'Website', 'world-www', 'https://…']]) {
    h += `                <div class="z-set-row"><label class="z-set-label" for="contact_${k}">${esc(t(label))}</label><div class="z-set-control"><input class="form-control" id="contact_${k}" name="contact_${k}" maxlength="300" value="${esc(ct[k] || '')}"${k === 'email' ? ' type=email' : k === 'phone' ? ' type=tel' : ''}${ph ? ` placeholder=${ph}` : ''}></div></div>\n`;
  }
  h += `              ${err('contactInfo')}\n            </div>\n          </section>\n`;
  if (creating) h += `            <section class="wizard-pane d-none" id="step-review" data-step="${steps.length - 1}">\n              <h3 class="mb-3"><i class="ti ti-checklist me-2"></i>${esc(t('Review'))}</h3>\n              <div data-review></div>\n            </section>\n`;
  h += `\n        </div>\n\n        <div class="card-footer d-flex align-items-center" data-form-footer>\n`;
  if (creating) {
    h += `            <button type="button" class="btn" data-wizard-back><i class="ti ti-arrow-left me-1"></i>${esc(t('Back'))}</button>\n            <span class="text-secondary small mx-auto" data-wizard-count></span>\n            <button type="button" class="btn btn-primary" data-wizard-next>${esc(t('Next'))}<i class="ti ti-arrow-right ms-1"></i></button>\n            <button type="submit" class="btn btn-primary d-none" data-wizard-submit><i class="ti ti-check me-1"></i>${esc(t(submitLabel))}</button>\n`;
  } else {
    h += `            <button type="submit" class="btn btn-primary ms-auto"><i class="ti ti-device-floppy me-1"></i>${esc(t(submitLabel))}</button>\n`;
  }
  h += `        </div>\n        </form>\n`;
  if (extra) h += `          <section class="wizard-pane card-body z-extra-pane d-none" id="step-database" data-step="${steps.findIndex(([k]) => k === 'database')}" data-outside>${extra}</section>\n`;
  h += `      </div>\n    </div>\n  </div>`;
  return quiet(h);
}

function panesHtml(x: { d: Any; form: Any; errors: Record<string, string>; type: string; typeDef: Any; judged: boolean; eventBase: string; contestId: number | null; resultsStep: number; talk: (x: string) => void; peopleHtml: string; v: (k: string) => Any; on: (k: string) => boolean; inv: (k: string) => string; err: (k: string) => string; listVal: (k: string) => string[]; t: (s: string, v?: Record<string, unknown>) => string }): string {
  const { d, form, type, typeDef, judged, eventBase, contestId, resultsStep, talk, peopleHtml, v, on, inv, err, listVal, t } = x;
  const hasPage = !!(eventBase && contestId);
  const row = (label: string, control: string, show = '') => `<div class="z-set-row"${show ? ` data-show-when="${show}"` : ''}><span class="z-set-label">${esc(t(label))}</span><div class="z-set-control">${control}</div></div>`;
  const selList = (name: string, options: [string | number, string][], current: unknown, attrs = '') => `<select class="form-select" id="${name}" name="${name}"${attrs}>${options.map(([k, l]) => `<option value="${esc(k)}"${String(current) === String(k) ? ' selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`;
  const CHOICE_ART: Record<string, Record<string, [string, string]>> = {
    articleKind: { new: ['file-plus', 'Created during the event'], both: ['trending-up', 'New, or expanded during the event'], any: ['files', 'Any article, old or new'] },
    rankBy: { articles: ['file-check', 'Count of accepted articles'], words: ['align-left', 'Words in accepted articles'], points: ['star', 'The reviewers’ points'], both: ['stack-2', 'Words, then articles'] },
  };
  const OPT_SHOW: Record<string, Record<string, string>> = { rankBy: { points: 'reviewMethodChoice:stars,number,anynumber,marks' } };
  const ONS = ['on', 'yes', 'true'];
  const OFFS = ['off', 'no', 'false', ''];
  const sel = (name: string, options: [string | number, string][], current: unknown, attrs = ''): string => {
    if (attrs) return selList(name, options, current, attrs);
    const art = CHOICE_ART[name];
    if (art) {
      const show = OPT_SHOW[name] || {};
      return `<div class="z-pick"><select class="form-select" id="${name}" name="${name}">${options.map(([k, l]) => `<option value="${esc(k)}"${String(current) === String(k) ? ' selected' : ''}${show[k] ? ` data-show-when="${show[k]}"` : ''}>${esc(t(l))}</option>`).join('')}</select></div>`;
    }
    const keys = options.map(([k]) => String(k));
    if (options.length === 2 && keys.some((k) => ONS.includes(k)) && keys.some((k) => OFFS.includes(k)) && options.every(([, l]) => ['Yes', 'No', 'On', 'Off'].includes(l))) {
      const onKey = keys.find((k) => ONS.includes(k))!; const offKey = keys.find((k) => OFFS.includes(k))!;
      const isOn = String(current) === onKey;
      return `<label class="form-check form-switch z-switch m-0"><input type="hidden" name="${name}" value="${isOn ? onKey : offKey}" data-switch-val><input class="form-check-input" type="checkbox"${isOn ? ' checked' : ''} data-switch data-on="${onKey}" data-off="${offKey}" aria-label="${esc(t(options.find(([k]) => String(k) === onKey)![1]))}"></label>`;
    }
    return selList(name, options, current);
  };
  const warnRaw: Any = form.type_warnOnly;
  const warn: string[] = (Array.isArray(warnRaw) ? warnRaw : String(warnRaw || '').split(/[\n,]/)).map((x: Any) => String(x).trim()).filter(Boolean);
  const ruleState = (key: string, isOff: boolean) => (isOff ? 'off' : warn.includes(key) ? 'warn' : 'on');
  const need = (key: string, isOff: boolean) => { if (type !== 'writing') return ''; const st = ruleState(key, isOff); return `<label class="form-check form-switch m-0 z-rule-tg" title="${esc(t('Rule'))}"><input type="hidden" name="rule3_${key}" value="${st}" data-rule3-val><input class="form-check-input" type="checkbox" data-rule3 data-on="${st === 'warn' ? 'warn' : 'on'}"${st === 'off' ? '' : ' checked'} aria-label="${esc(t('Rule'))}"></label>`; };
  const pv = (k: string, def: string) => (v('participation_' + k) !== undefined && v('participation_' + k) !== '' ? v('participation_' + k) : def);
  const tvRaw = (k: string): Any => form['type_' + k];
  const tOn = (k: string) => { const y = tvRaw(k); return y === true || y === 'on' || y === 'true'; };
  const ruleOf = (k: string, def: unknown) => (v('rule_' + k) || def);
  const feat = (icon: string, tone: string, label: string, hint: string, control: string, show = '') => `<div class="z-feat"${show ? ` data-show-when="${show}"` : ''}><span class="z-feat-ico is-${tone}"><i class="ti ti-${icon}"></i></span><span class="z-feat-txt"><b>${esc(t(label))}</b>${hint ? `<small>${esc(t(hint))}</small>` : ''}</span><span class="z-feat-ctl">${control}</span></div>`;
  const featHead = (icon: string, label: string) => `<div class="z-feat-head"><i class="ti ti-${icon}"></i>${esc(t(label))}</div>`;
  const isText = ['writing', 'editathon'].includes(type);
  const isPhotoT = ['photo', 'photowalk'].includes(type);
  const hasEntries = !typeDef || typeDef.entries !== false;
  const ENTRY_NOUN: Record<string, string> = { photo: 'Photos', photowalk: 'Photos', data: 'Items', audio: 'Recordings', proofread: 'Pages', glam: 'Files', digitization: 'Files' };
  CHOICE_ART.rule_submitVia = { zury: ['user-up', 'Each participant submits their own'], organizers: ['users-group', 'Only the organizers add entries: by hand or a batch import'], fountain: ['droplet', 'Entries come from the event on Fountain'], feather: ['feather', 'Entries come from the event on Feather'] };
  if (!isText) CHOICE_ART.rankBy = { articles: ['file-check', 'Count of accepted entries'], points: ['star', 'The reviewers’ points'] };
  const CHECK_HINT = isPhotoT ? ['Is the photo clear?', 'Is there a copyright problem?'] : isText ? ['Is the article well sourced?', 'Is it machine translated?'] : type === 'data' ? ['Are the statements referenced?', 'Is it a duplicate?'] : ['Does the entry follow the rules?', 'Is there a copyright problem?'];
  const FIELD_ICON: Record<string, string> = { autoFind: 'search', maxEntriesPerParticipant: 'stack-2', minResolutionMegapixels: 'dimensions', requiredCategory: 'category', autoFromCategory: 'download', uploadCampaign: 'upload', uploadedDuringEventOnly: 'calendar-time', freeLicenceOnly: 'license', ownWorkOnly: 'user-check', excludeTeam: 'users-minus', awardCategories: 'award', warnOnly: 'alert-triangle', entityTypes: 'database', lexemeLanguage: 'language', minSenses: 'list-numbers', minForms: 'forms', createdDuringEventOnly: 'calendar-plus', requiredProperties: 'tags', minStatements: 'list-details', audioFormats: 'file-music', minDurationSeconds: 'clock', trackNewArticles: 'file-plus', trackEdits: 'pencil', minBytesChanged: 'ruler', requiredSections: 'section', topics: 'bookmarks', minSessionsForCertificate: 'certificate', levels: 'stairs-up', meetingPoint: 'map-pin', indexPages: 'book', minQualityLevel: 'rosette', editedDuringEventOnly: 'calendar-time', pointsProofread: 'star', pointsValidated: 'star-filled', partnerInstitution: 'building-bank', collectionName: 'books', allowedLicenses: 'license', holdingInstitution: 'building-bank', targetPages: 'target', fileFormats: 'file-type-pdf' };
  const WHO_SHOW = 'participation_who:anyone,members,onwiki,campaign';
  const dateRow = (key: string, label: string, show: string, hint = '') => `<div class="z-set-row"${show ? ` data-show-when="${show}"` : ''}><label class="z-set-label" for="${key}">${esc(t(label))}${hint ? `<small class="d-block text-secondary">${esc(t(hint))}</small>` : ''}</label><div class="z-set-control is-stack"><input type="datetime-local" class="form-control${inv(key)}" id="${key}" name="${key}" value="${esc(v(key) || '')}">${err(key)}</div></div>\n`;
  const synced = d.syncFrom === 'feather' ? 'Feather' : d.syncFrom ? 'Fountain' : '';
  let h = '';

  h += `          \n          <section class="wizard-pane d-none" id="step-participation" data-step="1">\n            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-users me-1"></i>${esc(t('Who can take part'))}</div>\n`;
  h += `              ${row('Participants', sel('participation_who', [['anyone', 'Anyone'], ['members', 'Chosen members'], ['onwiki', 'Listed on a wiki page'], ['campaign', 'Registered for the Wikimedia event'], ['hashtag', 'By hashtag or category']], pv('who', 'anyone')))}\n`;
  h += `              <div class="z-set-row" data-show-when="participation_who:onwiki"><span class="z-set-label">${esc(t('Sign-up page'))}</span><div class="z-set-control"><input class="form-control${inv('participation_page')}" name="participation_page" maxlength="255" value="${esc(v('participation_page') || '')}" placeholder="${esc(t('e.g. Wikipedia:Event/Participants'))}">${err('participation_page')}</div></div>\n`;
  h += `              <div class="z-set-row" data-show-when="participation_who:campaign"><span class="z-set-label">${esc(t('Wikimedia event'))}</span><div class="z-set-control"><input class="form-control${inv('participation_event')}" name="participation_event" maxlength="400" value="${esc(v('participation_event') || '')}" placeholder="${esc(t('Event page link, Event:… or its number'))}">${err('participation_event')}</div></div>\n`;
  h += `              <div class="z-set-row" data-show-when="participation_who:hashtag"><label class="z-set-label" for="participation_hashtags">${esc(t('Hashtags'))}</label><div class="z-set-control is-stack"><input class="form-control${inv('participation_hashtags')}" id="participation_hashtags" name="participation_hashtags" maxlength="600" value="${esc(v('participation_hashtags') || '')}" placeholder="#WPWP">${err('participation_hashtags')}<div class="form-hint">${esc(t('Whoever writes it in an edit summary is a participant; nobody needs to join.'))}</div></div></div>\n`;
  h += `              <div class="z-set-row" data-show-when="participation_who:hashtag"><label class="z-set-label" for="trackCategories">${esc(t('Categories'))}</label><div class="z-set-control is-stack"><textarea class="form-control${inv('trackCategories')}" id="trackCategories" name="trackCategories" rows="2" placeholder="${esc(t('One category per line, without the prefix'))}">${esc(v('trackCategories') || '')}</textarea>${err('trackCategories')}<div class="form-hint">${esc(t('Whoever puts an article in one of them during the event is a participant too.'))}</div></div></div>\n`;
  if (isText && hasEntries) h += `              <div class="z-set-row" data-show-when="participation_who:hashtag"><span class="z-set-label">${esc(t('Entries by themselves'))}<small class="d-block text-secondary">${esc(t('A participant’s article edited with the hashtag, or put in one of the categories, comes in as their entry, checked by the rules above.'))}</small></span><div class="z-set-control"><label class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" name="type_autoEntries"${tOn('autoEntries') ? ' checked' : ''} aria-label="${esc(t('Entries by themselves'))}"><span class="form-check-label">${esc(t('Turned on'))}</span></label></div></div>\n`;
  h += `              <div class="z-set-row" data-show-when="participation_who:members"><span class="z-set-label">${esc(t('Members'))}</span><div class="z-set-control"><textarea class="form-control${inv('participation_users')}" name="participation_users" rows="3" placeholder="${esc(t('One username per line'))}">${esc(v('participation_users') || '')}</textarea>${err('participation_users')}</div></div>\n`;
  h += `              <div class="z-set-row z-set-wide" data-show-when="participation_who:members,onwiki,campaign"><span class="z-set-label">${esc(t('Others may join too'))}</span><div class="z-set-control">${sel('participation_outsiders', [['', 'No'], ['on', 'Yes']], v('participation_outsiders') ? 'on' : '')}</div></div>\n`;
  h += `              <div class="z-set-row z-set-wide"><span class="z-set-label">${esc(t('Organizers and reviewers may also take part'))}</span><div class="z-set-control">${sel('allowJuryParticipation', [['', 'No'], ['on', 'Yes']], on('allowJuryParticipation') ? 'on' : '')}</div></div>\n              \n`;
  h += `              <div class="z-set-head" data-show-when="${WHO_SHOW};rule_submitVia:zury"><i class="ti ti-id-badge-2 me-1"></i>${esc(t('Registration'))}</div>\n`;
  h += `              ${row('Registration open', sel('participation_regWindow', [['any', 'Any time'], ['event', 'While the event runs']], pv('regWindow', 'any')), WHO_SHOW + ';rule_submitVia:zury')}\n`;
  h += `              ${row('Registration', sel('participation_reg', [['auto', 'Automatic (on the first entry)'], ['required', 'Required first']], pv('reg', 'auto')), 'participation_who:anyone;rule_submitVia:zury')}\n`;
  h += `              ${dateRow('registrationClosesAt', 'Registration closes', `${WHO_SHOW};rule_submitVia:zury`, 'Left empty: open until the event ends')}`;
  h += `              <div class="z-set-row" data-show-when="participation_who:anyone;participation_reg:required;rule_submitVia:zury|participation_who:onwiki,campaign;rule_submitVia:zury|participation_who:members;participation_outsiders:on;rule_submitVia:zury"><span class="z-set-label">${esc(t('Ask when registering'))}</span><div class="z-set-control z-set-inline">\n                ${Object.entries<string>(d.ask || {}).map(([k, label]) => `<label class="form-check form-check-inline mb-0"><input class="form-check-input" type="checkbox" name="participation_ask" value="${esc(k)}"${([] as Any[]).concat(form.participation_ask || []).includes(k) ? ' checked' : ''}><span class="form-check-label">${esc(t(label))}</span></label>`).join('')}\n              </div></div>\n`;
  h += `              <div class="z-set-head"><i class="ti ti-user-check me-1"></i>${esc(t('Extra conditions'))}</div>\n`;
  h += `              <div class="z-set-row"><span class="z-set-label">${esc(t('Account created'))}</span><div class="z-set-control d-flex gap-2"><input type="date" class="form-control" id="participation_createdAfter" name="participation_createdAfter" value="${esc(pv('createdAfter', ''))}" aria-label="${esc(t('Account created after'))}" title="${esc(t('Account created after'))}"><input type="date" class="form-control" id="participation_createdBefore" name="participation_createdBefore" value="${esc(pv('createdBefore', ''))}" aria-label="${esc(t('Account created before'))}" title="${esc(t('Account created before'))}"></div></div>\n`;
  h += `              <div class="z-set-row"><label class="z-set-label" for="minAccountAgeDays">${esc(t('Account at least (days old)'))}</label><div class="z-set-control is-stack"><input type="number" min="0" max="36500" class="form-control z-num-sm${inv('minAccountAgeDays')}" id="minAccountAgeDays" name="minAccountAgeDays" value="${esc(v('minAccountAgeDays') === '0' ? '' : v('minAccountAgeDays') || '')}" placeholder="${esc(t('No limit'))}">${err('minAccountAgeDays')}</div></div><div class="z-set-row"><label class="z-set-label" for="minEditCount">${esc(t('Edits across Wikimedia, at least'))}</label><div class="z-set-control is-stack"><input type="number" min="0" max="10000000" class="form-control z-num-sm${inv('minEditCount')}" id="minEditCount" name="minEditCount" value="${esc(v('minEditCount') === '0' ? '' : v('minEditCount') || '')}" placeholder="${esc(t('No limit'))}">${err('minEditCount')}</div></div>\n`;
  h += `              ${row('Has the right', sel('participation_group', [['', '—'], ['autoconfirmed', 'Autoconfirmed'], ['extendedconfirmed', 'Extended confirmed'], ['autopatrolled', 'Autopatrolled'], ['patroller', 'Patroller'], ['rollbacker', 'Rollbacker'], ['reviewer', 'Reviewer'], ['sysop', 'Administrator']], pv('group', '')))}\n            </div>\n`;
  h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-users-group me-1"></i>${esc(t('Size and teams'))}</div>\n              <div class="z-set-row"><label class="z-set-label" for="participantLimit">${esc(t('Most participants'))}</label><div class="z-set-control is-stack"><input type="number" min="1" max="1000000" class="form-control z-num-sm${inv('participantLimit')}" id="participantLimit" name="participantLimit" value="${esc(v('participantLimit') === '0' ? '' : v('participantLimit') || '')}" placeholder="${esc(t('No limit'))}">${err('participantLimit')}</div></div>\n              ${row('Take part as', sel('participationMode', [['individual', 'Individuals only'], ['team', 'Teams only'], ['both', 'Individuals and teams']], ['team', 'both'].includes(v('participationMode')) ? v('participationMode') : 'individual'))}\n            </div>\n`;
  h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-user-x me-1"></i>${esc(t('Disqualify by themselves'))}</div>\n`;
  h += `              ${row('Disqualify participants blocked on the wiki', sel('rule_wikiBlocked', [['off', 'Off'], ['on', 'On']], ruleOf('wikiBlocked', 'off')))}\n`;
  h += `              <div class="z-set-row"><label class="z-set-label" for="rule_rejectStreak">${esc(t('Disqualify after rejected entries in a row'))}</label><div class="z-set-control is-stack"><input type="number" class="form-control" id="rule_rejectStreak" name="rule_rejectStreak" min="2" max="50" value="${esc(ruleOf('rejectStreak', ''))}" placeholder="${esc(t('Off'))}"><div class="form-hint">${esc(t('Empty: off'))}</div></div></div>\n            </div>\n`;
  if (peopleHtml) h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-users-group me-1"></i>${esc(t('People'))}</div>\n${peopleHtml}            </div>\n`;
  h += `            <div>${featHead('messages', 'Talk')}<div class="z-feats mb-3">\n`;
  h += `              ${feat('messages', 'green', 'Chat for everyone', 'A chat button on every page of the event', sel('extras_chat', [['on', 'On'], ['off', 'Off']], form.extras_chat || 'on'))}\n`;
  h += `            </div></div>\n          </section>\n\n`;

  h += `          \n          <section class="wizard-pane d-none${synced ? ' z-synced' : ''}" id="step-submission" data-step="2">\n${synced ? `<div class="z-sync-note"><i class="ti ti-refresh"></i><span>${esc(t('Entries come from {name}; the rules here apply only after the sync is turned off.', { name: synced }))}</span></div>` : ''}`;
  if (hasEntries) {
    const viaNow = ruleOf('submitVia', 'zury');
    const viaOpts: [string, string][] = ([['zury', 'Participants'], ['organizers', 'Organizers']] as [string, string][]).concat(viaNow === 'fountain' ? [['fountain', 'Fountain']] : []).concat(viaNow === 'feather' ? [['feather', 'Feather']] : []);
    h += `            <div class="z-set-list mb-3" data-show-when="${WHO_SHOW}">\n              <div class="z-set-head"><i class="ti ti-inbox me-1"></i>${esc(t('Who submits'))}${hasPage ? `<a class="btn btn-sm btn-ghost-primary ms-auto" href="${esc(eventBase)}/import" title="${esc(t(isPhotoT ? 'Batch import: CSV, wiki page, Commons category or Montage' : 'Batch import: CSV, wiki page or Fountain'))}"><i class="ti ti-file-import me-1"></i>${esc(t('Batch import'))}</a>` : ''}</div>\n              <div class="z-set-row"><div class="z-set-control">${sel('rule_submitVia', viaOpts, viaNow)}</div></div>\n            </div>\n`;
  }
  h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-calendar-time me-1"></i>${esc(t('Rules for entries'))}</div>\n`;
  h += `              <div class="z-set-row"><span class="z-set-label">${esc(t('Submissions'))}<small class="d-block text-secondary">${esc(t('Off: for the whole event'))}</small></span><div class="z-set-control"><label class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" name="sub_window"${v('submissionOpensAt') || v('submissionDeadline') ? ' checked' : ''}><span class="form-check-label">${esc(t('Their own dates'))}</span></label></div></div>\n`;
  h += `              <div class="z-set-row" data-show-when="sub_window:on"><span class="z-set-label">${esc(t('From – to'))}</span><div class="z-set-control d-flex gap-2"><input type="datetime-local" class="form-control" name="submissionOpensAt" value="${esc(v('submissionOpensAt'))}" aria-label="${esc(t('Submissions open'))}"><input type="datetime-local" class="form-control" name="submissionDeadline" value="${esc(v('submissionDeadline'))}" aria-label="${esc(t('Submission deadline'))}"></div></div>\n`;
  const nsSelect = (extraAttr = '') => `<select class="form-select${inv('eligibleNamespaces')}" id="eligibleNamespaces" name="eligibleNamespaces" multiple data-picker="namespace" data-wiki-source="primaryWiki"${extraAttr}>${listVal('eligibleNamespaces').map((n) => `<option value="${esc(n)}" selected>${esc(n)}</option>`).join('')}</select>`;
  if (type === 'writing') {
    h += warn.map((k) => `<input type="hidden" name="type_warnOnly" value="${esc(k)}">`).join('');
    const kindNow = !tOn('createdDuringEventOnly') ? 'any' : tOn('allowExpansions') ? 'both' : 'new';
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Which articles'))}</span><div class="z-set-control">${sel('articleKind', [['new', 'New only'], ['both', 'New and improved'], ['any', 'Any']], kindNow)}</div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="articleKind:new"><span class="z-set-label">${esc(t('Created between'))}<small class="d-block text-secondary">${esc(t('Left empty: the event dates'))}</small></span><div class="z-set-control d-flex gap-2"><input type="datetime-local" class="form-control${inv('type_createdFrom')}" name="type_createdFrom" value="${esc(tvRaw('createdFrom') || '')}" aria-label="${esc(t('Created from'))}"><input type="datetime-local" class="form-control${inv('type_createdUntil')}" name="type_createdUntil" value="${esc(tvRaw('createdUntil') || '')}" aria-label="${esc(t('Created until'))}"></div>${err('type_createdFrom')}${err('type_createdUntil')}</div>
`;
    h += `                <div class="z-set-row" data-show-when="articleKind:both"><span class="z-set-label">${esc(t('Words added at least'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" class="form-control${inv('type_minAddedWords')}" name="type_minAddedWords" value="${esc(tvRaw('minAddedWords') || '')}" placeholder="${esc(t('Same as new'))}"></div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="articleKind:both"><span class="z-set-label">${esc(t('Bytes added at least'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" class="form-control${inv('type_minAddedBytes')}" name="type_minAddedBytes" value="${esc(tvRaw('minAddedBytes') || '')}" placeholder="${esc(t('Same as new'))}"></div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="articleKind:both"><span class="z-set-label">${esc(t('Own share of the added text (%)'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" max="100" class="form-control${inv('type_minOwnShare')}" name="type_minOwnShare" value="${esc(tvRaw('minOwnShare') || '')}" placeholder="${esc(t('Same as new'))}">${need('share', !Number(tvRaw('minOwnShare')))}</div></div>\n`;
    h += `                <div class="z-set-row z-set-wide"><span class="z-set-label">${esc(t('Namespaces'))}</span><div class="z-set-control d-flex gap-2 align-items-center">${nsSelect(' placeholder="0"')}${need('namespace', !listVal('eligibleNamespaces').length)}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Articles that can be submitted'))}</span><div class="z-set-control d-flex gap-2 align-items-center">${sel('eligible_source', [['none', 'Any'], ['page', 'Listed on a wiki page']], v('eligible_source') === 'page' ? 'page' : 'none')}${need('eligible', v('eligible_source') !== 'page')}</div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="eligible_source:page"><span class="z-set-label">${esc(t('List page'))}</span><div class="z-set-control"><input class="form-control${inv('eligible_value')}" name="eligible_value" value="${esc(v('eligible_value') || '')}" placeholder="${esc(t('E.g. Wikipedia:Asian Month 2026/Articles'))}">${err('eligible_value')}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Size at least (bytes)'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" class="form-control${inv('type_minBytes')}" name="type_minBytes" value="${esc(tvRaw('minBytes') ?? '')}">${need('size', !Number(tvRaw('minBytes')))}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Words at least'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" class="form-control${inv('type_minWordCount')}" name="type_minWordCount" value="${esc(tvRaw('minWordCount') ?? '')}">${need('words', !Number(tvRaw('minWordCount')))}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('References at least'))}</span><div class="z-set-control d-flex gap-2 align-items-center"><input type="number" min="0" class="form-control${inv('type_minRefs')}" name="type_minRefs" value="${esc(tvRaw('minRefs') ?? '')}">${need('refs', !Number(tvRaw('minRefs')))}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('No disambiguation pages'))}</span><div class="z-set-control">${need('disambig', !tOn('noDisambig'))}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Reject redirects'))}<small class="d-block text-secondary">${esc(t('Off: the page the redirect leads to is taken'))}</small></span><div class="z-set-control">${need('redirect', !tOn('rejectRedirects'))}</div></div>\n`;
    h += `                <div class="z-set-row"><span class="z-set-label">${esc(t('Only the page creator can submit it'))}<small class="d-block text-secondary">${esc(t('Off: an article by someone else is credited to its creator'))}</small></span><div class="z-set-control">${need('creator', !tOn('mustBeCreator'))}</div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="@project:wiktionary,wikipedia,"><span class="z-set-label">${esc(t('Presets'))}</span><div class="z-set-control gap-2">\n                  <button type="button" class="btn btn-sm" data-show-when="@project:wiktionary," data-preset='{"type_languageHeading":"@lang","type_requiredSections":"","type_minWordCount":"0","type_minBytes":"500"}'><i class="ti ti-vocabulary me-1"></i>${esc(t('Wiktionary'))}</button>\n                  <button type="button" class="btn btn-sm" data-show-when="@project:wikipedia," data-preset='{"type_languageHeading":"","type_requiredSections":"","type_minWordCount":"300","type_minBytes":"3000"}'><i class="ti ti-brand-wikipedia me-1"></i>${esc(t('Wikipedia article'))}</button>\n                </div></div>\n`;
    h += `                <div class="z-set-row" data-show-when="@project:wiktionary"><label class="z-set-label" for="type_languageHeading">${esc(t('Language section the entry must have (Wiktionary)'))}</label><div class="z-set-control"><input class="form-control${inv('type_languageHeading')}" id="type_languageHeading" name="type_languageHeading" maxlength="80" value="${esc(tvRaw('languageHeading') || '')}" placeholder="${esc(t('The language heading, as the wiki writes it'))}"></div></div>\n`;
    h += `                <div class="z-set-row"><label class="z-set-label" for="type_requiredSections">${esc(t('Sections every entry must have'))}</label><div class="z-set-control"><textarea class="form-control${inv('type_requiredSections')}" id="type_requiredSections" name="type_requiredSections" rows="2" placeholder="${esc(t('One heading per line'))}">${esc(([] as Any[]).concat(tvRaw('requiredSections') || []).join('\n'))}</textarea></div></div>\n`;
  } else {
    h += `                <div class="z-set-row z-set-wide"><span class="z-set-label">${esc(t('Namespaces'))}</span><div class="z-set-control">${nsSelect()}</div></div>\n`;
  }
  h += `            </div>\n`;
  if (type !== 'writing') {
    for (const [key, td] of Object.entries<Any>(d.types).filter(([, td]) => td.fields.length)) {
      const current = key === type;
      const bools = td.fields.filter((f: Any) => f.type === 'bool' && f.key !== 'autoEntries');
      const rest = td.fields.filter((f: Any) => f.type !== 'bool');
      h += `                <fieldset class="mb-3${current ? '' : ' d-none'}" data-type-fields="${esc(key)}"${current ? '' : ' disabled'}>\n`;
      if (key === 'writing') h += `<div class="d-flex flex-wrap gap-2 align-items-center mb-3"><span class="text-secondary small"><i class="ti ti-wand me-1"></i>${esc(t('Presets'))}</span>\n                    <button type="button" class="btn btn-sm" data-show-when="@project:wiktionary," data-preset='{"type_languageHeading":"@lang","type_requiredSections":"","type_minWordCount":"0","type_minBytes":"500","type_createdDuringEventOnly":true}'><i class="ti ti-vocabulary me-1"></i>${esc(t('Wiktionary'))}</button>\n                    <button type="button" class="btn btn-sm" data-show-when="@project:wikipedia," data-preset='{"type_languageHeading":"","type_requiredSections":"","type_minWordCount":"300","type_minBytes":"3000","type_createdDuringEventOnly":true}'><i class="ti ti-brand-wikipedia me-1"></i>${esc(t('Wikipedia article'))}</button>\n                  </div>`;
      if (bools.length) {
        h += `${featHead(td.icon || 'adjustments', 'Checks')}<div class="z-feats mb-3">\n`;
        for (const f of bools) {
          const name = 'type_' + f.key; const val = current ? form[name] : f.default; const isOn = val === true || val === 'on' || val === 'true';
          h += `                      ${feat(FIELD_ICON[f.key] || 'toggle-right', 'blue', f.label, '', `<label class="form-check form-switch z-switch m-0"><input class="form-check-input" type="checkbox" name="${name}"${isOn ? ' checked' : ''} aria-label="${esc(t(f.label))}"></label>`)}\n`;
        }
        h += `                  </div>`;
      }
      if (rest.length) {
        h += `<div class="z-set-list">\n`;
        for (const f of rest) {
          const name = 'type_' + f.key; const val = current ? form[name] : f.default;
          h += `                      <div class="z-set-row"><span class="z-set-label">${esc(t(f.label))}</span><div class="z-set-control${f.type === 'list' ? ' is-stack' : ''}">\n                        `;
          if (f.type === 'choices') {
            const selected: Any[] = ([] as Any[]).concat(val || []);
            h += `<div class="form-selectgroup">${Object.entries<string>(f.choices || {}).map(([ck, cl]) => `<label class="form-selectgroup-item"><input type="checkbox" class="form-selectgroup-input" name="${name}" value="${esc(ck)}"${selected.includes(ck) ? ' checked' : ''}><span class="form-selectgroup-label">${esc(t(cl))}</span></label>`).join('')}</div>`;
          } else {
            const shown = Array.isArray(val) ? val.join('\n') : (val ?? '');
            if (f.type === 'list') h += `<textarea class="form-control${current ? inv(name) : ''}" name="${name}" rows="3" aria-label="${esc(t(f.label))}">${esc(shown)}</textarea>`;
            else h += `<input class="form-control${current ? inv(name) : ''}" name="${name}" ${f.type === 'int' ? `type=number min=${f.min} max=${f.max}` : ''} value="${esc(shown)}" aria-label="${esc(t(f.label))}">`;
          }
          if (current) h += err(name);
          h += `\n                      </div></div>\n`;
        }
        h += `                  </div>`;
      }
      h += `\n                </fieldset>\n`;
    }
  }
  if (judged) {
    h += `            <div data-show-when="rule_submitVia:zury,organizers">${featHead('files', 'Entries')}<div class="z-feats mb-3">\n`;
    if (type === 'writing') h += `${feat('search', 'blue', "Find the participant's articles automatically", '', sel('type_autoFind', [['', 'No'], ['on', 'Yes']], tvRaw('autoFind') === undefined || tOn('autoFind') ? 'on' : ''))}\n`;
    h += `              ${feat('files', 'blue', 'Several entries at once', 'Up to 50 articles in one go on the submit page', selList('rule_mass', [['anyone', 'Everyone'], ['staff', 'Only organizers and reviewers'], ['off', 'Off: one at a time']], ['off', 'staff'].includes(ruleOf('mass', 'anyone')) ? ruleOf('mass', 'anyone') : ruleOf('mass', 'anyone') === 'reviewers' ? 'staff' : 'anyone'), 'rule_submitVia:zury')}\n`;
    h += `              ${feat('user-share', 'blue', 'Submitting for others', 'Who can submit on someone’s behalf', selList('rule_onBehalf', [['off', 'Off'], ['staff', 'Organizers and reviewers'], ['anyone', 'Anyone']], ruleOf('onBehalf', 'staff')), 'rule_submitVia:zury')}\n`;
    h += `              ${feat('message-2', 'blue', 'Reason for submitting for others', 'Kept with the entry for the organizers', selList('rule_behalfReason', [['optional', 'Recommended'], ['required', 'Required']], ruleOf('behalfReason', 'optional')), 'rule_onBehalf:staff,anyone;rule_submitVia:zury')}\n`;
    h += `              ${feat('bell', 'blue', 'Tell the participant', 'A notice saying who submitted for them, and why', sel('rule_behalfNotice', [['on', 'On'], ['off', 'Off']], ruleOf('behalfNotice', 'on')), 'rule_onBehalf:staff,anyone;rule_submitVia:zury')}\n`;
    h += `              ${feat('trash', 'red', 'Removing an entry', 'Participants can take theirs back until its review starts', selList('rule_withdraw', [['off', 'Off'], ['reviewers', 'Reviewers'], ['participant', 'Participant'], ['both', 'Both']], ruleOf('withdraw', 'participant')))}\n`;
    if (type === 'writing') h += `              ${feat('template-off', 'red', 'Take the template off', 'When an entry is withdrawn or removed, the event’s template leaves its talk page', sel('rule_untemplate', [['on', 'On'], ['off', 'Off']], ruleOf('untemplate', 'on')))}\n`;
    h += `            </div></div>\n`;
  }
  if (isText) {
    h += `            <div class="z-set-list mb-3 z-sync-keep">\n              <div class="z-set-head"><i class="ti ti-align-left me-1"></i>${esc(t('Word count'))}</div>\n`;
    if (isText) h += `              ${row('How words are counted', selList('wordCountMethod', [['auto', 'From the wikitext'], ['html', 'From the article as shown'], ['strict', 'From the article as shown, without numbers (as Feather)']], ['html', 'strict'].includes(v('wordCountMethod')) ? v('wordCountMethod') : 'auto'))}${row('Tables, lists and infobox values', selList('wc_tables', [['', 'Left out'], ['on', 'Counted']], v('wc_tables') === 'on' ? 'on' : ''), 'wordCountMethod:html,strict')}${row('Latin-script words on a wiki in another script', selList('wc_latin', [['on', 'Counted'], ['off', 'Left out']], v('wc_latin') === 'off' ? 'off' : 'on'), 'wordCountMethod:html,strict')}${row('Words counted', sel('rule_ownWords', [['off', 'All words in the article'], ['on', "Only the participant's own words added during the event"]], ruleOf('ownWords', 'off')))}${row('Word count is taken', sel('rule_wordsAt', [['deadline', 'Until the submission deadline'], ['event', 'Throughout the event'], ['reviews', 'Until all reviews are done'], ['review', 'At review'], ['submit', 'At submission'], ['always', 'Always']], ruleOf('wordsAt', 'reviews')))}${row('Below the minimum', sel('rule_warnLow', [['on', 'Tell the participant'], ['off', 'Say nothing']], ruleOf('warnLow', 'on')))}\n`;
    h += `            </div>\n`;
  }
  h += `            <div class="z-sync-keep">${featHead('list-details', 'Topics and reminders')}<div class="z-feats mb-3">\n`;
  h += `              ${feat('alarm', 'orange', 'Deadline reminder', 'Participants get a Zury notification 3 days before entries close', sel('extras_remind', [['on', 'On'], ['off', 'Off']], form.extras_remind || 'off'))}\n`;
  h += `              ${feat('list-check', 'yellow', 'List tab', 'Places or articles to cover, as a tab of the event', sel('extras_worklist', [['on', 'On'], ['off', 'Off']], form.extras_worklist || 'off'))}\n`;
  h += `            </div></div>\n            <div class="z-set-list mb-3 z-sync-keep">\n`;
  h += `              <div class="z-set-row"><label class="z-set-label" for="extras_topicsPage">${esc(t('Topics page'))}</label><div class="z-set-control"><input class="form-control" id="extras_topicsPage" name="extras_topicsPage" maxlength="300" value="${esc(form.extras_topicsPage || '')}" placeholder="${esc(t('A wiki page with suggested articles'))}"></div></div>`;
  h += `              <div class="z-set-row"><label class="z-set-label" for="extras_topics">${esc(t('Topics'))}</label><div class="z-set-control"><textarea class="form-control" id="extras_topics" name="extras_topics" rows="3" placeholder="${esc(t('One topic per line'))}">${esc(form.extras_topics || '')}</textarea></div></div>\n            </div>\n`;
  h += `            <div class="z-set-list" data-show-when="rule_submitVia:zury,organizers">\n              <div class="z-set-head"><i class="ti ti-pencil me-1"></i>${esc(t('Edits and templates'))}</div>\n`;
  h += `              <div class="z-set-row is-wide"><label class="z-set-label" for="editSummary">${esc(t('Edit summary'))}</label><div class="z-set-control is-stack"><textarea class="form-control" rows="2" id="editSummary" name="editSummary" maxlength="1000" placeholder="${esc(t('Left empty: the event name and its link'))}">${esc(v('editSummary') || '')}</textarea><div class="form-hint">${esc(t('Said by the edits Zury makes when an entry is submitted.'))}</div></div></div>\n`;
  if (type === 'writing') {
    const oldT = tvRaw('entryTemplate') || ''; const oldTalk = tOn('entryTemplateOnTalk');
    h += `                <div class="z-set-row is-wide"><span class="z-set-label">${esc(t('At the top of the talk page'))}</span><div class="z-set-control is-stack"><textarea class="form-control font-monospace" rows="2" id="type_talkText" name="type_talkText" placeholder="{{subst:…}}">${esc(tvRaw('talkText') || (oldTalk ? oldT : ''))}</textarea><div class="small text-secondary mt-1">${esc(t('Posted exactly as written.'))}</div></div></div>\n`;
    h += `                <div class="z-set-row is-wide"><span class="z-set-label">${esc(t('At the bottom of the article (above the first category)'))}</span><div class="z-set-control is-stack"><textarea class="form-control font-monospace" rows="2" id="type_articleText" name="type_articleText" placeholder="{{…}}">${esc(tvRaw('articleText') || (oldTalk ? '' : oldT))}</textarea></div></div>\n`;
    h += `                <input type="hidden" name="type_entryTemplate" value=""><input type="hidden" name="type_entryTemplateOnTalk" value="on">\n`;
  }
  h += `            </div>\n          </section>\n\n`;

  if (judged) {
    const reviewersNow: string[] = Array.isArray(form.reviewers) ? form.reviewers : ['jury'];
    const whoReviews = reviewersNow.includes('participants') ? 'anyone' : reviewersNow.includes('localAdmins') && !reviewersNow.includes('jury') ? 'admins' : 'jury';
    const method = v('reviewMethod') === 'number' ? (v('scoreMin') === '' && v('scoreMax') === '' ? 'anynumber' : 'number') : (v('reviewMethod') || 'yesno');
    const n10 = Array.from({ length: 20 }, (_, i) => i + 1);
    h += `          \n          <section class="wizard-pane d-none${synced ? ' z-synced' : ''}" id="step-judging" data-step="3">\n${synced ? `<div class="z-sync-note"><i class="ti ti-refresh"></i><span>${esc(t('Reviews come from {name}; the rules here apply only after the sync is turned off.', { name: synced }))}</span></div>` : ''}`;
    let crit: Any[] = [];
    try { crit = JSON.parse(String(form.marks || '[]')) || []; } catch { crit = []; }
    if (!Array.isArray(crit)) crit = [];
    if (!synced) h += `            <input type="hidden" name="juryReviewEnabled" value="on">\n`;
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-scale me-1"></i>${esc(t('How entries are judged'))}</div>\n`;
    h += `              ${row('How reviewers judge', sel('reviewMethodChoice', [['yesno', 'Yes / No'], ['stars', 'Stars'], ['number', 'A number in a range'], ['anynumber', 'Any number'], ...(crit.length ? [['marks', 'Criteria (marks)'] as [string, string]] : [])], method))}\n`;
    if (crit.length) {
      h += `              <input type="hidden" name="marks" value="${esc(JSON.stringify(crit))}">\n`;
      h += crit.map((m: Any, i: number) => `              <div class="z-set-row" data-show-when="reviewMethodChoice:marks"><label class="z-set-label" for="markGuide_${i}">${esc(m.name)}<small class="d-block text-secondary fw-normal">${esc(t('Guidance for reviewers'))}</small></label><div class="z-set-control"><input type="text" class="form-control" id="markGuide_${i}" name="markGuide_${i}" maxlength="300" value="${esc(m.guide || '')}" placeholder="${esc(t('e.g. 0 = none, 5 = reliable sources in every paragraph'))}"></div></div>\n`).join('');
    }
    h += `              <div class="z-set-row" data-show-when="reviewMethodChoice:number"><span class="z-set-label">${esc(t('Range'))}</span><div class="z-set-control d-flex gap-2"><input type="number" step="any" class="form-control" name="scoreMin" value="${esc(v('scoreMin'))}" aria-label="${esc(t('Lowest'))}"><input type="number" step="any" class="form-control${inv('scoreMax')}" name="scoreMax" value="${esc(v('scoreMax'))}" aria-label="${esc(t('Highest'))}"></div></div>\n`;
    h += `              <div class="z-set-row" data-show-when="reviewMethodChoice:stars,number,anynumber"><span class="z-set-label">${esc(t('Pass mark (average)'))}</span><div class="z-set-control"><input type="number" min="0" step="0.5" class="form-control" name="passScore" value="${esc(v('passScore') || 0)}">${err('passScore')}</div></div>\n`;
    if (isPhotoT) h += `<div class="z-set-row"><span class="z-set-label">${esc(t('Rounds'))}</span><div class="z-set-control small text-secondary"><i class="ti ti-stairs me-1"></i>${esc(t('The settings here are round 1. Add later rounds (stars, then a score) on the event’s Rounds tab.'))}${hasPage ? ` <a href="${esc(eventBase)}/rounds">${esc(t('Rounds'))} <i class="ti ti-arrow-right"></i></a>` : ''}</div></div>\n`;
    h += `            </div>\n`;
    h += `            <div class="z-set-list mb-3 is-cols">\n              <div class="z-set-head"><i class="ti ti-users me-1"></i>${esc(t('Who reviews'))}</div>\n`;
    h += `              ${row('Reviewers', sel('reviewersChoice', [['jury', 'Organizers and reviewers'], ['admins', 'Administrators of the wiki'], ['anyone', 'Anyone']], whoReviews))}\n`;
    h += `              ${row('Reviewers may review their own entries', sel('selfReview', [['', 'No'], ['on', 'Yes']], on('selfReview') ? 'on' : ''), 'reviewersChoice:jury')}\n`;
    h += `              ${row('Who reviews which entry', sel('reviewAssignment', [['open', 'Off: any reviewer'], ['equal', 'Automatic: shared out equally'], ['assigned', 'Manual: handed out by organizers']], v('reviewAssignment') === 'fixed' ? 'equal' : (v('reviewAssignment') || 'open')) + (hasPage ? `<a class="btn btn-icon ms-2" href="${esc(eventBase)}/assignments" title="${esc(t('Assignments'))}" aria-label="${esc(t('Assignments'))}"><i class="ti ti-arrows-split"></i></a>` : ''), 'reviewersChoice:jury')}\n`;
    h += `              <div class="z-set-row" data-show-when="reviewAssignment:assigned,equal;reviewersChoice:jury"><label class="z-set-label" for="rule_dueDays">${esc(t('Each assigned entry is due within'))}</label><div class="z-set-control is-stack"><div class="input-group"><input type="number" min="1" max="365" class="form-control${inv('rule_dueDays')}" id="rule_dueDays" name="rule_dueDays" value="${esc(ruleOf('dueDays', ''))}" placeholder="${esc(t('No due time'))}"><span class="input-group-text">${esc(t('days'))}</span></div>${err('rule_dueDays')}</div></div>
`;
    h += `              <div class="z-set-row"><span class="z-set-label">${esc(t('Reviews per entry'))}</span><div class="z-set-control d-flex gap-2"><select class="form-select" name="requiredReviews" aria-label="${esc(t('At least'))}">${n10.map((n) => `<option value="${n}"${String(v('requiredReviews') || 1) === String(n) ? ' selected' : ''}>${esc(t('At least {n}', { n }))}</option>`).join('')}</select><select class="form-select" name="rule_maxReviews" aria-label="${esc(t('At most'))}"><option value="">${esc(t('No upper limit'))}</option>${n10.map((n) => `<option value="${n}"${String(ruleOf('maxReviews', '')) === String(n) ? ' selected' : ''}>${esc(t('At most {n}', { n }))}</option>`).join('')}</select>${err('rule_maxReviews')}</div></div>\n`;
    h += `              <div class="z-set-row" data-show-when="reviewMethodChoice:yesno;requiredReviews:2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"><span class="z-set-label">${esc(t('With more than one review'))}</span><div class="z-set-control">${sel('decisionRule', [['majority', 'More than half accept'], ['unanimous', 'Everyone must accept'], ['veto', 'One rejection rejects at once'], ['any', 'One accept is enough'], ['first', 'The first review decides'], ['last', 'The last review decides']], ['unanimous', 'any', 'majority', 'last', 'veto', 'first'].includes(v('decisionRule')) ? v('decisionRule') : 'majority')}</div></div>\n`;
    h += `              <div class="z-set-row" data-show-when="reviewMethodChoice:yesno;requiredReviews:2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20;decisionRule:majority"><span class="z-set-label">${esc(t('When reviewers tie'))}</span><div class="z-set-control">${sel('tieBreak', [['reject', 'Not accepted'], ['accept', 'Accepted'], ['wait', 'Wait for one more review']], ['reject', 'accept', 'wait'].includes(v('tieBreak')) ? v('tieBreak') : 'reject')}</div></div>\n`;
    h += `              ${dateRow('reviewDeadline', 'Reviews due by', '', 'Left empty: no end')}`;
    h += `            </div>\n`;
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-list-check me-1"></i>${esc(t('While reviewing'))}</div>\n`;
    h += `              <div class="z-set-row"><span class="z-set-label">${esc(t('Review checklist'))}</span><div class="z-set-control is-stack"><textarea class="form-control" name="participation_checklist" rows="3" maxlength="4000" placeholder="${esc(t(CHECK_HINT[0]))}&#10;${esc(t(CHECK_HINT[1]))} | yes">${esc(v('participation_checklist'))}</textarea><div class="small text-secondary mt-1"><i class="ti ti-info-circle me-1"></i>${esc(t('One question per line. A No rejects the entry; write | yes after a question when a Yes rejects it.'))}</div></div></div>\n`;
    h += `              ${row('Under consideration', '<div class="d-flex gap-2">' + sel('rule_holdDays', [['3', 'Up to 3 days'], ['2', 'Up to 2 days'], ['1', 'Up to 1 day'], ['0', 'Not allowed']], ruleOf('holdDays', '3')) + sel('rule_holdMax', [['3', '3 entries per reviewer'], ['2', '2 entries per reviewer'], ['1', '1 entry per reviewer']], ruleOf('holdMax', '3')) + '</div>')}\n`;
    h += `              ${row('When a reviewer is removed', sel('rule_jurorRemoved', [['keep', 'Their reviews stay; unfinished entries go back to the others'], ['delete', 'Their reviews are deleted and the entries decided again']], ruleOf('jurorRemoved', 'keep')))}\n`;
    h += `            </div>\n`;
    h += `            <div>${featHead('adjustments', 'Review tools')}<div class="z-feats mb-3">\n`;
    h += `              ${feat('checks', 'blue', 'Review many at once', 'Tick entries in the list and decide them together', selList('rule_bulk', [['reviewers', 'Reviewers'], ['organizers', 'Only organizers'], ['off', 'Off']], ['organizers', 'off'].includes(ruleOf('bulk', 'reviewers')) ? ruleOf('bulk', 'reviewers') : 'reviewers'))}\n`;
    h += `              ${feat('bolt', 'blue', 'Quick review', 'A button on each entry that opens it beside the list', sel('rule_quickOnEntries', [['off', 'Off'], ['on', 'On']], ruleOf('quickOnEntries', 'on')))}\n`;
    h += `              ${feat('user-off', 'gray', 'Blind judging', 'Reviewers do not see who made the entries', selList('rule_blind', [['auto', isPhotoT ? 'Automatic (on)' : 'Automatic (off)'], ['on', 'On'], ['off', 'Off']], ruleOf('blind', 'auto')))}\n`;
    h += `              ${feat('eye', 'teal', "Reviewers see each other's reviews", '', sel('rule_seeOthers', [['yes', 'Yes'], ['no', 'No']], form.secretBallot ? 'no' : 'yes'), 'rule_hidden:off')}\n`;
    h += `              ${feat('id-badge', 'teal', "Show reviewers' names", '', selList('rule_reviewerNames', [['yes', 'To everyone'], ['no', 'Only to organizers and reviewers']], ruleOf('reviewerNames', 'yes')), 'rule_hidden:off')}\n`;
    h += `              ${feat('message-2', 'green', 'Reviewers’ room', 'A chat of their own for organizers and reviewers', sel('extras_juryChat', [['on', 'On'], ['off', 'Off']], form.extras_juryChat || 'on'))}\n`;
    h += `            </div></div>\n`;
    h += `          </section>\n\n          <section class="wizard-pane d-none" id="step-results" data-step="${resultsStep}">\n`;
    h += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-trophy me-1"></i>${esc(t('Results'))}</div>\n`;
    if (isText) h += `              ${row('What the results count', sel('rankBy', [['words', 'Words'], ['articles', 'Articles'], ['points', 'Points'], ['both', 'Words and articles']], v('rankBy') || 'articles'))}\n`;
    else h += `              ${row('What the results count', sel('rankBy', [['articles', ENTRY_NOUN[type] || 'Entries'], ['points', 'Points']], v('rankBy') === 'points' ? 'points' : 'articles'))}\n`;
    h += `              ${row('Results and statistics', sel('rule_resultsHow', [['auto', 'Automatically'], ['manual', 'By hand, when published']], ruleOf('results', 'always') === 'manual' ? 'manual' : 'auto'), 'rule_hidden:off')}\n              ${row('Shown', sel('rule_resultsWhen', [['always', 'While the event runs'], ['afterReview', 'When all reviews are done'], ['onDate', 'On the results date']], ruleOf('results', 'always') === 'manual' ? 'always' : ruleOf('results', 'always')), 'rule_resultsHow:auto')}\n`;
    h += `              <div class="z-set-row" data-show-when="rule_resultsHow:manual;rule_hidden:off"><span class="z-set-label"></span><div class="z-set-control small text-secondary"><i class="ti ti-info-circle me-1"></i>${esc(t('By hand: results and the public statistics stay hidden until you publish them.'))}</div></div>\n`;
    h += `              ${dateRow('resultsAnnouncedAt', 'Results date', 'rule_resultsHow:auto;rule_resultsWhen:onDate;rule_hidden:off')}`;
    h += `              ${row('Hide participants’ names in the results', sel('anonymousParticipants', [['', 'No'], ['on', 'Yes']], on('anonymousParticipants') ? 'on' : ''))}\n`;
    h += `            </div>\n`;
    h += `            <div>${featHead('eye', 'Who sees what')}<div class="z-feats mb-3">\n`;
    h += `              ${feat('eye-off', 'purple', 'Hidden until results', 'Until then only organizers see decisions and figures', sel('rule_hidden', [['off', 'Off'], ['on', 'On']], ruleOf('hidden', 'off')))}\n`;
    h += `              ${feat('chart-bar', 'teal', 'Reviewer statistics', 'Who can see them', selList('rule_stats', [['anyone', 'Anyone'], ['reviewers', 'Reviewers'], ['organizers', 'Organizers only'], ['off', 'Off']], ruleOf('stats', 'reviewers')), 'rule_hidden:off')}\n`;
    h += `            </div></div>\n`;
    h += `            <div>${featHead('message-report', 'Appeals')}<div class="z-feats mb-3">\n`;
    h += `              ${feat('message-report', 'orange', 'Asking for another review', 'Appeals against a decision', selList('rule_appeals', [['off', 'Off'], ['rejected', 'Only entries not accepted'], ['any', 'Any entry']], ruleOf('appeals', 'off')))}\n`;
    h += `              ${feat('repeat', 'orange', 'Appeals per entry', '', `<input type="number" class="form-control" name="rule_maxAppeals" min="1" max="10" value="${esc(ruleOf('maxAppeals', 1))}" aria-label="${esc(t('Appeals per entry'))}">`, 'rule_appeals:rejected,any')}\n`;
    h += `              ${feat('eye', 'orange', 'Who sees appeals', '', selList('rule_appealsPublic', [['yes', 'Everyone'], ['no', 'Organizers, reviewers and the participant']], ruleOf('appealsPublic', 'yes')), 'rule_appeals:rejected,any')}\n`;
    h += `              ${feat('calendar-x', 'orange', 'Appeals until', 'Left empty: no end', `<input type="datetime-local" class="form-control${inv('appealDeadline')}" name="appealDeadline" value="${esc(v('appealDeadline') || '')}" aria-label="${esc(t('Appeals until'))}">${err('appealDeadline')}`, 'rule_appeals:rejected,any')}\n`;
    h += `            </div></div>\n`;
    h += `          </section>\n`;
  }
  let tkh = '';
  tkh += `            <div class="z-set-list mb-3">\n              <div class="z-set-head"><i class="ti ti-settings me-1"></i>${esc(t('Settings'))}</div>\n`;
  tkh += `              ${row('Who can change the settings', sel('rule_editors', [['organizers', 'Organizers'], ['staff', 'Organizers and reviewers']], ruleOf('editors', 'organizers')))}\n`;
  tkh += `            </div>\n`;
  talk(tkh);
  return h;
}

export function databasePane(d: Any, base: string, eventBase: string): string {
  const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
  const can = (p: string) => !!(d.can && d.can[p]);
  const csrf = esc(shell.csrfToken || '');
  const c = d.contest || {};
  const names: Record<string, { name: string; localName: string }> = d.wikiNames || {};
  const wikiLabel = (db: string) => { const w = names[db] || { name: db, localName: '' }; return `<span title="${esc(db)}">${esc(w.name)}</span>${w.localName ? ` <span class="text-secondary">${esc(w.localName)}</span>` : ''}`; };
  let h = '';
  if (!d.wikiMode && can('manageEvent') && ((d.places || []).length || c.seriesId || c.editionId)) {
    h += `\n    <form method="post" action="${esc(eventBase)}/structure/move" class="card mb-3" id="structure">\n      <input type="hidden" name="_csrf" value="${csrf}">\n      <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-move me-2"></i>${esc(t('Move or copy'))}</h3></div>\n      <div class="card-body">\n        <div class="text-secondary small mb-2">${esc(t('Now at'))} <code>${esc(c.path)}</code></div>\n        <div class="row g-2 align-items-end">\n`;
    h += `          <div class="col-12 col-md-5"><label class="form-label" for="st-target">${esc(t('To'))}</label>\n            <select class="form-select" id="st-target" name="target">\n              <option value="none">${esc(t('No series (/…)'))}</option>\n              ${(d.places || []).map((p: Any) => `<option value="${esc(p.value)}"${(p.editionId && p.editionId === c.editionId) || (p.seriesId && p.seriesId === c.seriesId) ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}\n            </select></div>\n`;
    h += `          <div class="col-12 col-md-3"><label class="form-label" for="st-slug">${esc(t('Name there'))}</label><input class="form-control" id="st-slug" name="slug" maxlength="80" placeholder="${esc(c.slug)}"></div>\n`;
    h += `          <div class="col-6 col-md-2"><button class="btn w-100" type="submit" data-confirm="${esc(t('Move this event? Its address changes and the old one stops working.'))}"><i class="ti ti-arrows-move me-1"></i>${esc(t('Move'))}</button></div>\n          <div class="col-6 col-md-2"><button class="btn w-100" type="submit" formaction="${esc(eventBase)}/structure/copy"><i class="ti ti-copy me-1"></i>${esc(t('Copy'))}</button></div>\n        </div>\n        \n      </div>\n    </form>\n`;
  }
  const all: Any[] = d.allWikis || [];
  const leaf = !!c.editionId;
  h += `\n\n  \n  \n`;
  if (!leaf && !d.wikiMode && (d.canManageWikis || can('manageEvent'))) {
    const wikiActions: Record<string, [string, string, string][]> = { pending: [['approve', 'Approve', 'primary']], active: [['pause', 'Pause', 'outline-secondary'], ['remove', 'Remove', 'ghost-danger']], paused: [['resume', 'Resume', 'outline-primary'], ['remove', 'Remove', 'ghost-danger']] };
    h += `    <div class="card mt-4" id="wikis">\n      <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>${esc(t('Wikis'))}</h3></div>\n      <div class="table-responsive">\n        <table class="table table-vcenter card-table">\n          <thead><tr><th>${esc(t('Address'))}</th><th>${esc(t('Wiki'))}</th><th>${esc(t('Status'))}</th><th>${esc(t('Fountain'))}</th><th class="w-1"></th></tr></thead>\n          <tbody>\n`;
    for (const w of all) {
      h += `              <tr>\n                <td><a href="${esc(w.href)}">${esc(w.href)}</a></td>\n                <td>${wikiLabel(w.wiki)}</td>\n                <td><span class="badge bg-${({ active: 'green', pending: 'yellow', paused: 'secondary' } as Record<string, string>)[w.status] || 'secondary'}-lt">${esc(t(w.status))}</span></td>\n                <td class="text-nowrap">\n`;
      if (w.fountainCode) h += `                    <a href="https://fountain.toolforge.org/editathons/${encodeURIComponent(w.fountainCode)}" rel="noopener" target="_blank">${esc(w.fountainCode)}</a>${w.fountainTrackOnly ? ` <span class="badge bg-azure-lt">${esc(t('Tracked'))}</span>` : ''}${!w.fountainAuto && !w.fountainTrackOnly ? ` <span class="badge bg-secondary-lt">${esc(t('Manual only'))}</span>` : ''}\n                    <div class="text-secondary small">${w.fountainSyncedAt ? esc(t('Updated {when}', { when: text.value.formatDateTime(w.fountainSyncedAt, c.timezone) })) : ''}</div>\n`;
      else h += `<span class="text-secondary">—</span>`;
      h += `                </td>\n                <td class="text-nowrap">\n`;
      for (const [act, label, cls] of (wikiActions[w.status] || []).filter(([a]) => a !== 'remove' || can('deleteAnything'))) {
        h += `                    <form method="post" action="${esc(eventBase)}/wikis/${w.id}/${act}" class="d-inline">\n                      <input type="hidden" name="_csrf" value="${csrf}">\n                      <button class="btn btn-sm btn-${cls}" type="submit">${esc(t(label))}</button>\n                    </form>\n`;
      }
      h += `                </td>\n              </tr>\n`;
    }
    h += `          </tbody>\n        </table>\n      </div>\n      <div class="card-footer">\n        <form method="post" action="${esc(eventBase)}/wikis/bulk" class="row g-2 align-items-end" data-wikis-add>\n          <input type="hidden" name="_csrf" value="${csrf}">\n          <div class="col-12 z-chips z-wadd-chips" hidden></div>\n          <div class="col"><select class="form-select" data-picker="wiki" placeholder="${esc(t('Add a wiki…'))}"></select></div>\n          <div class="col-12 col-sm-auto"><button class="btn btn-primary w-100" type="submit" data-wadd-go disabled><i class="ti ti-plus me-1"></i><span>${esc(t('Add wiki'))}</span></button></div>\n        </form>\n      </div>\n    </div>\n`;
  }
  if (can('manageEvent') && !d.wikiMode) {
    const fmts: [string, string, string][] = [['csv', 'CSV', 'file-type-csv'], ['xls', 'Excel', 'file-spreadsheet'], ['wiki', t('Wikitext'), 'brand-wikipedia'], ['md', 'Markdown', 'markdown']];
    const menu = (ds: string, label: string) => `<div class="dropdown">\n  <button class="btn  dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-download me-1"></i>${esc(label)}</button>\n  <div class="dropdown-menu dropdown-menu-end">\n    ${fmts.map(([f, name, icon]) => `<a class="dropdown-item" href="${esc(base)}/export/${ds}.${f}"><i class="ti ti-${icon} me-2"></i>${esc(name)}</a>`).join('')}\n  </div>\n</div>\n`;
    h += `\n    <div class="card mt-4" id="data">\n      <div class="card-header"><h3 class="card-title"><i class="ti ti-database me-2"></i>${esc(t('Data'))}</h3></div>\n      <div class="row g-0">\n        <div class="col-12">\n          <div class="card-body">\n            <div class="subheader mb-2">${esc(t('Download'))}</div>\n            <div class="d-flex flex-wrap gap-2">\n              ${[['entries', t('Entries')], ['results', t('Results')], ['people', t('People')], ['reviews', t('Reviews')]].map(([ds, label]) => menu(ds, label)).join('              ')}\n            </div>\n          </div>\n        </div>\n      </div>\n    </div>\n`;
  }
  if ((d.moveTargets || []).length) {
    h += `\n    <div class="card mt-4" id="move">\n      <div class="card-status-start bg-warning"></div>\n      <div class="card-header"><h3 class="card-title"><i class="ti ti-arrow-merge me-2"></i>${esc(t('Move into another event'))}</h3></div>\n      <div class="card-body">\n        <p class="text-secondary">${esc(t("This event becomes one wiki of the event you choose. Its entries, participants, sessions and tracked edits move with it, its organizers and reviewers run that wiki, and this address will lead there. You'll see what moves before confirming."))}</p>\n        <form method="post" action="${esc(base)}/move" class="row g-2 align-items-end" data-move-start>\n          <input type="hidden" name="_csrf" value="${csrf}">\n          <div class="col-md-8">\n            <label class="form-label" for="moveTarget">${esc(t('Event'))}</label>\n            <select class="form-select" id="moveTarget" name="target" required>\n              <option value="">${esc(t('Choose…'))}</option>\n              ${(d.moveTargets as Any[]).map((m) => `<option value="${m.id}">${esc(m.title)} (${esc(m.path)})</option>`).join('')}\n            </select>\n          </div>\n          <div class="col-md-4"><button type="submit" class="btn btn-outline-warning w-100">${esc(t('Continue'))}</button></div>\n        </form>\n      </div>\n    </div>\n`;
  }
  return h.trim() ? h : '';
}

function quiet(h: string): string {
  const keep = ['Left empty: the event dates', 'Left empty: open until the event ends', 'Left empty: no end', 'Empty: off', 'Off: for the whole event', 'Off: the page the redirect leads to is taken', 'Off: an article by someone else is credited to its creator'].map((k) => esc(text.value.t(k)));
  const kept = (x: string) => /data-day-start/.test(x) || keep.some((k) => x.includes(k));
  return h
    .replace(/<small class="d-block text-secondary[^"]*">[\s\S]*?<\/small>/g, (x) => (kept(x) ? x : ''))
    .replace(/(<span class="z-feat-txt"><b>[^<]*<\/b>)<small>[\s\S]*?<\/small>/g, (x, b) => (kept(x) ? x : b))
    .replace(/<(div|small) class="form-hint[^"]*">([\s\S]*?)<\/\1>/g, (x) => (kept(x) ? x : ''));
}
