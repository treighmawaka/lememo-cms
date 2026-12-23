/**
 * Fills memos/signals `body` from their legacy `what` + `why` -- not part of
 * the Directus runtime. Run after applyEditorialBody.ts.
 *
 * body = what, a blank line, why: both trimmed, otherwise untouched (Markdown,
 * paragraph breaks and length kept as written, nothing rewritten or cut).
 * Only `body` is written, and only where it is empty: a non-empty body is never
 * overwritten and `what` / `why` are never cleared. IDs, slugs, dates, status,
 * taxonomy, dossiers, images and sources are not in the payload. The edit-time
 * flow lets these through even past 800 characters, since the text is no
 * longer than what was already stored.
 *
 * Before writing it saves every row's id/slug/body/what/why to
 * backups/editorial-body-<collection>-<timestamp>.json, and after writing it
 * re-reads each row to check body === resolved legacy text and what/why unchanged.
 *
 * Idempotent: a second run finds nothing to fill.
 * DRY_RUN=1   report only (counts, items already over 800, samples).
 * VERIFY=1    no writes, check every row resolves to the same text as before.
 *
 * Usage:
 *   set -a && source .env.production && set +a && DRY_RUN=1 pnpm exec tsx schema/backfillEditorialBody.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { readItems, updateItem } from '@directus/sdk'

import { EDITORIAL_BODY_MAX_CHARS, countEditorialCharacters, resolveEditorialBody } from './editorialBody'
import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

interface Row {
  id: string
  slug: string
  date: string
  status: string
  body: string | null
  what: string | null
  why: string | null
}

const COLLECTIONS = ['memos', 'signals']
const DRY_RUN = process.env.DRY_RUN === '1'
const VERIFY = process.env.VERIFY === '1'
const BACKUP_DIR = path.resolve(process.cwd(), 'backups')

// ============================================================================
// Helpers
// ============================================================================

async function readRows(client: AnyClient, collection: string): Promise<Row[]> {
  const query = (fields: string[]) => client.request(readItems(collection, { fields, sort: ['date', 'sort'], limit: -1 }))
  try {
    return await query(['id', 'slug', 'date', 'status', 'body', 'what', 'why'])
  }
  catch (err) {
    // Before applyEditorialBody.ts the field does not exist: a dry run still reports
    if (!DRY_RUN) throw err
    console.log('  (no body field yet, reading what/why only)')
    const rows: Row[] = await query(['id', 'slug', 'date', 'status', 'what', 'why'])
    return rows.map(row => ({ ...row, body: null }))
  }
}

function legacyText(row: Row): string {
  return resolveEditorialBody({ what: row.what, why: row.why })
}

function backup(collection: string, rows: Row[]): string {
  mkdirSync(BACKUP_DIR, { recursive: true })
  const file = path.join(BACKUP_DIR, `editorial-body-${collection}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, JSON.stringify(rows, null, 2))
  return file
}

function verify(collection: string, before: Map<string, Row>, after: Row[]): number {
  let problems = 0
  for (const row of after) {
    const old = before.get(row.id)
    if (!old) continue
    if (row.what !== old.what || row.why !== old.why) {
      console.log(`    ! ${collection}/${row.slug}: what/why changed`)
      problems++
    }
    const expected = old.body?.trim() ? old.body : legacyText(old)
    if (expected && row.body !== expected) {
      console.log(`    ! ${collection}/${row.slug}: body does not match the expected text`)
      problems++
    }
    if (resolveEditorialBody(row) !== resolveEditorialBody(old)) {
      console.log(`    ! ${collection}/${row.slug}: displayed text would change`)
      problems++
    }
  }
  return problems
}

async function backfill(client: AnyClient, collection: string): Promise<number> {
  console.log(`\n=== ${collection} ===`)
  const rows = await readRows(client, collection)
  const todo = rows.filter(row => !row.body?.trim() && legacyText(row))
  const empty = rows.filter(row => !resolveEditorialBody(row))
  const overLimit = rows.filter(row => countEditorialCharacters(resolveEditorialBody(row)) > EDITORIAL_BODY_MAX_CHARS)

  console.log(`  ${rows.length} rows, ${rows.length - todo.length - empty.length} already have a body, ${todo.length} to fill from what + why`)
  console.log(`  ${overLimit.length} rows over ${EDITORIAL_BODY_MAX_CHARS} visible characters (kept as is, never cut)`)
  if (empty.length) console.log(`  ${empty.length} rows with no editorial text at all: ${empty.map(r => r.slug).join(', ')}`)

  if (VERIFY) {
    const unfilled = rows.filter(row => !row.body?.trim() && legacyText(row))
    console.log(unfilled.length ? `  ! ${unfilled.length} rows still without body` : '  every row with text has a body')
    return unfilled.length
  }

  if (DRY_RUN) {
    for (const row of todo.slice(0, 3)) {
      console.log(`\n  --- sample ${row.date} ${row.slug} (${countEditorialCharacters(legacyText(row))} chars)\n${legacyText(row)}`)
    }
    return 0
  }

  if (!todo.length) return 0
  console.log(`  backup: ${backup(collection, rows)}`)

  for (const [index, row] of todo.entries()) {
    await client.request(updateItem(collection, row.id, { body: legacyText(row) }))
    if ((index + 1) % 50 === 0) console.log(`  ${index + 1}/${todo.length}`)
  }
  console.log(`  filled ${todo.length}`)

  const problems = verify(collection, new Map(rows.map(row => [row.id, row])), await readRows(client, collection))
  console.log(problems ? `  ! ${problems} verification problem(s)` : '  verified: bodies match, what/why untouched')
  return problems
}

// ============================================================================
// Exports
// ============================================================================

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : VERIFY ? ' (verify only)' : ''}.`)

  let problems = 0
  for (const collection of COLLECTIONS) problems += await backfill(client, collection)

  console.log(problems ? `\n${problems} problem(s).` : '\nDone.')
  process.exit(problems ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
