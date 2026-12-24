/**
 * Unified editorial body for memos and signals -- not part of the Directus runtime.
 *
 * Memos and signals move from two labelled sections ("Ce qui s'est passé" /
 * "Pourquoi c'est important", the `what` / `why` fields) to one continuous
 * Markdown `body`. This script only adds and relaxes; it never drops or
 * clears a column:
 *
 * 1. Creates `body` (text, Markdown editor, 800-character soft counter) in the
 *    Content tab, where `what` sat.
 * 2. Makes `what` and `why` optional (Directus `required` off, column NULL-able),
 *    marks them deprecated and moves them into a collapsed "Ancien format" group.
 * 3. Installs two blocking flows that check the visible length of `body`
 *    (Markdown syntax excluded) against the 800-character ceiling:
 *    - on create: an empty story, or a body over 800, is refused;
 *    - on update: only when `body`, `what` or `why` is in the payload, so metadata
 *      edits are never blocked; a legacy story over 800 may stay up to the length
 *      of its original what + why, never longer. Nothing is ever truncated.
 *    - once a story has a `body`, a change to `what` / `why` is refused: the site and
 *      the newsletter no longer read them, so the edit would silently do nothing.
 *      This is what moves any integration still writing the legacy fields to `body`.
 *
 * Run it BEFORE deploying the site build that reads `body`: Directus refuses
 * queries for a field that does not exist yet. Then run backfillEditorialBody.ts.
 * Rollback: revertEditorialBody.ts.
 *
 * Idempotent. DRY_RUN=1 prints what would change without writing.
 *
 * Usage:
 *   set -a && source .env.production && set +a && DRY_RUN=1 pnpm exec tsx schema/applyEditorialBody.ts
 *   (then on cms.lememo.news: POST /utils/cache/clear?system=true if run against another instance)
 */
import {
  createField,
  createFlow,
  createOperation,
  deleteOperations,
  readFieldsByCollection,
  readFlows,
  readOperations,
  updateField,
  updateFlow,
  updateOperation,
} from '@directus/sdk'

import { EDITORIAL_BODY_MAX_CHARS, EDITORIAL_PLAIN_TEXT_JS } from './editorialBody'
import { getClient, login } from './lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK client has no schema type here
type AnyClient = any

const COLLECTIONS = ['memos', 'signals']
const CONTENT_GROUP = 'meta_content'
const LEGACY_GROUP = 'legacy_content'
const DRY_RUN = process.env.DRY_RUN === '1'

export const CREATE_FLOW_NAME = 'Editorial body: check on create'
export const UPDATE_FLOW_NAME = 'Editorial body: check on update'

const MAX = EDITORIAL_BODY_MAX_CHARS

const BODY_NOTE = `Corps de l'article : un texte continu, sans intertitres. Ouvrir directement sur la nouvelle, intégrer le contexte et la portée, paragraphes courts, gras et listes avec parcimonie. 400 à 750 caractères visibles recommandés, ${MAX} au maximum, espaces compris. Le compteur ci-dessus compte aussi la syntaxe Markdown (**, adresses des liens) : s'il reste positif, l'enregistrement passe toujours ; s'il est négatif, le texte visible peut encore tenir dans la limite, et c'est la vérification à l'enregistrement qui tranche.`
const LEGACY_NOTE = 'Obsolète : remplacé par « Corps ». Conservé en lecture pour les articles antérieurs au nouveau format. Dès que « Corps » est rempli, ce champ n\'est plus affiché nulle part (site, newsletter, flux) : le modifier est refusé, corrigez « Corps ».'

const ERROR_TOO_LONG = `'Le corps compte ' + n + ' caractères visibles, pour ${MAX} au maximum (espaces compris, hors syntaxe Markdown). Raccourcissez-le d\\'au moins ' + (n - ${MAX}) + (n - ${MAX} > 1 ? ' caractères' : ' caractère') + ' : le texte n\\'est jamais tronqué automatiquement.'`
const ERROR_EMPTY = `"Le corps de l'article est vide : rédigez le texte dans le champ « Corps »."`
const ERROR_LEGACY = `"Les champs « Ce qui s'est passé » et « Pourquoi c'est important » sont obsolètes : cet article a un « Corps », c'est lui qui est publié. Modifiez « Corps » à la place."`

