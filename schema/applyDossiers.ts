/**
 * Creates the `dossiers` collection plus many-to-many relations to focus,
 * memos, and signals -- not part of the Directus runtime. A dossier is an
 * editorial grouping (e.g. "Elections 2028") that focus pieces and memo/signal
 * items can optionally belong to -- optional and many-to-many, an item can
 * sit in zero, one, or several dossiers -- rendered as a homepage section and
 * its own landing page.
 *
 * Idempotent: skips collections/fields/relations that already exist.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/applyDossiers.ts
 */
import { createCollection, createField, createRelation, readCollection, readFieldsByCollection } from '@directus/sdk'

import { dossiersCollection } from './collections/dossiers'
import { getClient, junctionFkField, login, m2mField, primaryKeyField, sortField, type FieldDef } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

interface JunctionDef {
  collection: string // junction collection name
  sourceCollection: string // focus | memos | signals
  sourceField: string // FK field in junction -> sourceCollection
  dossierField: string // FK field in junction -> dossiers
  aliasField: string // M2M list field created on sourceCollection
  reverseAliasField: string // M2M list field created on dossiers
}

const JUNCTIONS: JunctionDef[] = [
  { collection: 'focus_dossiers', sourceCollection: 'focus', sourceField: 'focus_id', dossierField: 'dossier_id', aliasField: 'dossiers', reverseAliasField: 'focus_items' },
  { collection: 'memos_dossiers', sourceCollection: 'memos', sourceField: 'memo_id', dossierField: 'dossier_id', aliasField: 'dossiers', reverseAliasField: 'memo_items' },
  { collection: 'signals_dossiers', sourceCollection: 'signals', sourceField: 'signal_id', dossierField: 'dossier_id', aliasField: 'dossiers', reverseAliasField: 'signal_items' },
]

async function existingFieldNames(client: AnyClient, collection: string): Promise<Set<string>> {
  try {
    const fields = await client.request(readFieldsByCollection(collection))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Set(fields.map((f: any) => f.field))
  } catch {
    return new Set()
  }
}

async function ensureCollection(client: AnyClient, collection: string, meta: Record<string, unknown>) {
  try {
    await client.request(readCollection(collection))
    console.log(`collection already exists: ${collection}`)
    return
  } catch {
    // doesn't exist yet, fall through to create
  }
  await client.request(createCollection({ collection, meta, schema: {}, fields: [primaryKeyField()] }))
  console.log(`created collection: ${collection}`)
}

async function ensureFields(client: AnyClient, collection: string, fields: FieldDef[]) {
  const existing = await existingFieldNames(client, collection)
  for (const field of fields) {
    if (existing.has(field.field)) {
      console.log(`  field exists, skipping: ${collection}.${field.field}`)
      continue
    }
    try {
      await client.request(createField(collection, field))
      console.log(`  created field: ${collection}.${field.field}`)
    } catch (err) {
      console.error(`  FAILED field ${collection}.${field.field}:`, err instanceof Error ? err.message : err)
    }
  }
}

async function ensureRelation(client: AnyClient, rel: { collection: string; field: string; related_collection: string; meta?: Record<string, unknown> }) {
  try {
    await client.request(createRelation(rel))
    console.log(`created relation: ${rel.collection}.${rel.field} -> ${rel.related_collection}`)
  } catch (err) {
    console.error(`FAILED relation ${rel.collection}.${rel.field} -> ${rel.related_collection}:`, err instanceof Error ? err.message : err)
  }
}

async function main() {
  const client = getClient()
  await login(client)
  console.log('Logged in.\n')

  console.log('=== dossiers ===')
  await ensureCollection(client, dossiersCollection.collection, { icon: dossiersCollection.icon, note: dossiersCollection.note })
  await ensureFields(client, dossiersCollection.collection, dossiersCollection.fields)
  await ensureRelation(client, { collection: 'dossiers', field: 'cover_image', related_collection: 'directus_files' })

  for (const j of JUNCTIONS) {
    console.log(`\n=== ${j.collection} ===`)
    await ensureCollection(client, j.collection, { icon: 'import_export', note: `Junction: ${j.sourceCollection} <-> dossiers`, hidden: true })
    await ensureFields(client, j.collection, [
      junctionFkField(j.sourceField, `The ${j.sourceCollection} item`),
      junctionFkField(j.dossierField, 'The dossier'),
      sortField(),
    ])
  }

  console.log('\n=== alias fields ===')
  for (const j of JUNCTIONS) {
    await ensureFields(client, j.sourceCollection, [m2mField(j.aliasField, 'Dossiers this item optionally belongs to')])
  }
  await ensureFields(
    client,
    'dossiers',
    JUNCTIONS.map((j) => m2mField(j.reverseAliasField, `${j.sourceCollection} items in this dossier`)),
  )

  console.log('\n=== relations ===')
  for (const j of JUNCTIONS) {
    await ensureRelation(client, {
      collection: j.collection,
      field: j.sourceField,
      related_collection: j.sourceCollection,
      meta: { one_field: j.aliasField, junction_field: j.dossierField, sort_field: 'sort' },
    })
    await ensureRelation(client, {
      collection: j.collection,
      field: j.dossierField,
      related_collection: 'dossiers',
      meta: { one_field: j.reverseAliasField, junction_field: j.sourceField },
    })
  }

  console.log('\nDone.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
