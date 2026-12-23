/**
 * Adds `date_published` (timestamp) to the dated content collections and
 * backfills it for items already live -- not part of the Directus runtime.
 *
 * date_published is when an item becomes public on the site: empty means
 * "as soon as status is published" (the frontend falls back to
 * date_created), a future value schedules it. The newsletter uses it too:
 * every memo/signal published since the previous send goes in the next one.
 *
 * Backfill: published items with no date_published get local midnight
 * America/Toronto on their `date` (when the old rule made them public), or
 * date_created when that falls within the following 24 hours (created late
 * on the day). Content bulk-imported later keeps its edition midnight.
 * Drafts/review stay empty.
 *
 * The field defaults to CURRENT_TIMESTAMP, so new items (Directus editor or
 * API) get their creation time without anyone filling it in.
 *
 * Idempotent: refreshes existing fields, skips items that already have a
 * value.
 * DRY_RUN=1 prints what would change without writing.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/applyDatePublished.ts
 */
import { createField, readFieldsByCollection, readItems, updateField, updateItem } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

const COLLECTIONS = ['memos', 'signals', 'focus', 'video', 'carousels']
const DRY_RUN = process.env.DRY_RUN === '1'

export const datePublishedField = {
  field: 'date_published',
  type: 'timestamp',
  meta: {
    interface: 'datetime',
    width: 'half',
    note: 'When the item goes public on the site, RSS and sitemaps. Filled with the creation time automatically; set a future time to schedule, or set it to now when publishing an older draft. Memos/signals join the next 1 AM newsletter after this time.',
    conditions: null,
  },
  schema: { is_nullable: true, default_value: 'CURRENT_TIMESTAMP' },
}

function torontoMidnight(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number)
  const noonUtc = new Date(Date.UTC(y!, m! - 1, d!, 12))
  const localHour = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: '2-digit', hour12: false }).format(noonUtc),
  )
  return new Date(Date.UTC(y!, m! - 1, d!, 12 - localHour, 0, 0))
}

function wentLiveAt(date: string, dateCreated: string | null): string {
  const midnight = torontoMidnight(date)
  const created = dateCreated ? new Date(dateCreated) : null
  // Items published since the switch to date_published went live at creation,
  // even when dated for a later edition: never backfill a future time.
  if (created && midnight > new Date()) return created.toISOString()
  const sameDay = created && created > midnight && created.getTime() - midnight.getTime() < 24 * 3600 * 1000
  return (sameDay ? created : midnight).toISOString()
}

async function ensureField(client: AnyClient, collection: string) {
  const fields: Array<{ field: string }> = await client.request(readFieldsByCollection(collection))
  if (!Array.isArray(fields)) throw new Error(`Unexpected /fields/${collection} response: is PUBLIC_URL a Directus server?`)
  if (fields.some((f) => f.field === 'date_published')) {
    if (DRY_RUN) {
      console.log(`  would update meta: ${collection}.date_published`)
      return
    }
    await client.request(updateField(collection, 'date_published', { meta: datePublishedField.meta, schema: datePublishedField.schema }))
    console.log(`  field updated: ${collection}.date_published`)
    return
  }
  if (DRY_RUN) {
    console.log(`  would create: ${collection}.date_published`)
    return
  }
  await client.request(createField(collection, datePublishedField))
  console.log(`  created: ${collection}.date_published`)
}

async function backfill(client: AnyClient, collection: string, fieldExists: boolean) {
  const items: Array<{ id: string; date: string; date_created: string | null; date_published?: string | null }> =
    await client.request(
      readItems(collection, {
        filter: { status: { _eq: 'published' } },
        fields: fieldExists ? ['id', 'date', 'date_created', 'date_published'] : ['id', 'date', 'date_created'],
        limit: -1,
      }),
    )
  const todo = items.filter((i) => !i.date_published && i.date)
  console.log(`  ${collection}: ${items.length} published, ${todo.length} to backfill`)
  if (DRY_RUN) {
    for (const i of todo.slice(0, 3)) console.log(`    e.g. ${i.date} created ${i.date_created} -> ${wentLiveAt(i.date, i.date_created)}`)
    return
  }
  for (const i of todo) {
    await client.request(updateItem(collection, i.id, { date_published: wentLiveAt(i.date, i.date_created) }))
  }
  console.log(`  ${collection}: backfilled ${todo.length}`)
}

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in${DRY_RUN ? ' (dry run)' : ''}.\n`)

  for (const collection of COLLECTIONS) {
    await ensureField(client, collection)
  }
  console.log('')
  for (const collection of COLLECTIONS) {
    const fields: Array<{ field: string }> = await client.request(readFieldsByCollection(collection))
    await backfill(client, collection, fields.some((f) => f.field === 'date_published'))
  }

  console.log('\nDone.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
