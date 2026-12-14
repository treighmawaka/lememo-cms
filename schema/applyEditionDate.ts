/**
 * Derives each memo/signal `date` (the web edition it belongs to) from its
 * `date_published`: the Kinshasa calendar day it goes public. Not part of
 * the Directus runtime.
 *
 * Before this, editors dated items by the newsletter send that carries them,
 * so an item published on the 14th showed on the site as "Le Memo du 15",
 * a day that hadn't happened yet for readers. The newsletter does not use
 * `date`: it carries every item published since the previous 1 AM Toronto
 * send, so it is unaffected.
 *
 * 1. Installs a blocking flow on memos/signals create/update that sets `date`
 *    from `date_published` (or now, on create without one). Africa/Kinshasa
 *    is UTC+1 with no DST, so the script needs no Intl support.
 * 2. Makes `date` read-only and optional in the editor (the flow fills it;
 *    the column stays NOT NULL).
 * 3. Re-dates items whose `date` is later than the day they went public.
 *    The site's moved-story middleware 301s their old URLs.
 *
 * Idempotent. DRY_RUN=1 prints what would change without writing.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/applyEditionDate.ts
 */
import { createFlow, createOperation, readFlows, readItems, updateField, updateFlow, updateItem, updateOperation } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

const COLLECTIONS = ['memos', 'signals']
const FLOW_NAME = 'Edition date from date_published'
const DRY_RUN = process.env.DRY_RUN === '1'
const KINSHASA_OFFSET_MS = 3600 * 1000

const FLOW_SCRIPT = `module.exports = async function (data) {
  const payload = data.$trigger.payload;
  const isCreate = String(data.$trigger.event || '').endsWith('.create');
  const raw = payload.date_published;
  if (!isCreate && !raw) return payload;
  const at = raw ? new Date(/(z|[+-]\\d\\d:?\\d\\d)$/i.test(raw) ? raw : raw + 'Z') : new Date();
  if (isNaN(at.getTime())) return payload;
  return { ...payload, date: new Date(at.getTime() + ${KINSHASA_OFFSET_MS}).toISOString().slice(0, 10) };
};`

const dateFieldMeta = {
  readonly: true,
  required: false,
  note: 'Set automatically: the day (Kinshasa time) of "date_published". Groups items into a web edition. The newsletter carries every item published since its previous 1 AM send, whatever this date.',
}

function editionDate(datePublished: string): string {
  return new Date(new Date(datePublished).getTime() + KINSHASA_OFFSET_MS).toISOString().slice(0, 10)
}

async function ensureFlow(client: AnyClient) {
  const options = { type: 'filter', scope: ['items.create', 'items.update'], collections: COLLECTIONS, return: '$last' }
  const flows: Array<{ id: string; operation: string | null }> = await client.request(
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
    icon: 'event',
    status: 'active',
    trigger: 'event',
    accountability: 'all',
    options,
    description: 'Sets memos/signals `date` to the Kinshasa day of `date_published`.',
  }))
  const operation = await client.request(createOperation({
    flow: flow.id,
    name: 'Set date',
    key: 'set_date',
    type: 'exec',
    position_x: 19,
    position_y: 1,
    options: { code: FLOW_SCRIPT },
  }))
  await client.request(updateFlow(flow.id, { operation: operation.id }))
  console.log(`  flow created: ${flow.id}`)
}

async function ensureFieldMeta(client: AnyClient, collection: string) {
  if (DRY_RUN) {
    console.log(`  would make ${collection}.date read-only`)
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

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in${DRY_RUN ? ' (dry run)' : ''}.\n`)

  await ensureFlow(client)
  for (const collection of COLLECTIONS) await ensureFieldMeta(client, collection)
  console.log('')
  for (const collection of COLLECTIONS) await redate(client, collection)

  console.log('\nDone.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
