/**
 * Renames the visuels collection to carousels -- not part of the Directus
 * runtime. Directus can't rename a collection, so this clones it:
 *
 *   1. carousels: collection meta + every field (tabs/groups, interfaces,
 *      notes, defaults) cloned from the live visuels definition.
 *   2. carousels relations (related_link -> focus, image_file -> files).
 *   3. focus.carousel: M2O -> carousels, cloned from focus.visuel.
 *   4. Permissions and saved presets copied policy-for-policy.
 *   5. Data copied in SQL, not through the API, so ids, date_created,
 *      date_updated and user_* stay exactly as they were. Going through the
 *      API would bump focus.date_updated, which the site shows as
 *      "Mis à jour le".
 *   6. visuels and focus.visuel hidden from the app (not dropped) so editors
 *      only see carousels. Drop them with dropVisuels.ts once the site reads
 *      carousels in production.
 *
 * Idempotent: skips anything that already exists. Rows are only inserted when
 * missing and focus.carousel only filled when empty, so a re-run never
 * overwrites edits already made in carousels.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/migrateVisuelsToCarousels.ts [--dry-run]
 */
import { createRequire } from 'node:module'

import {
  clearCache,
  createCollection,
  createField,
  createPermission,
  createPreset,
  createRelation,
  readCollection,
  readFieldsByCollection,
  readPermissions,
  readPresets,
  readRelations,
  updateCollection,
  updateField,
} from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const FROM = 'visuels'
const TO = 'carousels'
const DRY_RUN = process.argv.includes('--dry-run')

// pg isn't a direct dependency; resolve it through directus, which ships it.
const requireFromDirectus = createRequire(createRequire(import.meta.url).resolve('directus/package.json'))
const { Client: PgClient } = requireFromDirectus('pg') as typeof import('pg')

function log(message: string) {
  console.log(`${DRY_RUN ? '[dry-run] ' : ''}${message}`)
}

async function run(label: string, fn: () => Promise<unknown>) {
  log(label)
  if (!DRY_RUN) await fn()
}

function cloneFieldMeta(meta: Json, collection: string) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, collection: _from, ...rest } = meta ?? {}
  return { ...rest, collection }
}

function cloneFieldSchema(schema: Json) {
  if (!schema) return undefined
  const { default_value, max_length, numeric_precision, numeric_scale, is_nullable, is_unique, is_indexed } = schema
  return { default_value, max_length, numeric_precision, numeric_scale, is_nullable, is_unique, is_indexed }
}

// Groups (tabs) must exist before the fields placed inside them.
function sortByGroupDepth(fields: Json[]): Json[] {
  const byName = new Map(fields.map((f) => [f.field, f]))
  const depth = (f: Json): number => {
    const parent = f.meta?.group && byName.get(f.meta.group)
    return parent ? 1 + depth(parent) : 0
  }
  return [...fields].sort((a, b) => depth(a) - depth(b))
}

async function cloneCollection(client: AnyClient, fromFields: Json[]) {
  const from = await client.request(readCollection(FROM))
  let exists = true
  try {
    await client.request(readCollection(TO))
  } catch {
    exists = false
  }
  if (exists) {
    log(`= collection ${TO} exists`)
    return
  }
  const pk = fromFields.find((f) => f.schema?.is_primary_key)
  await run(`+ collection ${TO}`, () =>
    client.request(
      createCollection({
        collection: TO,
        meta: {
          ...from.meta,
          collection: TO,
          icon: 'view_carousel',
          note: 'Image carousels, optionally tied to a Focus piece.',
        },
        schema: {},
        fields: [{ field: pk.field, type: pk.type, meta: cloneFieldMeta(pk.meta, TO), schema: { is_primary_key: true } }],
      }),
    ),
  )
}

async function cloneFields(client: AnyClient, fromFields: Json[]) {
  const existing = DRY_RUN ? new Set<string>() : new Set((await client.request(readFieldsByCollection(TO))).map((f: Json) => f.field))
  for (const f of sortByGroupDepth(fromFields)) {
    if (f.schema?.is_primary_key || existing.has(f.field)) continue
    await run(`+ field ${TO}.${f.field}`, () =>
      client.request(
        createField(TO, {
          field: f.field,
          type: f.type,
          meta: cloneFieldMeta(f.meta, TO),
          schema: f.type === 'alias' ? undefined : cloneFieldSchema(f.schema),
        }),
      ),
    )
  }
}

