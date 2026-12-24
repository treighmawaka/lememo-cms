/**
 * Rollback for applyEditorialBody.ts -- not part of the Directus runtime.
 *
 * Run it BEFORE redeploying a site build that renders `what` / `why`, so that
 * build finds every story's current text in `what`:
 *
 * 1. Turns the two editorial-body flows off (kept, not deleted, so a re-apply is quick).
 * 2. Saves id/slug/body/what/why of every row to backups/editorial-body-revert-<collection>-<ts>.json.
 * 3. Copies `body` into `what` wherever the old build would show the wrong text:
 *    - body-only stories (no `what` / `why`): what = body;
 *    - stories whose `body` was edited after the backfill (body ≠ what + why):
 *      what = body, why = null, so the correction is not lost and nothing is shown twice.
 *    Stories whose body is exactly what + why are left alone.
 *    An old build still prints an empty "Pourquoi c'est important" heading when `why` is empty.
 * 4. Moves `what` / `why` back into the Content tab, required again in the editor.
 *    The columns stay NULL-able: re-adding NOT NULL would fail on rows without `why`.
 * 5. Re-reads every row and checks the old build would render its body text.
 *
 * `body` and its content are kept: dropping the column is a separate, deliberate
 * decision. Run applyEditorialBody.ts again to roll forward.
 *
 * DRY_RUN=1 prints what would change without writing.
 *
 * Usage:
 *   set -a && source .env.production && set +a && DRY_RUN=1 pnpm exec tsx schema/revertEditorialBody.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { readFieldsByCollection, readFlows, readItems, updateField, updateFlow, updateItem } from '@directus/sdk'

import { CREATE_FLOW_NAME, UPDATE_FLOW_NAME } from './applyEditorialBody'
import { resolveEditorialBody } from './editorialBody'
import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

interface Row {
  id: string
  slug: string
  body: string | null
  what: string | null
  why: string | null
}

const COLLECTIONS = ['memos', 'signals']
const DRY_RUN = process.env.DRY_RUN === '1'
const BACKUP_DIR = path.resolve(process.cwd(), 'backups')

// ============================================================================
// Helpers
// ============================================================================

async function write(label: string, request: () => Promise<unknown>) {
  if (DRY_RUN) {
    console.log(`  would ${label}`)
    return
  }
  await request()
  console.log(`  ${label}`)
}

function legacyText(row: Row): string {
  return resolveEditorialBody({ what: row.what, why: row.why })
}

// What a build that renders what + why would show for this row, after the copy
function patchFor(row: Row): Partial<Row> | null {
  const body = row.body?.trim()
  if (!body || body === legacyText(row)) return null
  return row.what?.trim() || row.why?.trim() ? { what: row.body, why: null } : { what: row.body }
}

async function readRows(client: AnyClient, collection: string): Promise<Row[]> {
  return client.request(readItems(collection, { fields: ['id', 'slug', 'body', 'what', 'why'], limit: -1 }))
}

async function disableFlows(client: AnyClient) {
  const flows: Array<{ id: string; name: string }> = await client.request(readFlows({
    filter: { name: { _in: [CREATE_FLOW_NAME, UPDATE_FLOW_NAME] } },
    fields: ['id', 'name'],
  }))
  for (const flow of flows) {
    await write(`deactivate flow "${flow.name}"`, () => client.request(updateFlow(flow.id, { status: 'inactive' })))
  }
}

async function copyBodyIntoWhat(client: AnyClient, collection: string): Promise<number> {
  const rows = await readRows(client, collection)
  const todo = rows.map(row => ({ row, patch: patchFor(row) })).filter(t => t.patch)
  const bodyOnly = todo.filter(t => !t.row.what?.trim() && !t.row.why?.trim()).length
  console.log(`  ${rows.length} rows: ${bodyOnly} body-only, ${todo.length - bodyOnly} with a body edited since the backfill`)
  if (!todo.length || DRY_RUN) {
    for (const t of todo) console.log(`  would copy body into what: ${t.row.slug}`)
    return 0
  }

  mkdirSync(BACKUP_DIR, { recursive: true })
  const file = path.join(BACKUP_DIR, `editorial-body-revert-${collection}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, JSON.stringify(rows, null, 2))
  console.log(`  backup: ${file}`)

  for (const { row, patch } of todo) {
    await client.request(updateItem(collection, row.id, patch!))
    console.log(`  copied body into what: ${row.slug}`)
  }

  let problems = 0
  for (const row of await readRows(client, collection)) {
    if (row.body?.trim() && legacyText(row) !== row.body.trim()) {
      console.log(`  ! ${row.slug}: what + why still differ from body`)
      problems++
    }
  }
  console.log(problems ? `  ! ${problems} problem(s)` : '  verified: what + why now render the body text for every row')
  return problems
}

async function restoreFields(client: AnyClient, collection: string) {
  const fields: Array<{ field: string; meta: { sort?: number } | null }> = await client.request(readFieldsByCollection(collection))
  const bodySort = fields.find(f => f.field === 'body')?.meta?.sort ?? 12

  for (const [field, offset] of [['what', 0], ['why', 1]] as const) {
    await write(`move ${collection}.${field} back to the Content tab, required in the editor`, () =>
      client.request(updateField(collection, field, {
        meta: { group: 'meta_content', sort: bodySort + offset, required: true, note: null, translations: null },
      })))
  }
}

// ============================================================================
// Exports
// ============================================================================

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : ''}.\n`)

  // First, so the copies below are not refused by the legacy-field guard
  await disableFlows(client)

  let problems = 0
  for (const collection of COLLECTIONS) {
    console.log(`\n=== ${collection} ===`)
    problems += await copyBodyIntoWhat(client, collection)
    await restoreFields(client, collection)
  }

  console.log(problems ? `\n${problems} problem(s): do not redeploy the old build yet.` : '\nDone. The previous site build can be redeployed.')
  process.exit(problems ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