// The resolved text is what readers see, so a story sent with only the legacy fields is checked too
const CREATE_SCRIPT = `module.exports = async function (data) {
  ${EDITORIAL_PLAIN_TEXT_JS}
  var payload = data.$trigger.payload || {};
  var text = resolveEditorialBody(payload);
  if (!text) throw new Error(${ERROR_EMPTY});
  var n = countEditorialCharacters(text);
  if (n > ${MAX}) throw new Error(${ERROR_TOO_LONG});
  return payload;
};`

// data.previous: the stored rows, read by the operation before this one.
// A legacy text over the limit may stay up to its original what + why length (frozen
// once body exists), so a shortened legacy story can still be restored.
const UPDATE_SCRIPT = `module.exports = async function (data) {
  ${EDITORIAL_PLAIN_TEXT_JS}
  var payload = data.$trigger.payload || {};
  if (!('body' in payload) && !('what' in payload) && !('why' in payload)) return payload;
  var previous = [].concat(data.previous || []).filter(Boolean);
  for (var i = 0; i < previous.length; i++) {
    var merged = Object.assign({}, previous[i], payload);
    var legacyChanged = ['what', 'why'].some(function (field) {
      return field in payload && (payload[field] || '') !== (previous[i][field] || '');
    });
    if (legacyChanged && merged.body && String(merged.body).trim()) throw new Error(${ERROR_LEGACY});
    var text = resolveEditorialBody(merged);
    if (!text) throw new Error(${ERROR_EMPTY});
    var n = countEditorialCharacters(text);
    var allowance = Math.max(
      countEditorialCharacters(resolveEditorialBody(previous[i])),
      countEditorialCharacters(resolveEditorialBody({ what: previous[i].what, why: previous[i].why }))
    );
    if (n > ${MAX} && n > allowance) throw new Error(${ERROR_TOO_LONG});
  }
  return payload;
};`

// The admin may run in English or French: label the fields the same way in both
function labels(translation: string) {
  return ['fr-FR', 'en-US'].map(language => ({ language, translation }))
}

// ============================================================================
// Helpers
// ============================================================================

interface FieldRow {
  field: string
  meta: Record<string, unknown> | null
  schema: Record<string, unknown> | null
}

async function write(label: string, request: () => Promise<unknown>) {
  if (DRY_RUN) {
    console.log(`  would ${label}`)
    return
  }
  await request()
  console.log(`  ${label}`)
}

async function ensureFields(client: AnyClient, collection: string) {
  console.log(`\n=== ${collection} ===`)
  const fields: FieldRow[] = await client.request(readFieldsByCollection(collection))
  const byName = new Map(fields.map(f => [f.field, f]))
  const what = byName.get('what')
  const why = byName.get('why')
  if (!what || !why) throw new Error(`${collection}: what/why not found, schema is not what this script expects`)

  // body takes the place `what` had in the Content tab
  const bodySort = byName.get('body')?.meta?.sort ?? (what.meta?.group === CONTENT_GROUP ? what.meta?.sort : 12)

  if (!byName.has('body')) {
    await write(`create ${collection}.body`, () => client.request(createField(collection, {
      field: 'body',
      type: 'text',
      meta: {
        interface: 'input-rich-text-md',
        options: { softLength: MAX },
        group: CONTENT_GROUP,
        sort: bodySort,
        width: 'full',
        required: false,
        note: BODY_NOTE,
        translations: labels('Corps'),
      },
      schema: { is_nullable: true },
    })))
  }
  else {
    await write(`update ${collection}.body meta`, () => client.request(updateField(collection, 'body', {
      meta: { interface: 'input-rich-text-md', options: { softLength: MAX }, group: CONTENT_GROUP, note: BODY_NOTE, translations: labels('Corps') },
    })))
  }

  if (!byName.has(LEGACY_GROUP)) {
    await write(`create ${collection}.${LEGACY_GROUP} (collapsed group)`, () => client.request(createField(collection, {
      field: LEGACY_GROUP,
      type: 'alias',
      meta: {
        interface: 'group-detail',
        special: ['alias', 'no-data', 'group'],
        options: { start: 'closed', headerIcon: 'history' },
        group: CONTENT_GROUP,
        sort: 99,
        width: 'full',
        note: LEGACY_NOTE,
        translations: labels('Ancien format (obsolète)'),
      },
    })))
  }
  else {
    await write(`update ${collection}.${LEGACY_GROUP} meta`, () => client.request(updateField(collection, LEGACY_GROUP, {
      meta: { note: LEGACY_NOTE, options: { start: 'closed', headerIcon: 'history' }, translations: labels('Ancien format (obsolète)') },
    })))
  }

  for (const [legacy, sort, label] of [[what, 1, 'Ce qui s’est passé (obsolète)'], [why, 2, 'Pourquoi c’est important (obsolète)']] as const) {
    await write(`set ${collection}.${legacy.field} optional, NULL-able, deprecated`, () => client.request(updateField(collection, legacy.field, {
      meta: {
        required: false,
        validation: null,
        validation_message: null,
        group: LEGACY_GROUP,
        sort,
        note: LEGACY_NOTE,
        translations: labels(label),
      },
      ...(legacy.schema?.is_nullable === true ? {} : { schema: { is_nullable: true } }),
    })))
  }
}

