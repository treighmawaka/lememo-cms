/**
 * Drops the old visuels collection and focus.visuel -- not part of the
 * Directus runtime. Second half of migrateVisuelsToCarousels.ts: run it only
 * once the site reads carousels in production.
 *
 * Refuses to run unless every visuels row exists in carousels and every
 * focus.visuel matches focus.carousel, so nothing is lost. Deleting the
 * collection also removes its permissions, presets and relations.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/dropVisuels.ts
 */
import { deleteCollection, deleteField, readFieldsByCollection, readItems } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

async function ids(client: AnyClient, collection: string): Promise<Set<string>> {
  const rows = await client.request(readItems(collection, { limit: -1, fields: ['id'] }))
  return new Set(rows.map((r: { id: string }) => r.id))
}

async function main() {
  const client = getClient()
  await login(client)

  const fromIds = await ids(client, 'visuels')
  const toIds = await ids(client, 'carousels')
  const missing = [...fromIds].filter((id) => !toIds.has(id))
  if (missing.length) throw new Error(`${missing.length} visuels rows are not in carousels: ${missing.join(', ')}`)

  const focus = await client.request(readItems('focus', { limit: -1, fields: ['id', 'visuel', 'carousel'], filter: { visuel: { _nnull: true } } }))
  const mismatched = focus.filter((f: { visuel: string; carousel: string | null }) => f.visuel !== f.carousel)
  if (mismatched.length) throw new Error(`${mismatched.length} focus rows have visuel != carousel`)

  const focusFields = await client.request(readFieldsByCollection('focus'))
  if (focusFields.some((f: { field: string }) => f.field === 'visuel')) {
    console.log('- field focus.visuel')
    await client.request(deleteField('focus', 'visuel'))
  }
  console.log('- collection visuels')
  await client.request(deleteCollection('visuels'))
  console.log('\nDone.')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
