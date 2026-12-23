/**
 * Adds the sources of a chronology -- not part of the Directus runtime.
 *
 * - chronologie.sources: the page's sources, in display order (shown in a
 *   "Sources" section before "Pour aller plus loin").
 * - chronology_events.source: at most one source for an event (shown as a
 *   "Source" link after the place).
 *
 * Each entry: title (required), publisher, url (https), date (2019,
 * 2019-05 or 2019-05-12). The site shows only the year, and ignores a url
 * that does not start with https:// or a date in another format.
 *
 * Creates the fields empty: no source is written here.
 *
 * Idempotent. DRY_RUN=1 prints what would change without writing.
 *
 * Usage (production, see the two-instances note):
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/applyChronologySources.ts
 */
import { createField, readFieldsByCollection, updateField } from '@directus/sdk'

import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

const DRY_RUN = process.env.DRY_RUN === '1'

const URL_PATTERN = '^https://\\S+$'
const DATE_PATTERN = '^\\d{4}(-\\d{2}(-\\d{2})?)?$'

const sourceKeys = [
  {
    field: 'title',
    name: 'Titre',
    type: 'string',
    meta: { field: 'title', type: 'string', interface: 'input', width: 'full', required: true, note: 'Titre de l’ouvrage, de l’article ou du document' },
  },
  {
    field: 'publisher',
    name: 'Éditeur',
    type: 'string',
    meta: { field: 'publisher', type: 'string', interface: 'input', width: 'half', note: 'Éditeur, média ou institution' },
  },
  {
    field: 'date',
    name: 'Date',
    type: 'string',
    meta: {
      field: 'date',
      type: 'string',
      interface: 'input',
      width: 'half',
      options: { placeholder: '2019 ou 2019-05-12', trim: true },
      note: 'Année (2019), ou date complète (2019-05-12)',
      validation: { _and: [{ date: { _regex: DATE_PATTERN } }] },
      validation_message: 'Année (2019), mois (2019-05) ou date complète (2019-05-12).',
    },
  },
  {
    field: 'url',
    name: 'Adresse',
    type: 'string',
    meta: {
      field: 'url',
      type: 'string',
      interface: 'input',
      width: 'full',
      options: { placeholder: 'https://…', trim: true },
      note: 'Adresse, si la source est en ligne',
      validation: { _and: [{ url: { _regex: URL_PATTERN } }] },
      validation_message: 'L’adresse doit commencer par https://',
    },
  },
]

const fields = [
  {
    collection: 'chronologie',
    def: {
      field: 'sources',
      type: 'json',
      meta: {
        interface: 'list',
        special: ['cast-json'],
        options: { fields: sourceKeys, template: '{{title}} ({{publisher}})', addLabel: 'Ajouter une source', sort: true },
        note: 'Sources de la chronologie, dans l’ordre d’affichage. Ne pas y mettre les crédits photo.',
      },
      schema: { is_nullable: true },
    },
  },
  {
    collection: 'chronology_events',
    def: {
      field: 'source',
      type: 'json',
      meta: {
        interface: 'list',
        special: ['cast-json'],
        options: { fields: sourceKeys, template: '{{title}} ({{publisher}})', addLabel: 'Ajouter une source', limit: 1 },
        note: 'Source de ce fait, une seule. Affichée après le lieu. Ne pas y mettre le crédit photo.',
      },
      schema: { is_nullable: true },
    },
  },
]

async function ensureField(client: AnyClient, collection: string, def: { field: string, meta: object }) {
  const existing: Array<{ field: string }> = await client.request(readFieldsByCollection(collection))
  if (!Array.isArray(existing)) throw new Error('Unexpected /fields response: is PUBLIC_URL a Directus server?')
  const exists = existing.some(f => f.field === def.field)
  const name = `${collection}.${def.field}`
  if (DRY_RUN) {
    console.log(exists ? `  would update meta: ${name}` : `  would create: ${name}`)
    return
  }
  if (exists) {
    await client.request(updateField(collection, def.field, { meta: def.meta }))
    console.log(`  field updated: ${name}`)
  }
  else {
    await client.request(createField(collection, def))
    console.log(`  created: ${name}`)
  }
}

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : ''}.\n`)

  for (const { collection, def } of fields) await ensureField(client, collection, def)

  console.log('\nDone. Clear the system cache on the other instance (see the two-instances note).')
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
