/**
 * Adds `anchor` to chronology_events: the permanent part of an event's
 * link on the site (/chronologie/<slug>#<anchor>) -- not part of the
 * Directus runtime.
 *
 * 1. Creates the field: unique (duplicates are refused by the database),
 *    lowercase letters, digits and hyphens, read-only in the editor once
 *    filled, so editing a title or a date never changes it.
 * 2. Installs a blocking flow on chronology_events:
 *    - create: an event saved without an anchor gets one from its date
 *      and title, with the same rule as the site
 *      (lememo/shared/utils/chronology.ts, generateEventAnchor);
 *    - update: clearing a filled anchor is refused.
 * 3. FILL=1 fills the anchors of existing events that have none, with the
 *    same rule. Run it only once the rewritten titles are approved.
 *
 * Idempotent. DRY_RUN=1 prints what would change without writing.
 *
 * Usage (production, see the two-instances note):
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/applyChronologyAnchor.ts
 */
import { createField, createFlow, createOperation, readFieldsByCollection, readFlows, readItems, updateField, updateFlow, updateItem, updateOperation } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

const COLLECTION = 'chronology_events'
const FLOW_NAME = 'Chronology event anchor'
const DRY_RUN = process.env.DRY_RUN === '1'
const FILL = process.env.FILL === '1'

const ANCHOR_PATTERN = '^[a-z0-9]+(-[a-z0-9]+)*$'

const anchorField = {
  field: 'anchor',
  type: 'string',
  meta: {
    interface: 'input',
    width: 'half',
    options: { font: 'monospace', placeholder: 'Rempli automatiquement à l’enregistrement', trim: true },
    note: 'Identifiant permanent du fait dans l’adresse de la page (…#ancre). Laissé vide, il est créé à l’enregistrement à partir de la date et du titre. Il ne change plus ensuite, même si la date ou le titre changent. Minuscules, chiffres et tirets.',
    validation: { _and: [{ anchor: { _regex: ANCHOR_PATTERN } }] },
    validation_message: 'Minuscules, chiffres et tirets uniquement (ex. 1965-11-25-mobutu-prend-le-pouvoir).',
    conditions: [{ name: 'Ancre fixée', rule: { _and: [{ anchor: { _nnull: true } }, { anchor: { _nempty: true } }] }, readonly: true }],
  },
  schema: { is_nullable: true, is_unique: true, max_length: 120 },
}

// Same rule as lememo/shared/utils/chronology.ts (generateEventAnchor,
// splitNote, anchorSlug) and shared/utils/frenchDate.ts (parseFrenchDate).
// Keep the two in step.
const ANCHOR_RULE = `
const MONTHS = { janvier: '01', 'février': '02', fevrier: '02', mars: '03', avril: '04', mai: '05', juin: '06', juillet: '07', 'août': '08', aout: '08', septembre: '09', octobre: '10', novembre: '11', 'décembre': '12', decembre: '12' };
const STOP = new Set(['a', 'au', 'aux', 'de', 'des', 'du', 'd', 'l', 'la', 'le', 'les', 'et', 'en', 'un', 'une', 'sur', 'par', 'pour', 'dans', 'avec', 'son', 'sa', 'ses', 'qui', 'que']);
function isoDate(text) {
  const y = String(text || '').match(/(?:^|\\D)((?:1[5-9]|20)\\d{2})(?!\\d)/);
  if (!y) return '';
  const year = y[1];
  const head = text.slice(0, text.indexOf(year));
  let month, monthAt = -1;
  for (const m of head.matchAll(/[a-zà-ÿ]+/gi)) {
    const v = MONTHS[m[0].toLowerCase()];
    if (v) { month = v; monthAt = m.index; break; }
  }
  if (!month) return year;
  const day = (head.slice(0, monthAt).match(/(\\d{1,2})(?:er)?/) || [])[1];
  if (!day || Number(day) < 1 || Number(day) > 31) return year + '-' + month;
  return year + '-' + month + '-' + day.padStart(2, '0');
}
function title(note) {
  const lines = String(note || '').split('\\n').map((l) => l.trim()).filter(Boolean);
  let first = lines[0] || '';
  const end = first.match(/(?<![\\s(«][A-ZÀ-Ö])[.!?…](?:\\s*[»)])?\\s+(?=[A-ZÀ-ÖØ-Þ«"])/);
  if (end && end.index !== undefined) first = first.slice(0, end.index + end[0].length).trim();
  return first.replace(/[.,;:]+$/, '').trim();
}
function slug(text) {
  const words = text.normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const kept = [];
  let length = 0;
  for (const w of words) {
    const next = length + (kept.length ? 1 : 0) + w.length;
    if (next > 40 && kept.length) break;
    kept.push(w);
    length = next;
  }
  while (kept.length > 1 && STOP.has(kept[kept.length - 1])) kept.pop();
  return kept.join('-');
}
function anchorFor(event, note) {
  const iso = isoDate(event) || 'sans-date';
  const s = slug(title(note));
  return s ? iso + '-' + s : iso;
}`

