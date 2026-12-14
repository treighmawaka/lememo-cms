import fs from 'node:fs'
import { createItem, readItems, uploadFiles } from '@directus/sdk'
import { getClient, login } from './lib'

const IMAGE = '/Users/treighmawaka/Downloads/memo-nov-17/getty-images-nzCDPYinX7M-unsplash.jpg'
const title = 'Afrique du Sud : un centre d’IA en projet avec la Chine'
const slug = 'afrique-du-sud-un-centre-d-ia-en-projet-avec-la-chine'

async function main() {
  const c = getClient(); await login(c)
  const dup = await c.request(readItems('memos', { filter: { slug: { _eq: slug } }, limit: 1, fields: ['id'] }))
  if (dup.length) throw new Error(`memo already exists: ${dup[0].id}`)

  const form = new FormData()
  form.append('title', 'Puce électronique aux couleurs du drapeau chinois')
  form.append('description', 'Photo : Getty Images / Unsplash')
  form.append('file', new Blob([fs.readFileSync(IMAGE)], { type: 'image/jpeg' }), 'afrique-du-sud-chine-centre-ia.jpg')
  const file = await c.request(uploadFiles(form))
  console.log('uploaded file', file.id)

  const item = await c.request(createItem('memos', {
    slug,
    date: '2026-11-17',
    region: 'Afrique',
    category: 'Technologie',
    subcategory: 'Intelligence artificielle',
    title,
    what: 'L’Afrique du Sud et la Chine préparent la création d’un centre de formation et d’innovation en intelligence artificielle sur le territoire sud-africain. La vice-ministre des Sciences, Nomalungelo Gina, a présenté le projet lors d’une visite en Chine, au forum Chine–Afrique sur l’innovation organisé à Wuhan du 10 au 13 novembre.\n\nLes travaux préparatoires ont commencé. Une équipe technique chinoise doit se rendre en Afrique du Sud pour une première évaluation. L’article ne précise ni budget ni date d’ouverture.',
    why: 'Le centre vise à réduire le manque de compétences numériques et à renforcer les liens entre la recherche et les entreprises. Le gouvernement sud-africain souhaite développer des capacités locales de conception et d’application de l’IA, avec les institutions chinoises, au-delà du seul transfert de technologies.',
    sources: [
      { label: 'RT Africa, d’après IOL', url: 'https://rt-english.com/africa/648806-south-africa-china-ai-center-plan/' },
    ],
    signal: null,
    image_alt: 'Une puce électronique aux couleurs du drapeau chinois au centre d’une carte de circuit imprimé',
    featured: false,
    status: 'published',
    sort: 2,
    seo: {
      title,
      meta_description: 'L’Afrique du Sud et la Chine préparent un centre de formation et d’innovation en IA. Une équipe technique chinoise doit mener une première évaluation.',
      focus_keyphrase: '', og_image: '', no_index: false, no_follow: false, additional_fields: {},
      sitemap: { priority: '0.5', change_frequency: 'weekly' },
    },
    thumbnail_file: file.id,
  }))
  console.log('created memo', item.id, item.slug)
  process.exit(0)
}
main().catch((e) => { console.error(e?.errors ?? e); process.exit(1) })
