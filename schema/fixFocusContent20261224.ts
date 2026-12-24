/**
 * Content corrections on seven Focus fields, approved by the editor on
 * 2026-12-24. Each correction applies only when the field still holds the
 * exact value it held when the correction was approved; otherwise it is
 * skipped and reported. Backup: backups/pre-focus-page-items-*.json.
 *
 * Usage:
 *   set -a && source .env && set +a && PUBLIC_URL=https://cms.lememo.news pnpm exec tsx schema/fixFocusContent20261224.ts
 */
import { readItems, updateItem } from '@directus/sdk'

import { getClient, login } from './lib'

interface Correction {
  slug: string
  field: 'category' | 'subcategory' | 'description' | 'region'
  before: string | null
  after: string
}

const CORRECTIONS: Correction[] = [
  { slug: 'singapour-de-cite-modeste-a-etat-moderne', field: 'category', before: 'Econmie', after: 'Économie' },
  {
    slug: 'l-onu-appelle-a-changer-la-carte-du-monde-ce-qu-il-faut-comprendre',
    field: 'description',
    before: 'Pourquoi la projection Mercator donne-t-elle une image trop petite de l’Afrique et comment autre carte peut-elle rétablir les proportions ?',
    after: 'Pourquoi la projection Mercator donne-t-elle une image trop petite de l’Afrique et comment une autre carte peut-elle rétablir les proportions ?',
  },
  {
    slug: 'senegal-les-dettes-cachees-de-macky-sall-verite-ou-illusion',
    field: 'description',
    before: 'En 2025, la Cour des comptes du Sénégal a conclu que le niveau d’endettement du pays avaient été significativement sous-déclarés. Comment un État peut-il sous-déclarer une partie de sa dette pendant plusieurs années sans que les mécanismes de contrôle ne le détectent ?',
    after: 'En 2025, la Cour des comptes du Sénégal a conclu que le niveau d’endettement du pays avait été significativement sous-déclaré. Comment un État peut-il sous-déclarer une partie de sa dette pendant plusieurs années sans que les mécanismes de contrôle ne le détectent ?',
  },
  { slug: 'rdc-reorganiser-la-snel-pour-ameliorer-la-desserte-electrique', field: 'region', before: null, after: 'RDC' },
  { slug: 'rdc-creer-une-petite-entreprise-ne-devrait-pas-prendre-plus-d-une-heure', field: 'region', before: null, after: 'RDC' },
  { slug: 'rdc-creer-une-petite-entreprise-ne-devrait-pas-prendre-plus-d-une-heure', field: 'subcategory', before: '    Entrepreneuriat', after: 'Entrepreneuriat' },
  {
    slug: 'fmi-et-banque-mondiale',
    field: 'description',
    before: 'Peu d\'institutions sont aussi présentes dans les débats économiques africains que le FMI et la Banque mondiale. Peu sont aussi mal comprises. A quoi servent-elles réellement ?',
    after: 'Peu d\'institutions sont aussi présentes dans les débats économiques africains que le FMI et la Banque mondiale. Peu sont aussi mal comprises. À quoi servent-elles réellement ?',
  },
]

async function main() {
  const client = getClient()
  await login(client)

  const slugs = [...new Set(CORRECTIONS.map((c) => c.slug))]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = await client.request(
    readItems('focus', { filter: { slug: { _in: slugs } }, fields: ['id', 'slug', 'category', 'subcategory', 'description', 'region'], limit: -1 }),
  )

  for (const c of CORRECTIONS) {
    const row = rows.find((r) => r.slug === c.slug)
    if (!row) {
      console.log(`SKIPPED (not found) ${c.slug}`)
      continue
    }
    if (row[c.field] !== c.before) {
      console.log(`SKIPPED (value differs) ${c.slug}.${c.field}\n  expected: ${JSON.stringify(c.before)}\n  found:    ${JSON.stringify(row[c.field])}`)
      continue
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updated: any = await client.request(updateItem('focus', row.id, { [c.field]: c.after }, { fields: [c.field] }))
    console.log(`APPLIED ${c.slug}.${c.field}\n  before: ${JSON.stringify(c.before)}\n  after:  ${JSON.stringify(updated[c.field])}`)
  }
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
