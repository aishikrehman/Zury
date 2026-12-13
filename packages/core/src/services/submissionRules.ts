import { EVENT_TYPES } from '../events/eventTypes';
import { eligibleSet } from './participation';
import { zonedLocalToUtc, isValidTimezone } from '../utils/time';
import type { Loose } from '../types';

export interface CheckResult { hard: string[]; rules: string[]; warnings: string[] }
export interface CheckInput {
  meta: Loose;
  contest: Loose;
  settings: Loose;
  typeConfig: Loose;
  existingKeys?: Set<string>;
  entriesByParticipant?: number;
  allowedWikis?: string[];
  existingSha1?: Set<string>;
  teamNames?: Set<string>;
  participantName?: string | null;
}

const ENTITY_NS: Record<string, number> = { item: 0, property: 120, lexeme: 146 };

export function pageKeyFor(meta: Loose): string {
  if (meta.wiki === 'wikidatawiki' && meta.entity) return `wikidata:${meta.entity.id}`;
  const credit = meta.proofread && meta.proofread.credit;
  if (credit && credit.va && !credit.pr) return `${meta.wiki}:${meta.pageId}:v`;
  return `${meta.wiki}:${meta.pageId}`;
}

export function eligibleNamespaces(contest: Loose, settings: Loose, typeConfig: Loose): number[] {
  const custom = JSON.parse(settings.eligibleNamespaces || '[]');
  if (custom.length) return custom;
  if (contest.type === 'data') return (typeConfig.entityTypes || ['item']).map((t: string) => ENTITY_NS[t]);
  return (EVENT_TYPES as Loose)[contest.type].defaultNamespaces;
}

const within = (iso: string | Date | null | undefined, start: Date | null | undefined, end: Date | null | undefined): boolean => {
  if (!iso || !start || !end) return true;
  const t = new Date(iso);
  return t >= start && t <= end;
};

const localDate = (v: unknown, tz: string): Date | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? zonedLocalToUtc(v, isValidTimezone(tz) ? tz : 'UTC') : null);

export function creationWindow(contest: Loose, typeConfig: Loose): { start: Date | null; end: Date | null; custom: boolean } {
  const tz = contest.timezone || 'UTC';
  const from = localDate(typeConfig.createdFrom, tz);
  const until = localDate(typeConfig.createdUntil, tz);
  return { start: from || (contest.startDate ? new Date(contest.startDate) : null), end: until || (contest.endDate ? new Date(contest.endDate) : null), custom: !!(from || until) };
}

const sameName = (a: unknown, b: unknown) => String(a || '').replace(/_/g, ' ').trim().toLowerCase() === String(b || '').replace(/_/g, ' ').trim().toLowerCase();

const FREE = /^(CC[ -]?(BY|0|Zero|PDM)|Public domain|PD\b|PD-|GFDL|FAL|Free Art|Attribution|ODbL|GPL|LGPL|MIT|BSD|Copyrighted free use|No restrictions)/i;

