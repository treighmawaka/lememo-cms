import fs from 'node:fs'
import { createItem, readItems, uploadFiles } from '@directus/sdk'
import { getClient, login } from './lib'

const DIR = '/Users/treighmawaka/Downloads/memos-nov-27/'
const seo = (title: string, meta_description: string) => ({
  title, meta_description, focus_keyphrase: '', og_image: '', no_index: false, no_follow: false, additional_fields: {},
  sitemap: { priority: '0.5', change_frequency: 'weekly' },
})

const memos = [
  {
    image: { path: DIR + 'drc-gold.jpeg', type: 'image/jpeg', name: 'rdc-drc-gold-trading-lingot-or.jpeg', title: 'Félix Tshisekedi tenant un lingot d’or', description: 'Photo : DR' },
    data: {
      slug: 'drc-gold-trading-projette-deux-raffineries-d-or-a-kinshasa-et-a-kisangani',
      region: 'RDC', category: 'Économie', subcategory: 'Mines',
      title: 'DRC Gold Trading projette deux raffineries d’or à Kinshasa et à Kisangani',
      what: 'DRC Gold Trading prévoit de construire deux raffineries capables de traiter jusqu’à 68 tonnes d’or par an, dont 50 à Kinshasa et 18 à Kisangani. Elles compléteraient la raffinerie pilote de Kalemie, en service depuis mars 2026.\n\nL’État congolais a racheté en 2024 les parts du groupe émirati Primera dans la société, alors appelée Primera Gold DRC. Il détient 55 % du capital, le Fonds minier pour les générations futures 30 % et la Gécamines 15 %.',
      why: 'En raffinant son or sur place, la RDC peut capter une part de la valeur ajoutée qui lui échappe lorsque le métal est exporté à l’état brut. Cela donne aussi au pays plus d’autonomie sur l’usage de son or. À Kalemie, une partie de l’or artisanal est transformée en lingots qui alimentent les réserves de la Banque centrale du Congo.',
      sources: [{ label: 'DRC Gold Trading, projets de raffineries et production de Kalemie', url: 'https://drcgoldtrading.com' }],
      image_alt: 'Félix Tshisekedi, en costume bleu et lunettes, tient un petit lingot d’or entre ses doigts',
      featured: true, sort: 1,
      meta: 'DRC Gold Trading prévoit deux raffineries d’or à Kinshasa et Kisangani, d’une capacité de 68 tonnes par an, en complément de la raffinerie pilote de Kalemie.',
    },
  },
  {
    image: { path: DIR + 'Barrick-Underground-at-Loulo.jpg', type: 'image/jpeg', name: 'mali-barrick-loulo-mine-souterraine.jpg', title: 'Mineurs dans une galerie souterraine de Loulo', description: 'Photo : Barrick' },
    data: {
      slug: 'mali-barrick-reprend-le-dialogue-avec-le-gouvernement',
      region: 'Afrique', category: 'Économie', subcategory: 'Mines',
      title: 'Mali : Barrick reprend le dialogue avec le gouvernement',
      what: 'Sebastiaan Bock, directeur général de Barrick International, a rencontré le premier ministre malien Abdoulaye Maïga le 25 novembre à Bamako. C’est la première visite d’un dirigeant étranger du groupe depuis l’accord de novembre 2025, qui a mis fin au différend sur la fiscalité, le partage des revenus et le contrôle du complexe aurifère de Loulo-Gounkoto.\n\nSelon la Primature, Bock a réaffirmé l’engagement de Barrick à respecter le Code minier de 2023.',
      why: 'Loulo-Gounkoto est le premier complexe aurifère du Mali et comptait, avant le conflit, parmi les mines les plus rentables de Barrick. La reprise du dialogue donne aux autres groupes miniers un cas concret pour juger des conditions d’investissement au Mali. Les prochains investissements de Barrick et l’application du partage des revenus permettront de mesurer les effets de l’accord.',
      sources: [{ label: 'Reuters' }],
      image_alt: 'Deux mineurs en combinaison orange et casque blanc devant une foreuse dans une galerie souterraine',
      featured: false, sort: 2,
      meta: 'Le patron de Barrick International a rencontré le premier ministre malien à Bamako, une première depuis l’accord de 2025 sur la mine de Loulo-Gounkoto.',
    },
  },
]

async function main() {
  const c = getClient(); await login(c)
  for (const { image, data } of memos) {
    const dup = await c.request(readItems('memos', { filter: { slug: { _eq: data.slug } }, limit: 1, fields: ['id'] }))
    if (dup.length) { console.log('skip, exists:', data.slug); continue }
    const form = new FormData()
    form.append('title', image.title)
    form.append('description', image.description)
    form.append('file', new Blob([fs.readFileSync(image.path)], { type: image.type }), image.name)
    const file = await c.request(uploadFiles(form))
    const { meta, ...rest } = data
    const item = await c.request(createItem('memos', {
      ...rest, date: '2026-11-27', signal: null, status: 'published',
      seo: seo(data.title, meta), thumbnail_file: file.id,
    }))
    console.log('created', item.id, item.slug, 'file', file.id)
  }
  process.exit(0)
}
main().catch((e) => { console.error(e?.errors ?? e); process.exit(1) })
