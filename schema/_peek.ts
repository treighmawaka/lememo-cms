import { readItems } from '@directus/sdk'
import { getClient, login } from './lib'
async function main() {
const c = getClient(); await login(c)
const m = await c.request(readItems('memos', { sort: ['-date','sort'], limit: 4, fields: ['*', 'thumbnail_file.id','thumbnail_file.title','thumbnail_file.folder','thumbnail_file.filename_download','thumbnail_file.description'] }))
console.log(JSON.stringify(m, null, 1))
const d = await c.request(readItems('memo_digests', { sort: ['-date'], limit: 3 }))
console.log(JSON.stringify(d, null, 1))
}
main()
