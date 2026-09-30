import type { CollectionDef } from '../lib'
import { dateField, seoFields, slugField, sortField, statusField, textField, textareaField, trackingFields } from '../lib'

export const videoCollection: CollectionDef = {
  collection: 'video',
  icon: 'movie',
  note: 'Standalone video entries (YouTube/Vimeo/other).',
  fields: [
    slugField(),
    textField('title', { required: true }),
    textareaField('description', { required: true }),
    dateField('date', { required: true }),
    statusField(),
    textField('duration'),
    textField('thumbnail', { note: 'CDN URL' }),
    { field: 'platform', type: 'string', meta: { interface: 'select-dropdown', options: { choices: [{ text: 'YouTube', value: 'youtube' }, { text: 'Vimeo', value: 'vimeo' }, { text: 'Other', value: 'other' }] } }, schema: { default_value: 'youtube' } },
    { field: 'orientation', type: 'string', meta: { interface: 'select-dropdown', options: { choices: [{ text: 'Vertical', value: 'vertical' }, { text: 'Horizontal', value: 'horizontal' }] }, note: 'Used by the frontend to pick a vertical or horizontal video layout' }, schema: { default_value: 'horizontal' } },
    textField('video_url', { required: true }),
    ...seoFields(),
    sortField(),
    ...trackingFields(),
  ],
}
