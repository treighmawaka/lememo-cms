/**
 * Editorial body helpers shared by the applyEditorialBody / backfillEditorialBody /
 * revertEditorialBody scripts -- not part of the Directus runtime.
 *
 * EDITORIAL_PLAIN_TEXT_JS is plain JavaScript source: it is pasted into the
 * Directus validation flows (Run Script sandbox, no imports) AND evaluated
 * here, so the reports these scripts print count exactly like the flow does.
 * It mirrors editorialPlainText in the site repo (lememo shared/utils/editorialBody.ts):
 * keep the two in step.
 */

export const EDITORIAL_BODY_MAX_CHARS = 800

export const EDITORIAL_PLAIN_TEXT_JS = String.raw`function editorialPlainText(markdown) {
  if (!markdown) return '';
  return String(markdown)
    .replace(/\r\n?/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<(https?:[^>\s]+)>/g, '$1')
    .replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(>[ \t]?)+/gm, '')
    .replace(/^[ \t]*([-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/\*(?=\S)([^*\n]*?\S)\*/g, '$1')
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, '$1$2')
    .replace(/~~(?=\S)([^~\n]*?\S)~~/g, '$1')
    .replace(/\x60([^\x60\n]*)\x60/g, '$1')
    .replace(/\\([\\\x60*_{}[\]()#+\-.!>~|])/g, '$1')
    .split(/\n[ \t]*\n+/)
    .map(function (paragraph) { return paragraph.replace(/\s+/g, ' ').trim(); })
    .filter(Boolean)
    .join('\n\n');
}
function countEditorialCharacters(markdown) {
  return Array.from(editorialPlainText(markdown).replace(/\s+/g, ' ')).length;
}
function resolveEditorialBody(item) {
  var body = item && typeof item.body === 'string' ? item.body.trim() : '';
  if (body) return body;
  return [item && item.what, item && item.why]
    .map(function (value) { return typeof value === 'string' ? value.trim() : ''; })
    .filter(Boolean)
    .join('\n\n');
}`

export interface EditorialFields {
  body?: string | null
  what?: string | null
  why?: string | null
}

const helpers = new Function(`${EDITORIAL_PLAIN_TEXT_JS}\nreturn { editorialPlainText, countEditorialCharacters, resolveEditorialBody };`)() as {
  editorialPlainText: (markdown?: string | null) => string
  countEditorialCharacters: (markdown?: string | null) => number
  resolveEditorialBody: (item: EditorialFields) => string
}

export const { editorialPlainText, countEditorialCharacters, resolveEditorialBody } = helpers
