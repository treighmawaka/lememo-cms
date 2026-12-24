/**
 * Derives each item's displayed `date` from its `date_published`: the
 * Kinshasa calendar day it goes public. Memos, signals, Focus, carousels and
 * videos. Not part of the Directus runtime.
 *
 * Before this, editors dated memos/signals by the newsletter send that
 * carries them, and Focus/carousels/videos by hand in the date picker, whose
 * "today" is the editor's own clock (Toronto). An item published in the
 * Toronto evening then showed a day that hadn't happened yet in Kinshasa, or
 * the day before it. The newsletter does not use `date`: it carries every
 * item published since the previous 1 AM Toronto send.
 *
 * 1. Two blocking flows:
 *    - on create: sets `date` from `date_published` (or now, without one);
 *    - on update: sets `date` only when `date_published` itself changes,
 *      compared with the stored value (read first). Correcting a title or a
 *      photo, or saving the same `date_published` again, never changes it.
 *      A batch update changes `date` only if every row's `date_published`
 *      changes. Clearing `date_published` keeps the date.
 *    Africa/Kinshasa is UTC+1 with no DST, so the scripts need no Intl.
 * 2. Makes `date` read-only and optional in the editor (the flows fill it;
 *    the column stays NOT NULL).
 * 3. Changes no existing date. REDATE=1 re-dates memos/signals whose `date`
 *    is later than the day they went public (done once on 2026-12-18; the
 *    site's moved-story middleware 301s their old URLs).
 *
 * Idempotent. DRY_RUN=1 prints what would change without writing.
 * Back up first: the flows, their operations and the field settings.
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/applyEditionDate.ts
 */
import {
  createFlow,
  createOperation,
  deleteOperations,
  readFlows,
  readItems,
  readOperations,
  updateField,
  updateFlow,
  updateItem,
} from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

// ============================================================================
// Constants
// ============================================================================

const COLLECTIONS = ['memos', 'signals', 'focus', 'carousels', 'video']
const REDATE_COLLECTIONS = ['memos', 'signals']
const CREATE_FLOW_NAME = 'Edition date from date_published'
const UPDATE_FLOW_NAME = 'Edition date from date_published: on update'
const DRY_RUN = process.env.DRY_RUN === '1'
const REDATE = process.env.REDATE === '1'
const KINSHASA_OFFSET_MS = 3600 * 1000

// Shared by both scripts: parse a Directus timestamp (with or without a zone,
// no zone meaning UTC) and give its Kinshasa day.
const DATE_HELPERS_JS = `
  function toInstant(raw) {
    if (!raw) return null;
    var s = String(raw);
    var at = new Date(/(z|[+-]\\d\\d:?\\d\\d)$/i.test(s) ? s : s + 'Z');
    return isNaN(at.getTime()) ? null : at;
  }
  function kinshasaDay(at) {
    return new Date(at.getTime() + ${KINSHASA_OFFSET_MS}).toISOString().slice(0, 10);
  }`

const CREATE_SCRIPT = `module.exports = async function (data) {
  ${DATE_HELPERS_JS}
  var payload = data.$trigger.payload || {};
  var at = 'date_published' in payload && payload.date_published ? toInstant(payload.date_published) : new Date();
  if (!at) return payload;
  return Object.assign({}, payload, { date: kinshasaDay(at) });
};`

// data.previous: the stored rows, read by the operation before this one.
const UPDATE_SCRIPT = `module.exports = async function (data) {
  ${DATE_HELPERS_JS}
  var payload = data.$trigger.payload || {};
  if (!('date_published' in payload)) return payload;
  var at = toInstant(payload.date_published);
  if (!at) return payload;
  var previous = [].concat(data.previous || []).filter(Boolean);
  if (!previous.length) return payload;
  var everyRowChanges = previous.every(function (row) {
    var before = toInstant(row.date_published);
    return !before || before.getTime() !== at.getTime();
  });
  if (!everyRowChanges) return payload;
  return Object.assign({}, payload, { date: kinshasaDay(at) });
};`

const dateFieldMeta = {
  readonly: true,
  required: false,
  note: 'Set automatically: the day (Kinshasa time) of "date_published". Changes only when "date_published" changes. The newsletter carries every item published since its previous 1 AM send, whatever this date.',
}

// ============================================================================
// Helpers
// ============================================================================

function editionDate(datePublished: string): string {
  return new Date(new Date(datePublished).getTime() + KINSHASA_OFFSET_MS).toISOString().slice(0, 10)
}