export function checkEntry({ meta, contest, settings, typeConfig, existingKeys = new Set(), entriesByParticipant = 0, allowedWikis, existingSha1 = new Set(), teamNames = new Set(), participantName = null }: CheckInput): CheckResult {
  const hard: string[] = [];
  const rules: string[] = [];
  const warnings: string[] = [];
  const warnOnly = new Set<string>(typeConfig.warnOnly || []);
  const rule = (key: string, message: string) => (warnOnly.has(key) ? warnings : rules).push(message);

  if (!meta.exists) {
    hard.push('This page does not exist.');
    return { hard, rules, warnings };
  }
  if (existingKeys.has(pageKeyFor(meta))) hard.push('Already submitted to this event.');
  const limit = typeConfig.maxEntriesPerParticipant;
  if (limit > 0 && entriesByParticipant >= limit) hard.push(`Limit of ${limit} entries per participant reached.`);

  const wikis: string[] = allowedWikis || [contest.primaryWiki, ...JSON.parse(contest.additionalWikis || '[]')];
  if (!wikis.includes(meta.wiki)) rules.push(`Entries must come from ${wikis.join(' or ')}.`);
  const eligible = eligibleSet(settings);
  if (eligible && meta.ns === 0 && !eligible.has(String(meta.title || '').replace(/_/g, ' '))) rule('eligible', "This article is not on the event's list of eligible articles.");
  const namespaces = eligibleNamespaces(contest, settings, typeConfig);
  if (!namespaces.includes(meta.ns)) rule('namespace', `Pages in namespace ${meta.ns} are not eligible (allowed: ${namespaces.join(', ')}).`);

  if (contest.type === 'photo' || contest.type === 'photowalk') {
    if (meta.entryType !== 'file') rules.push('Only files are accepted.');
    if (meta.file) {
      if (typeConfig.minResolutionMegapixels > 0 && (meta.file.megapixels ?? 0) < typeConfig.minResolutionMegapixels) {
        rule('resolution', `Resolution ${meta.file.megapixels ?? '?'} MP is below the ${typeConfig.minResolutionMegapixels} MP minimum.`);
      }
      if (meta.file.mime && !meta.file.mime.startsWith('image/')) rules.push('Only image files are accepted.');
      if (meta.file.sha1 && existingSha1.has(meta.file.sha1)) rule('duplicate', 'The same photo is already in this event under another name.');
      if (typeConfig.freeLicenceOnly !== false) {
        if (meta.file.nonFree || (meta.file.license && !FREE.test(meta.file.license))) rule('licence', 'The file is not under a free licence.');
        else if (!meta.file.license) warnings.push('The licence could not be read.');
      }
      if (typeConfig.excludeTeam !== false && meta.file.uploader && teamNames.has(String(meta.file.uploader).toLowerCase())) rule('team', 'The photo was uploaded by a juror or organizer of this event.');
      if (typeConfig.ownWorkOnly && !/own work|নিজের কাজ|eigenes werk|travail personnel|trabajo propio|opera propria/i.test(meta.file.credit || '')) rule('ownWork', 'The file is not marked as the uploader’s own work.');
    }
    const required = (typeConfig.requiredCategory || '').replace(/_/g, ' ').trim();
    if (required && !meta.categories.some((c: string) => c.replace(/_/g, ' ') === required)) rule('category', `Missing the required category “${required}”.`);
    if (typeConfig.uploadedDuringEventOnly && !within(meta.createdAt, contest.startDate, contest.endDate)) {
      rule('uploadDate', 'The file was not uploaded during the event.');
    }
  }

  if (contest.type === 'audio') {
    const f = meta.file || {};
    const mime = String(f.mime || '');
    const ext = String(meta.title || '').split('.').pop()!.toLowerCase();
    const isAudio = mime.startsWith('audio/') || ['application/ogg', 'video/webm'].includes(mime) || ['ogg', 'oga', 'opus', 'mp3', 'wav', 'flac', 'webm'].includes(ext);
    if (!isAudio) rules.push('Not an audio file.');
    else {
      const FORMAT: Record<string, string> = { oga: 'ogg', opus: 'ogg', ogg: 'ogg', mp3: 'mp3', wav: 'wav', flac: 'flac', webm: 'webm' };
      const formats: string[] = typeConfig.audioFormats || [];
      if (formats.length && !formats.includes(FORMAT[ext])) rule('format', `.${ext} files are not accepted (allowed: ${formats.join(', ')}).`);
      if (typeConfig.minDurationSeconds > 0 && f.duration != null && f.duration < typeConfig.minDurationSeconds) rule('length', `The recording is ${f.duration} seconds; at least ${typeConfig.minDurationSeconds} needed.`);
    }
    const required = (typeConfig.requiredCategory || '').replace(/_/g, ' ').trim();
    if (required && !(meta.categories || []).includes(required)) rule('category', `The file is not in the category "${required}".`);
    if (typeConfig.uploadedDuringEventOnly && !within(meta.createdAt, contest.startDate, contest.endDate)) rule('uploadDate', 'The file was not uploaded during the event.');
  }

  if (contest.type === 'writing') {
    const imp = meta.kind === 'improved' ? meta.improvement : null;
    if (meta.kind === 'improved' && typeConfig.allowExpansions) {
      if (!imp) warnings.push("What was added during the event couldn't be measured; check it by hand.");
      else {
        const needWords = typeConfig.minAddedWords > 0 ? typeConfig.minAddedWords : typeConfig.minWordCount;
        const needBytes = typeConfig.minAddedBytes > 0 ? typeConfig.minAddedBytes : typeConfig.minBytes;
        if (needWords > 0 && imp.addedWords < needWords) rule('added', `${imp.addedWords} words were added during the event; at least ${needWords} needed.`);
        if (needBytes > 0 && imp.addedBytes < needBytes) rule('added', `${imp.addedBytes} bytes were added during the event; at least ${needBytes} needed.`);
        if (typeConfig.minOwnShare > 0 && imp.ownShare < typeConfig.minOwnShare) rule('share', `The participant added ${imp.ownShare}% of the new text; at least ${typeConfig.minOwnShare}% needed.`);
        if (!imp.ownBytes) warnings.push('The participant made no edit that added text during the event.');
      }
    } else {
      if (typeConfig.minBytes > 0 && (meta.sizeBytes ?? 0) < typeConfig.minBytes) rule('size', `Article is ${meta.sizeBytes} bytes; at least ${typeConfig.minBytes} needed.`);
      if (typeConfig.minWordCount > 0) {
        if (meta.wordCount == null) warnings.push("Word count couldn't be measured on this wiki; check it manually.");
        else if (meta.wordCount < typeConfig.minWordCount) rule('words', `Article has ${meta.wordCount} words; at least ${typeConfig.minWordCount} needed.`);
      }
    }
    const heading = (typeConfig.languageHeading || '').trim();
    if (heading && meta.sections && !meta.sections.some((s: string) => s.includes(heading))) rule('language', `The entry has no "${heading}" section.`);
    const needed = ([] as unknown[]).concat(typeConfig.requiredSections || []).map((x) => String(x).trim()).filter(Boolean);
    if (needed.length) {
      if (!meta.headings) warnings.push("The entry's sections couldn't be read here; check them by hand.");
      else {
        const missing = needed.filter((h) => !meta.headings.some((x: string) => x.includes(h)));
        if (missing.length) rule('sections', `Missing sections: ${missing.join(', ')}.`);
      }
    }
    const made = creationWindow(contest, typeConfig);
    if (typeConfig.createdDuringEventOnly && !within(meta.createdAt, made.start, made.end)) {
      if (!typeConfig.allowExpansions) rule('created', made.custom ? 'The article was not created in the creation window.' : 'The article was not created during the event.');
    }
    if (typeConfig.rejectRedirects && meta.redirectFrom) rule('redirect', `“${meta.redirectFrom}” is a redirect to “${meta.title}”; redirects are not accepted.`);
    if (typeConfig.noDisambig && meta.disambiguation) rule('disambig', 'This is a disambiguation page; these are not accepted.');
    if (typeConfig.minRefs > 0) {
      if (meta.refs == null) warnings.push("The references couldn't be counted; check them by hand.");
      else if (meta.refs < typeConfig.minRefs) rule('refs', `Has ${meta.refs} references; at least ${typeConfig.minRefs} needed.`);
    }
    if (typeConfig.mustBeCreator && !(meta.kind === 'improved' && typeConfig.allowExpansions) && meta.creator && participantName && !sameName(meta.creator, participantName)) {
      rule('creator', `The page was created by ${meta.creator}; only its creator can submit it.`);
    }
  }

  if (contest.type === 'proofread') {
    const pr = meta.proofread;
    if (!pr) rules.push('Not a Wikisource page with a proofreading level.');
    else {
      const LEVELS: Record<number, string> = { 0: 'without text', 1: 'not proofread', 2: 'problematic', 3: 'proofread', 4: 'validated' };
      if (pr.level < typeConfig.minQualityLevel) rule('level', `The page is ${LEVELS[pr.level] || 'at level ' + pr.level}; at least ${LEVELS[typeConfig.minQualityLevel]} is needed.`);
      const books = (typeConfig.indexPages || []).map((b: string) => b.replace(/_/g, ' ').replace(/^(Index:)?/i, 'Index:'));
      if (books.length && !books.includes((pr.index || '').replace(/_/g, ' '))) rule('book', 'This page is not from one of the event\'s books.');
      if (typeConfig.editedDuringEventOnly && !pr.credit && !within(pr.lastEditedAt, contest.startDate, contest.endDate)) rule('edited', 'The page was not changed during the event.');
      if (pr.excluded) rule('book', 'This page is left out of the event.');
      if (pr.credit && !pr.credit.pr && !pr.credit.va) rule('edited', pr.credit.why || 'You did not proofread or validate this page during the event.');
    }
  }

  if (contest.type === 'glam') {
    if (meta.entryType !== 'file') rules.push('Only files are accepted.');
    const required = (typeConfig.requiredCategory || '').replace(/_/g, ' ').trim();
    if (required && !meta.categories.some((c: string) => c.replace(/_/g, ' ') === required)) rule('category', `Missing the batch category “${required}”.`);
    const license = meta.file?.license || '';
    const LICENSES: Record<string, RegExp> = { pd: /public domain|^pd/i, cc0: /cc0/i, ccbysa: /cc[- ]by[- ]sa/i, ccby: /cc[- ]by(?![- ]sa)/i };
    const allowed: string[] = typeConfig.allowedLicenses || [];
    if (!license) warnings.push("The licence couldn't be read; check it manually.");
    else if (allowed.length && !allowed.some((k) => LICENSES[k]?.test(license))) rule('license', `The licence ${license} is not accepted.`);
    if (typeConfig.uploadedDuringEventOnly && !within(meta.createdAt, contest.startDate, contest.endDate)) rule('uploadDate', 'The file was not uploaded during the event.');
  }

  if (contest.type === 'digitization') {
    if (meta.entryType !== 'file') rules.push('Only files are accepted.');
    const MIME: Record<string, string> = { pdf: 'application/pdf', djvu: 'image/vnd.djvu', tiff: 'image/tiff', jpeg: 'image/jpeg' };
    const formats: string[] = typeConfig.fileFormats || [];
    if (meta.file?.mime && formats.length && !formats.some((f) => MIME[f] === meta.file.mime)) {
      rule('format', `${meta.file.mime} files are not accepted (accepted: ${formats.map((f) => f.toUpperCase()).join(', ')}).`);
    }
    const required = (typeConfig.requiredCategory || '').replace(/_/g, ' ').trim();
    if (required && !meta.categories.some((c: string) => c.replace(/_/g, ' ') === required)) rule('category', `Missing the category “${required}”.`);
    if (typeConfig.uploadedDuringEventOnly && !within(meta.createdAt, contest.startDate, contest.endDate)) rule('uploadDate', 'The file was not uploaded during the event.');
  }

  if (contest.type === 'data') {
    if (!meta.entity) rules.push('Not a Wikidata entity.');
    else {
      if (!(typeConfig.entityTypes || []).includes(meta.entity.type)) rules.push(`${meta.entity.type} entities are not accepted.`);
      const missing = (typeConfig.requiredProperties || []).filter((p: string) => !meta.entity.properties.includes(p));
      if (missing.length) rule('properties', `Missing required properties: ${missing.join(', ')}.`);
      if (typeConfig.minStatements > 0 && meta.entity.statementCount < typeConfig.minStatements) {
        rule('statements', `Has ${meta.entity.statementCount} statements; at least ${typeConfig.minStatements} needed.`);
      }
      if (meta.entity.type === 'lexeme') {
        const e = meta.entity;
        const lang = (typeConfig.lexemeLanguage || '').trim();
        if (lang && e.language !== lang) rule('language', `The lexeme's language is ${e.language || '?'}, not ${lang}.`);
        if (typeConfig.minSenses > 0 && (e.senses || 0) < typeConfig.minSenses) rule('senses', `Has ${e.senses || 0} senses; at least ${typeConfig.minSenses} needed.`);
        if (typeConfig.minForms > 0 && (e.forms || 0) < typeConfig.minForms) rule('forms', `Has ${e.forms || 0} forms; at least ${typeConfig.minForms} needed.`);
      }
      if (typeConfig.createdDuringEventOnly && !within(meta.createdAt, contest.startDate, contest.endDate)) rule('created', 'Not created during the event.');
    }
  }

  return { hard, rules, warnings };
}

export function submissionWindow(contest: Loose, now = new Date()): { open: boolean; reason?: string } {
  const opens = contest.submissionOpensAt || contest.startDate;
  const closes = contest.submissionDeadline || contest.endDate;
  if (contest.status !== 'active') return { open: false, reason: 'This event is not accepting submissions.' };
  if (opens && now < opens) return { open: false, reason: 'Submissions have not opened yet.' };
  if (closes && now > closes) return { open: false, reason: 'The submission deadline has passed.' };
  return { open: true };
}