async function cloneRelations(client: AnyClient) {
  const relations: Json[] = await client.request(readRelations())
  const has = (collection: string, field: string) => relations.some((r) => r.collection === collection && r.field === field)

  for (const r of relations.filter((rel) => rel.collection === FROM)) {
    if (has(TO, r.field)) continue
    await run(`+ relation ${TO}.${r.field} -> ${r.related_collection}`, () =>
      client.request(
        createRelation({
          collection: TO,
          field: r.field,
          related_collection: r.related_collection,
          schema: { on_update: r.schema?.on_update ?? 'NO ACTION', on_delete: r.schema?.on_delete ?? 'NO ACTION' },
          meta: { one_deselect_action: r.meta?.one_deselect_action ?? 'nullify' },
        }),
      ),
    )
  }

  const focusFields: Json[] = await client.request(readFieldsByCollection('focus'))
  const visuel = focusFields.find((f) => f.field === 'visuel')
  if (!focusFields.some((f) => f.field === 'carousel')) {
    await run('+ field focus.carousel', () =>
      client.request(
        createField('focus', {
          field: 'carousel',
          type: visuel.type,
          meta: {
            ...cloneFieldMeta(visuel.meta, 'focus'),
            field: 'carousel',
            translations: [{ language: 'en-US', translation: 'Related carousel' }],
          },
          schema: cloneFieldSchema(visuel.schema),
        }),
      ),
    )
  }
  if (!has('focus', 'carousel')) {
    const old = relations.find((r) => r.collection === 'focus' && r.field === 'visuel')
    await run(`+ relation focus.carousel -> ${TO}`, () =>
      client.request(
        createRelation({
          collection: 'focus',
          field: 'carousel',
          related_collection: TO,
          schema: { on_update: old?.schema?.on_update ?? 'NO ACTION', on_delete: old?.schema?.on_delete ?? 'NO ACTION' },
          meta: { one_deselect_action: old?.meta?.one_deselect_action ?? 'nullify' },
        }),
      ),
    )
  }
}

async function clonePermissions(client: AnyClient) {
  const from: Json[] = await client.request(readPermissions({ limit: -1, filter: { collection: { _eq: FROM } } }))
  const to: Json[] = await client.request(readPermissions({ limit: -1, filter: { collection: { _eq: TO } } }))
  for (const p of from) {
    if (to.some((t) => t.policy === p.policy && t.action === p.action)) continue
    await run(`+ permission ${p.action} on ${TO} for policy ${p.policy}`, () =>
      client.request(
        createPermission({
          collection: TO,
          action: p.action,
          policy: p.policy,
          permissions: p.permissions,
          validation: p.validation,
          presets: p.presets,
          fields: p.fields,
        }),
      ),
    )
  }

  const presets: Json[] = await client.request(readPresets({ limit: -1, filter: { collection: { _in: [FROM, TO] } } }))
  if (presets.some((p) => p.collection === TO)) return
  for (const p of presets.filter((preset) => preset.collection === FROM)) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, collection, ...rest } = p
    await run(`+ preset ${p.bookmark ?? '(default view)'} on ${TO}`, () => client.request(createPreset({ ...rest, collection: TO })))
  }
}

async function copyData() {
  const pg = new PgClient({
    connectionString: process.env.DB_CONNECTION_STRING,
    ssl: process.env.DB_SSL__REJECT_UNAUTHORIZED === 'false' ? { rejectUnauthorized: false } : undefined,
  })
  await pg.connect()
  try {
    const { rows: [{ count: total }] } = await pg.query(`SELECT count(*)::int AS count FROM "${FROM}"`)
    const { rows: [{ count: linked }] } = await pg.query('SELECT count(*)::int AS count FROM focus WHERE visuel IS NOT NULL')
    log(`${FROM}: ${total} rows, focus.visuel set on ${linked} rows`)
    if (DRY_RUN) return

    // Shared columns only, so the copy works whatever the column order is.
    const { rows: cols } = await pg.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
       INTERSECT
       SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $2`,
      [FROM, TO],
    )
    const list = cols.map((c) => `"${c.column_name}"`).join(', ')

    await pg.query('BEGIN')
    const inserted = await pg.query(`INSERT INTO "${TO}" (${list}) SELECT ${list} FROM "${FROM}" ON CONFLICT (id) DO NOTHING`)
    const linkedNow = await pg.query('UPDATE focus SET carousel = visuel WHERE carousel IS NULL AND visuel IS NOT NULL')
    await pg.query('COMMIT')
    log(`copied ${inserted.rowCount} ${TO} rows, linked ${linkedNow.rowCount} focus rows`)

    const { rows: [check] } = await pg.query(
      `SELECT (SELECT count(*)::int FROM "${TO}") AS carousels,
              (SELECT count(*)::int FROM focus WHERE visuel IS DISTINCT FROM carousel) AS focus_mismatch`,
    )
    log(`check: ${check.carousels} ${TO} rows, ${check.focus_mismatch} focus rows where carousel != visuel`)
  } catch (error) {
    await pg.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    await pg.end()
  }
}

async function hideOld(client: AnyClient) {
  await run(`~ hide ${FROM} and focus.visuel in the app`, async () => {
    await client.request(
      updateCollection(FROM, {
        meta: { hidden: true, note: `Deprecated: replaced by ${TO}. Kept until the site reads ${TO} in production.` },
      }),
    )
    await client.request(updateField('focus', 'visuel', { meta: { hidden: true } }))
  })
}

async function main() {
  const client = getClient()
  await login(client)
  log('Logged in.\n')

  const fromFields: Json[] = await client.request(readFieldsByCollection(FROM))
  await cloneCollection(client, fromFields)
  await cloneFields(client, fromFields)
  await cloneRelations(client)
  await clonePermissions(client)
  await copyData()
  await hideOld(client)
  // The data copy bypassed the API, so drop any cached reads.
  await run('~ clear cache', () => client.request(clearCache()))
  log('\nDone.')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
