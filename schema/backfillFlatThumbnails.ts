/**
 * Re-resolves thumbnail_file for memos/signals items that were left
 * unresolved by migrateFlatMemoSignal.ts (at the time, their image wasn't
 * yet registered in directus_files) -- not part of the Directus runtime.
 * Run after scripts/media-sync.ts --live has registered any newly-synced R2
 * objects.
 *
 * The flat memos/signals collections don't retain the original CDN URL
 * (only the resolved thumbnail_file relation), so this looks it back up from
 * the old nested memo/signal collections (kept as read-only historical
 * reference), matching by date + sort (the original array index, preserved
 * verbatim by migrateFlatMemoSignal.ts).
 *
 * Idempotent: only touches items where thumbnail_file is still null.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/backfillFlatThumbnails.ts
 */
import { readFiles, readItems, updateItem } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

const CDN_ORIGIN = 'https://cdn.lememo.news'

const TARGETS = [
  { oldCollection: 'memo', newCollection: 'memos' },
  { oldCollection: 'signal', newCollection: 'signals' },
]

function urlToR2Key(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url.startsWith(`${CDN_ORIGIN}/`)) return undefined
  return url.slice(CDN_ORIGIN.length + 1)
}

async function main() {
  const client = getClient()
  await login(client)
  console.log('Logged in.\n')

  const allFiles = await client.request(readFiles({ limit: -1, fields: ['id', 'filename_disk'] }) as AnyClient)
  const byLowerKey = new Map<string, string>()
  for (const f of allFiles as { id: string; filename_disk: string | null }[]) {
    if (f.filename_disk) byLowerKey.set(f.filename_disk.toLowerCase(), f.id)
  }

  for (const { oldCollection, newCollection } of TARGETS) {
    console.log(`=== ${newCollection} ===`)
    const unresolved = await client.request(
      readItems(newCollection, { filter: { thumbnail_file: { _null: true } }, limit: -1, fields: ['id', 'slug', 'date', 'sort'] }) as AnyClient,
    )

    const oldDaysByDate = new Map<string, AnyClient>()
    let resolved = 0
    let stillUnresolved = 0

    for (const item of unresolved as AnyClient[]) {
      if (!oldDaysByDate.has(item.date)) {
        const days = await client.request(
          readItems(oldCollection, { filter: { date: { _eq: item.date } }, limit: 1 }) as AnyClient,
        )
        oldDaysByDate.set(item.date, days[0])
      }
      const oldDay = oldDaysByDate.get(item.date)
      const oldItem = oldDay && Array.isArray(oldDay.items) ? oldDay.items[item.sort] : undefined
      const key = urlToR2Key(oldItem?.image)
      const fileId = key ? byLowerKey.get(key.toLowerCase()) : undefined

      if (fileId) {
        await client.request(updateItem(newCollection, item.id, { thumbnail_file: fileId }) as AnyClient)
        console.log(`  resolved: ${item.slug}`)
        resolved++
      } else {
        console.log(`  still unresolved: ${item.slug} (image: ${oldItem?.image ?? '(not found in old collection)'})`)
        stillUnresolved++
      }
    }

    console.log(`  resolved: ${resolved}, still unresolved: ${stillUnresolved}\n`)
  }

  console.log('Done.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