async function ensureFlow(
  client: AnyClient,
  name: string,
  scope: string,
  description: string,
  chain: Array<{ key: string; name: string; type: string; options: Record<string, unknown> }>,
) {
  const options = { type: 'filter', scope: [scope], collections: COLLECTIONS, return: '$last' }
  const flows: Array<{ id: string; operation: string | null }> = await client.request(
    readFlows({ filter: { name: { _eq: name } }, fields: ['id', 'operation'] }),
  )
  const existing = flows[0]

  if (DRY_RUN) {
    console.log(existing ? `  would update flow "${name}"` : `  would create flow "${name}"`)
    return
  }

  const flow = existing ?? await client.request(createFlow({
    name,
    icon: 'rule',
    status: 'active',
    trigger: 'event',
    accountability: 'all',
    options,
    description,
  }))
  if (existing) await client.request(updateFlow(existing.id, { options, status: 'active', description }))

  // Rebuild the chain from its last operation back, so each `resolve` points forward
  const stale: Array<{ id: string }> = await client.request(readOperations({ filter: { flow: { _eq: flow.id } }, fields: ['id'] }))
  if (stale.length) {
    await client.request(updateFlow(flow.id, { operation: null }))
    await client.request(deleteOperations(stale.map(op => op.id)))
  }

  let next: string | null = null
  for (let i = chain.length - 1; i >= 0; i--) {
    const step = chain[i]!
    const created: { id: string } = await client.request(createOperation({
      flow: flow.id,
      ...step,
      position_x: 19 + i * 18,
      position_y: 1,
      resolve: next,
    }))
    next = created.id
  }
  await client.request(updateFlow(flow.id, { operation: next }))
  console.log(`  flow ${existing ? 'updated' : 'created'}: "${name}" (${flow.id})`)
}

// ============================================================================
// Exports
// ============================================================================

async function main() {
  const client = getClient()
  await login(client)
  console.log(`Logged in to ${process.env.PUBLIC_URL}${DRY_RUN ? ' (dry run)' : ''}.`)

  for (const collection of COLLECTIONS) await ensureFields(client, collection)

  console.log('\n=== flows ===')
  await ensureFlow(client, CREATE_FLOW_NAME, 'items.create',
    `Refuses a new memo/signal with no editorial text or a body over ${MAX} visible characters.`,
    [{ key: 'check_body', name: 'Check body', type: 'exec', options: { code: CREATE_SCRIPT } }])
  await ensureFlow(client, UPDATE_FLOW_NAME, 'items.update',
    `Refuses a memo/signal body over ${MAX} visible characters (legacy texts already longer may stay as long) or an edit that leaves no editorial text.`,
    [
      {
        key: 'previous',
        name: 'Read stored text',
        type: 'item-read',
        options: {
          collection: '{{$trigger.collection}}',
          key: '{{$trigger.keys}}',
          permissions: '$full',
          emitEvents: false,
          query: { fields: ['body', 'what', 'why'] },
        },
      },
      { key: 'check_body', name: 'Check body', type: 'exec', options: { code: UPDATE_SCRIPT } },
    ])

  console.log('\nDone.')
  process.exit(0)
}

if (process.argv[1]?.endsWith('applyEditorialBody.ts')) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

export { CREATE_SCRIPT, UPDATE_SCRIPT }
