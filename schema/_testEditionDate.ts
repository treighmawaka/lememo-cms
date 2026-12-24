/**
 * Live check of the edition-date flows (applyEditionDate.ts) on throwaway
 * drafts: one Focus, one carousel, one video. Each draft is deleted at the
 * end, even when a check fails. Drafts never show on the site (status
 * "draft"). Both Directus instances share the production database: run it
 * only once the flows are applied, and only with the editor's go.
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/_testEditionDate.ts
 */
import { createItem, deleteItem, readItem, updateItem } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

const STAMP = Date.now()
const DRAFTS: Array<{ collection: string; data: Record<string, unknown> }> = [
  { collection: 'focus', data: { category: 'Test' } },
  { collection: 'carousels', data: {} },
  { collection: 'video', data: { video_url: 'https://www.youtube.com/watch?v=test' } },
]

let failures = 0
function check(label: string, got: unknown, want: unknown) {
  const ok = got === want
  if (!ok) failures++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}: ${String(got)}${ok ? '' : ` (expected ${String(want)})`}`)
}

async function dateOf(client: AnyClient, collection: string, id: string): Promise<string> {
  const row = await client.request(readItem(collection, id, { fields: ['date'] }))
  return String(row.date).slice(0, 10)
}

async function testCollection(client: AnyClient, collection: string, extra: Record<string, unknown>) {
  console.log(`\n${collection}`)
  const slug = `zz-test-edition-date-${STAMP}`
  const created = await client.request(createItem(collection, {
    status: 'draft',
    slug,
    title: 'Test date automatique (à supprimer)',
    description: 'Brouillon de test, supprimé automatiquement.',
    date_published: '2026-11-09T04:34:58Z', // 23:34 Toronto, 05:34 Kinshasa
    ...extra,
  }, { fields: ['id'] }))
  const id = created.id as string
  try {
    check('create: Kinshasa day of date_published', await dateOf(client, collection, id), '2026-11-09')

    await client.request(updateItem(collection, id, { title: 'Test date automatique : titre corrigé' }))
    check('title corrected: date unchanged', await dateOf(client, collection, id), '2026-11-09')

    // An older item dated by its Toronto day (one of the exceptions)
    await client.request(updateItem(collection, id, { date: '2026-11-08' }))
    await client.request(updateItem(collection, id, { title: 'Test date automatique : second titre' }))
    check('exception kept on a title correction', await dateOf(client, collection, id), '2026-11-08')
    await client.request(updateItem(collection, id, { date_published: '2026-11-09T04:34:58Z' }))
    check('exception kept when the same date_published is saved again', await dateOf(client, collection, id), '2026-11-08')

    await client.request(updateItem(collection, id, { date_published: '2026-12-26T23:30:00Z' }))
    check('date_published changed: new Kinshasa day', await dateOf(client, collection, id), '2026-12-27')
  } finally {
    await client.request(deleteItem(collection, id))
    console.log(`  draft deleted (${slug})`)
  }
}

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}.`)
  for (const draft of DRAFTS) await testCollection(client, draft.collection, draft.data)
  console.log(`\n${failures ? `${failures} check(s) failed` : 'All checks passed'}.`)
  process.exit(failures ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
