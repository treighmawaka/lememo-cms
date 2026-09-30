import type { CollectionDef } from '../lib'
import { fileField, primaryKeyField, seoFields, slugField, sortField, statusField, textField, textareaField, trackingFields } from '../lib'

export const dossiersCollection: CollectionDef = {
  collection: 'dossiers',
  icon: 'folder_special',
  note: 'Editorial groupings of focus/memo/signal items -- homepage "Dossiers" section + topic landing page.',
  fields: [
    primaryKeyField(),
    slugField(),
    textField('title', { required: true }),
    textareaField('description'),
    fileField('cover_image'),
    statusField(),
    // focus_items / memo_items / signal_items -> reverse M2M, wired up in applyDossiers.ts.
    ...seoFields(),
    sortField(),
    ...trackingFields(),
  ],
}
