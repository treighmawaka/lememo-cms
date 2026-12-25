/**
 * Adds one field to the `focus_page` singleton ("Page Focus"): the editor's
 * choice of dossiers for the home page -- not part of the Directus runtime.
 *
 *   home_dossiers   M2M to dossiers, ordered (junction focus_page_dossiers):
 *                   "Dossiers à la une" on the home page, the first three
 *                   in this order. Empty: Infrastructures, RDC : Conflits
 *                   armés, Finances publiques.
 *
 * The site reads it in its own request and falls back to the defaults when
 * the field is missing, empty or unreadable (lememo server/utils/homePage.ts),
 * so this can run before or after the site deploy.
 *
 * Public read: the free plan refuses field lists on permissions, so the
 * grant on the junction is `*` (it holds only the fields the page reads).
 * `focus_page` already has its public read (applyFocusPage.ts).
 *
 * Idempotent: skips the collection, fields, relations and permission that
 * already exist. Run against cms.lememo.news so that instance's schema
 * cache stays current (the local instance shares the database; restart it
 * afterwards, or its stale schema refuses the new field).
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/applyHomeDossiers.ts
 */
import {
  createCollection,
  createField,
  createPermission,
  createRelation,
  readCollection,
  readFieldsByCollection,
  readPermissions,
  readPolicies,
  readRelations,
} from '@directus/sdk'

import { getClient, junctionFkField, login, m2mField, primaryKeyField, sortField, type FieldDef } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

const JUNCTION = 'focus_page_dossiers'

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
    await client.request(createField(collection, field))
    console.log(`  created field: ${collection}.${field.field}`)
  }
}

async function ensureRelation(
  client: AnyClient,
  rel: { collection: string; field: string; related_collection: string; meta?: Record<string, unknown>; schema?: Record<string, unknown> },
) {
  // readRelationByCollection() doesn't throw for a missing relation: list them instead.
  const all = await client.request(readRelations())
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (all.some((r: any) => r.collection === rel.collection && r.field === rel.field)) {
    console.log(`relation exists: ${rel.collection}.${rel.field}`)
    return
  }
  await client.request(createRelation(rel))
  console.log(`created relation: ${rel.collection}.${rel.field} -> ${rel.related_collection}`)
}

async function ensureReadPermission(client: AnyClient, policyId: string, collection: string) {
  const existing = await client.request(
    readPermissions({ filter: { policy: { _eq: policyId }, collection: { _eq: collection }, action: { _eq: 'read' } }, limit: 1 }),
  )
  if (existing.length > 0) {
    console.log(`  permission exists: ${collection}.read`)
    return
  }
  await client.request(createPermission({ policy: policyId, collection, action: 'read', permissions: {}, fields: ['*'] }))
  console.log(`  created permission: ${collection}.read`)
}

async function main() {
  const client = getClient()
  await login(client)
  console.log('Logged in.\n')

  // The singleton must already exist (applyFocusPage.ts).
  await client.request(readCollection('focus_page'))

  console.log(`=== ${JUNCTION} ===`)
  await ensureCollection(client, JUNCTION, { icon: 'import_export', note: 'Junction: focus_page <-> dossiers (home page "Dossiers à la une")', hidden: true })
  await ensureFields(client, JUNCTION, [
    junctionFkField('focus_page_id', 'The Focus page settings'),
    junctionFkField('dossiers_id', 'The dossier'),
    sortField(),
  ])

  console.log('\n=== focus_page.home_dossiers ===')
  const field = m2mField('home_dossiers', 'Accueil, « Dossiers à la une » : trois dossiers, dans cet ordre. Vide : Infrastructures, RDC : Conflits armés, Finances publiques.')
  field.meta = {
    ...field.meta,
    options: { template: '{{dossiers_id.title}}', enableCreate: false, enableSelect: true },
    display: 'related-values',
    display_options: { template: '{{dossiers_id.title}}' },
    translations: [{ language: 'fr-FR', translation: 'Accueil : dossiers à la une' }],
  }
  await ensureFields(client, 'focus_page', [field])

  console.log('\n=== relations ===')
  await ensureRelation(client, {
    collection: JUNCTION,
    field: 'focus_page_id',
    related_collection: 'focus_page',
    meta: { one_field: 'home_dossiers', junction_field: 'dossiers_id', sort_field: 'sort' },
    schema: { on_delete: 'CASCADE' },
  })
  await ensureRelation(client, {
    collection: JUNCTION,
    field: 'dossiers_id',
    related_collection: 'dossiers',
    meta: { one_field: null, junction_field: 'focus_page_id' },
    schema: { on_delete: 'CASCADE' },
  })

  console.log('\n=== public read ===')
  const policies = await client.request(readPolicies({ filter: { name: { _eq: '$t:public_label' } }, limit: 1 }))
  const publicPolicy = policies[0]
  if (!publicPolicy) throw new Error('Could not find the built-in Public policy')
  await ensureReadPermission(client, publicPolicy.id, JUNCTION)

  console.log('\nDone.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
