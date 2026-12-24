/**
 * Backup before the Focus page settings and content corrections
 * (2026-12-24): the full rows of the Focus that get a correction, and the
 * Public policy's permissions. Read only.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx schema/_exportFocusPage.ts
 */
import { writeFileSync } from 'node:fs'
import { readItems, readPermissions, readPolicies } from '@directus/sdk'

import { getClient, login } from './lib'

export const CORRECTED_FOCUS_IDS = [
  '69bb4a39-fe43-4398-a33e-9b5855d971c4', // singapour-de-cite-modeste-a-etat-moderne
  '9bdfdb4a-3036-4dc5-990c-d3fbd79f4752', // l-onu-appelle-a-changer-la-carte-du-monde-ce-qu-il-faut-comprendre
  '0f246719-03e3-4838-9da2-d7b7cf286622', // senegal-les-dettes-cachees-de-macky-sall-verite-ou-illusion
  'e96ad6ca-fdcd-4779-b30c-0a6a3fe65d11', // rdc-reorganiser-la-snel-pour-ameliorer-la-desserte-electrique
  '6674e557-f0d7-4a43-866f-cbbf073e2db5', // rdc-creer-une-petite-entreprise-ne-devrait-pas-prendre-plus-d-une-heure
  '5d603819-081b-44bb-bc68-af40613b8fcb', // fmi-et-banque-mondiale
]

async function main() {
  const client = getClient()
  await login(client)

  const focus = await client.request(readItems('focus', { filter: { id: { _in: CORRECTED_FOCUS_IDS } }, fields: ['*'], limit: -1 }))
  const policies = await client.request(readPolicies({ filter: { name: { _eq: '$t:public_label' } }, limit: 1 }))
  const publicPolicy = policies[0]
  if (!publicPolicy) throw new Error('Could not find the built-in Public policy')
  const permissions = await client.request(readPermissions({ filter: { policy: { _eq: publicPolicy.id } }, limit: -1 }))

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = `backups/pre-focus-page-items-${stamp}.json`
  writeFileSync(path, JSON.stringify({ exportedAt: new Date().toISOString(), focus, publicPolicy: publicPolicy.id, permissions }, null, 2))
  console.log(`focus rows: ${focus.length}, public permissions: ${permissions.length}`)
  console.log(`saved: ${path}`)
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
