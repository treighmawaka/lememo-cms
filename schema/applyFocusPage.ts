/**
 * Creates the `focus_page` singleton ("Page Focus"): the editor's settings
 * for /focus -- not part of the Directus runtime.
 *
 *   reread_items       M2M to focus, ordered (junction focus_page_focus):
 *                      the "À relire" section
 *   dossier_primary    M2O to dossiers: the light dossier section
 *   dossier_secondary  M2O to dossiers: the dossier on the black band
 *
 * Public read: the free plan refuses field lists on permissions ("custom
 * permission rules", like row filters, see publicAccess.ts), so the grant
 * is `*`. Both collections hold only the fields the page reads; a field
 * added here later becomes public too. The site filters out unpublished
 * and scheduled Focus itself.
 *
 * Idempotent: skips collections, fields, relations and permissions that
 * already exist. Run against cms.lememo.news so that instance's schema
 * cache stays current (the local instance shares the database).
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/applyFocusPage.ts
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

import { getClient, junctionFkField, login, m2mField, m2oField, primaryKeyField, sortField, type FieldDef } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

// Every field of these collections is read by the page.
const PUBLIC_COLLECTIONS = ['focus_page', 'focus_page_focus']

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

  console.log('=== focus_page ===')
  await ensureCollection(client, 'focus_page', {
    icon: 'tune',
    note: 'Settings of the /focus page: "À relire" selection and the two dossiers shown.',
    singleton: true,
    translations: [
      { language: 'fr-FR', translation: 'Page Focus' },
      { language: 'en-US', translation: 'Focus page' },
    ],
  })

  console.log('\n=== focus_page_focus ===')
  await ensureCollection(client, 'focus_page_focus', { icon: 'import_export', note: 'Junction: focus_page <-> focus ("À relire")', hidden: true })
  await ensureFields(client, 'focus_page_focus', [
    junctionFkField('focus_page_id', 'The Focus page settings'),
    junctionFkField('focus_id', 'The Focus article'),
    sortField(),
  ])

  console.log('\n=== focus_page fields ===')
  const reread = m2mField('reread_items', '"À relire": up to three Focus, in this order. Unpublished, scheduled, or already shown higher on the page are skipped.')
  reread.meta = {
    ...reread.meta,
    options: { template: '{{focus_id.title}}', enableCreate: false, enableSelect: true },
    display: 'related-values',
    display_options: { template: '{{focus_id.title}}' },
    translations: [{ language: 'fr-FR', translation: 'À relire' }],
  }
  const primary = m2oField('dossier_primary', 'Dossier shown first, on a light background. Empty: Infrastructures.')
  primary.meta = { ...primary.meta, options: { template: '{{title}}' }, width: 'half', translations: [{ language: 'fr-FR', translation: 'Dossier 1 (fond clair)' }] }
  const secondary = m2oField('dossier_secondary', 'Dossier shown on the black band. Empty: Portraits.')
  secondary.meta = { ...secondary.meta, options: { template: '{{title}}' }, width: 'half', translations: [{ language: 'fr-FR', translation: 'Dossier 2 (bande noire)' }] }
  await ensureFields(client, 'focus_page', [reread, primary, secondary])

  console.log('\n=== relations ===')
  await ensureRelation(client, {
    collection: 'focus_page_focus',
    field: 'focus_page_id',
    related_collection: 'focus_page',
    meta: { one_field: 'reread_items', junction_field: 'focus_id', sort_field: 'sort' },
    schema: { on_delete: 'CASCADE' },
  })
  await ensureRelation(client, {
    collection: 'focus_page_focus',
    field: 'focus_id',
    related_collection: 'focus',
    meta: { one_field: null, junction_field: 'focus_page_id' },
    schema: { on_delete: 'CASCADE' },
  })
  await ensureRelation(client, { collection: 'focus_page', field: 'dossier_primary', related_collection: 'dossiers', schema: { on_delete: 'SET NULL' } })
  await ensureRelation(client, { collection: 'focus_page', field: 'dossier_secondary', related_collection: 'dossiers', schema: { on_delete: 'SET NULL' } })

  console.log('\n=== public read ===')
  const policies = await client.request(readPolicies({ filter: { name: { _eq: '$t:public_label' } }, limit: 1 }))
  const publicPolicy = policies[0]
  if (!publicPolicy) throw new Error('Could not find the built-in Public policy')
  for (const collection of PUBLIC_COLLECTIONS) {
    await ensureReadPermission(client, publicPolicy.id, collection)
  }

  console.log('\nDone.')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
