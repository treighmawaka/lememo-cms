/**
 * First content of the `focus_page` singleton (2026-12-24): the editor's
 * "À relire" selection, in order, and the two dossiers. Looks items up by
 * slug. Refuses to run when the record already has a selection, so it never
 * overwrites the editor's later choices.
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/seedFocusPage.ts
 */
import { readItems, readSingleton, updateSingleton } from '@directus/sdk'

import { getClient, login } from './lib'

const REREAD_SLUGS = [
  'singapour-de-cite-modeste-a-etat-moderne',
  'le-diamant-n-est-plus-eternel-ce-que-sa-chute-annonce-aux-economies-minieres',
  'franc-cfa',
]
const DOSSIER_PRIMARY = 'infrastructures'
const DOSSIER_SECONDARY = 'portraits'

async function main() {
  const client = getClient()
  await login(client)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const current: any = await client.request(readSingleton('focus_page', { fields: ['id', 'reread_items', 'dossier_primary', 'dossier_secondary'] }))
  if (current?.reread_items?.length || current?.dossier_primary || current?.dossier_secondary) {
    throw new Error(`focus_page already has content, not overwriting: ${JSON.stringify(current)}`)
  }

  const focus = await client.request(readItems('focus', { filter: { slug: { _in: REREAD_SLUGS } }, fields: ['id', 'slug'], limit: -1 }))
  const dossiers = await client.request(readItems('dossiers', { filter: { slug: { _in: [DOSSIER_PRIMARY, DOSSIER_SECONDARY] } }, fields: ['id', 'slug'], limit: -1 }))
  const focusId = (slug: string) => {
    const row = focus.find((f) => f.slug === slug)
    if (!row) throw new Error(`Focus not found: ${slug}`)
    return row.id
  }
  const dossierId = (slug: string) => {
    const row = dossiers.find((d) => d.slug === slug)
    if (!row) throw new Error(`Dossier not found: ${slug}`)
    return row.id
  }

  const data = {
    reread_items: REREAD_SLUGS.map((slug, index) => ({ focus_id: focusId(slug), sort: index + 1 })),
    dossier_primary: dossierId(DOSSIER_PRIMARY),
    dossier_secondary: dossierId(DOSSIER_SECONDARY),
  }
  await client.request(updateSingleton('focus_page', data))

  const after = await client.request(
    readSingleton('focus_page', { fields: ['reread_items.sort', 'reread_items.focus_id.slug', 'dossier_primary.slug', 'dossier_secondary.slug'] }),
  )
  console.log(JSON.stringify(after, null, 2))
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