async function ensureFlow(
  client: AnyClient,
  name: string,
  scope: string,
  description: string,
  chain: Array<{ key: string; name: string; type: string; options: Record<string, unknown> }>,
) {
  const options = { type: 'filter', scope: [scope], collections: COLLECTIONS, return: '$last' }
  const flows: Array<{ id: string; operation: string | null }> = await client.request(
    readFlows({ filter: { name: { _eq: name } }, fields: ['id', 'operation'] }),
  )
  const existing = flows[0]

  if (DRY_RUN) {
    console.log(`  would ${existing ? 'update' : 'create'} flow "${name}": ${scope} on ${COLLECTIONS.join(', ')}; ${chain.map(s => s.key).join(' → ')}`)
    return
  }

  const flow = existing ?? await client.request(createFlow({
    name,
    icon: 'event',
    status: 'active',
    trigger: 'event',
    accountability: 'all',
    options,
    description,
  }))
  if (existing) await client.request(updateFlow(existing.id, { options, status: 'active', description }))

  // Rebuild the chain from its last operation back, so each `resolve` points forward
  const stale: Array<{ id: string }> = await client.request(readOperations({ filter: { flow: { _eq: flow.id } }, fields: ['id'] }))
  if (stale.length) {
    await client.request(updateFlow(flow.id, { operation: null }))
    await client.request(deleteOperations(stale.map(op => op.id)))
  }

  let next: string | null = null
  for (let i = chain.length - 1; i >= 0; i--) {
    const step = chain[i]!
    const created: { id: string } = await client.request(createOperation({
      flow: flow.id,
      ...step,
      position_x: 19 + i * 18,
      position_y: 1,
      resolve: next,
    }))
    next = created.id
  }
  await client.request(updateFlow(flow.id, { operation: next }))
  console.log(`  flow ${existing ? 'updated' : 'created'}: "${name}" (${flow.id})`)
}

async function ensureFieldMeta(client: AnyClient, collection: string) {
  if (DRY_RUN) {
    console.log(`  would make ${collection}.date read-only and optional`)
    return
  }
  await client.request(updateField(collection, 'date', { meta: dateFieldMeta }))
  console.log(`  field updated: ${collection}.date`)
}

async function redate(client: AnyClient, collection: string) {
  const items: Array<{ id: string; slug: string; date: string; date_published: string | null }> = await client.request(
    readItems(collection, {
      filter: { date_published: { _nnull: true } },
      fields: ['id', 'slug', 'date', 'date_published'],
      limit: -1,
    }),
  )
  const todo = items
    .map((i) => ({ ...i, next: editionDate(i.date_published!) }))
    .filter((i) => i.date > i.next)
  console.log(`  ${collection}: ${todo.length} item(s) dated after the day they went public`)
  for (const i of todo) {
    console.log(`    ${i.date} -> ${i.next}  ${i.slug}`)
    if (!DRY_RUN) await client.request(updateItem(collection, i.id, { date: i.next }))
  }
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : ''}.\n`)

  await ensureFlow(client, CREATE_FLOW_NAME, 'items.create',
    'Sets `date` to the Kinshasa day of `date_published` (or of now) on a new memo, signal, Focus, carousel or video.',
    [{ key: 'set_date', name: 'Set date', type: 'exec', options: { code: CREATE_SCRIPT } }])
  await ensureFlow(client, UPDATE_FLOW_NAME, 'items.update',
    'Sets `date` to the Kinshasa day of `date_published` when `date_published` itself changes.',
    [
      {
        key: 'previous',
        name: 'Read stored date_published',
        type: 'item-read',
        options: {
          collection: '{{$trigger.collection}}',
          key: '{{$trigger.keys}}',
          permissions: '$full',
          emitEvents: false,
          query: { fields: ['date_published'] },
        },
      },
      { key: 'set_date', name: 'Set date', type: 'exec', options: { code: UPDATE_SCRIPT } },
    ])

  for (const collection of COLLECTIONS) await ensureFieldMeta(client, collection)

  if (REDATE) {
    console.log('')
    for (const collection of REDATE_COLLECTIONS) await redate(client, collection)
  }

  console.log('\nDone.')
  process.exit(0)
}

if (process.argv[1]?.endsWith('applyEditionDate.ts')) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

export { CREATE_SCRIPT, UPDATE_SCRIPT }
