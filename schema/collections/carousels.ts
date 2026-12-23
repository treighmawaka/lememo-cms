import type { CollectionDef } from '../lib'
import { dateField, repeaterField, seoFields, slugField, sortField, statusField, textField, textareaField, trackingFields } from '../lib'

export const carouselsCollection: CollectionDef = {
  collection: 'carousels',
  icon: 'view_carousel',
  note: 'Image carousels, optionally tied to a Focus piece.',
  fields: [
    slugField(),
    textField('title', { required: true }),
    textareaField('description', { required: true }),
    dateField('date', { required: true }),
    statusField(),
    textField('image', { note: 'CDN URL' }),
    textField('image_alt'),
    repeaterField('items', 'Photo set items', [
      textField('image', { required: true, note: 'CDN URL' }),
      textField('image_alt'),
    ]),
    // related_link -> focus.id, wired up as an M2O relation in apply.ts after all
    // collections exist (carousels <-> focus reference each other).
    textField('related_link_title'),
    ...seoFields(),
    sortField(),
    ...trackingFields(),
  ],
}