const FLOW_SCRIPT = `${ANCHOR_RULE}
module.exports = async function (data) {
  const payload = data.$trigger.payload;
  const isCreate = String(data.$trigger.event || '').endsWith('.create');
  const has = Object.prototype.hasOwnProperty.call(payload, 'anchor');
  const value = typeof payload.anchor === 'string' ? payload.anchor.trim() : payload.anchor;
  if (!isCreate) {
    if (has && !value) throw new Error('L’ancre d’un fait ne peut pas être effacée : elle sert aux liens déjà partagés.');
    return payload;
  }
  if (value) return payload;
  if (!payload.event || !payload.note) return payload;
  return { ...payload, anchor: anchorFor(payload.event, payload.note) };
};`

async function ensureField(client: AnyClient) {
  const fields: Array<{ field: string }> = await client.request(readFieldsByCollection(COLLECTION))
  if (!Array.isArray(fields)) throw new Error('Unexpected /fields response: is PUBLIC_URL a Directus server?')
  const exists = fields.some(f => f.field === 'anchor')
  if (DRY_RUN) {
    console.log(exists ? '  would update meta: anchor' : '  would create: anchor')
    return
  }
  if (exists) {
    await client.request(updateField(COLLECTION, 'anchor', { meta: anchorField.meta }))
    console.log('  field updated: anchor')
  }
  else {
    await client.request(createField(COLLECTION, anchorField))
    console.log('  created: anchor')
  }
}

async function ensureFlow(client: AnyClient) {
  const options = { type: 'filter', scope: ['items.create', 'items.update'], collections: [COLLECTION], return: '$last' }
  const flows: Array<{ id: string, operation: string | null }> = await client.request(
    readFlows({ filter: { name: { _eq: FLOW_NAME } }, fields: ['id', 'operation'] }),
  )
  const existing = flows[0]

  if (DRY_RUN) {
    console.log(existing ? `  would update flow ${existing.id}` : `  would create flow "${FLOW_NAME}"`)
    return
  }

  if (existing?.operation) {
    await client.request(updateFlow(existing.id, { options, status: 'active' }))
    await client.request(updateOperation(existing.operation, { options: { code: FLOW_SCRIPT } }))
    console.log(`  flow updated: ${existing.id}`)
    return
  }

  const flow = existing ?? await client.request(createFlow({
    name: FLOW_NAME,
    icon: 'link',
    status: 'active',
    trigger: 'event',
    accountability: 'all',
    options,
    description: 'Gives a new chronology event a permanent anchor from its date and title; refuses clearing one.',
  }))
  const operation = await client.request(createOperation({
    flow: flow.id,
    name: 'Set anchor',
    key: 'set_anchor',
    type: 'exec',
    position_x: 19,
    position_y: 1,
    options: { code: FLOW_SCRIPT },
  }))
  await client.request(updateFlow(flow.id, { operation: operation.id }))
  console.log(`  flow created: ${flow.id}`)
}

async function fill(client: AnyClient) {
  // eslint-disable-next-line no-new-func -- evaluates the same rule the flow runs
  const anchorFor = new Function(`${ANCHOR_RULE}; return anchorFor;`)() as (event: string, note: string) => string
  const items: Array<{ id: string, event: string, note: string, anchor: string | null, chronologie: string, sort: number }> = await client.request(
    readItems(COLLECTION, { fields: ['id', 'event', 'note', 'anchor', 'chronologie', 'sort'], sort: ['chronologie', 'sort'], limit: -1 }),
  )
  const taken = new Set(items.map(i => i.anchor).filter(Boolean))
  const todo = items.filter(i => !i.anchor)
  console.log(`  ${items.length} events, ${todo.length} without an anchor`)
  for (const item of todo) {
    let anchor = anchorFor(item.event, item.note)
    if (taken.has(anchor)) {
      let n = 2
      while (taken.has(`${anchor}-${n}`)) n++
      anchor = `${anchor}-${n}`
    }
    taken.add(anchor)
    console.log(`    ${anchor}`)
    if (!DRY_RUN) await client.request(updateItem(COLLECTION, item.id, { anchor }))
  }
}

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : ''}.\n`)

  await ensureField(client)
  await ensureFlow(client)
  if (FILL) await fill(client)

  console.log('\nDone.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
