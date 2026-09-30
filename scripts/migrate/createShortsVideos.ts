/**
 * One-off script: creates 7 new `video` items for a batch of YouTube Shorts.
 * Not part of the Directus runtime -- delete after running.
 *
 * Downloads each video's YouTube thumbnail and uploads it as a proper
 * Directus file (so thumbnail_file is populated too), then sets the legacy
 * `thumbnail` text field to the resulting CDN URL since the frontend
 * (lememo/app/composables/useVideo.ts) still reads that field directly, not
 * thumbnail_file.
 *
 * Usage:
 *   set -a && source .env && set +a && pnpm exec tsx scripts/migrate/createShortsVideos.ts
 */
import { createItem, uploadFiles } from '@directus/sdk'

import { getClient, login } from '../../schema/lib'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

const CDN_ORIGIN = 'https://cdn.lememo.news'

interface VideoInput {
  slug: string
  title: string
  description: string
  date: string
  duration: string
  videoUrl: string
  youtubeId: string
}

const VIDEOS: VideoInput[] = [
  {
    slug: 'un-fait-nest-jamais-toute-lhistoire',
    title: 'Un fait n’est jamais toute l’histoire | Le Memo',
    description:
      'Chaque auteur a un point de vue. Un fait n’est jamais toute l’histoire : Le Memo décrypte l’actualité par ses nuances, en RDC, en Afrique et dans le monde.',
    date: '2026-07-23',
    duration: '00:30',
    videoUrl: 'https://youtube.com/shorts/ebcS0lrPCT4',
    youtubeId: 'ebcS0lrPCT4',
  },
  {
    slug: 'les-fdlr-menace-reelle-ou-pretexte-de-guerre',
    title: 'Les FDLR : menace réelle ou prétexte de guerre ?',
    description:
      'Les FDLR sont-elles une menace militaire à la hauteur des interventions récurrentes du Rwanda en RDC ? Le Memo revient sur les faits documentés : opérations, effectifs et capacités militaires.',
    date: '2026-07-11',
    duration: '01:30',
    videoUrl: 'https://youtube.com/shorts/CypNFUj7DRc',
    youtubeId: 'CypNFUj7DRc',
  },
  {
    slug: 'mobutu-heritage-et-identite',
    title: 'Mobutu - Héritage et Identité',
    description:
      'Pendant 32 ans, Mobutu a dirigé le Zaïre. Le Memo revient sur l’identité nationale, les ambitions du Zaïre et les erreurs économiques d’une période encore peu examinée.',
    date: '2026-05-13',
    duration: '03:00',
    videoUrl: 'https://youtube.com/shorts/vzT5VHHsrUE',
    youtubeId: 'vzT5VHHsrUE',
  },
  {
    slug: 'lobito-exporte-les-minerais-qui-garde-la-valeur',
    title: 'Lobito exporte les minerais. Qui garde la valeur ?',
    description:
      'Le corridor de Lobito relie les zones minières de la RDC et de la Zambie à l’Atlantique via l’Angola. Cette vidéo revient sur les enjeux économiques du cuivre et du cobalt : où se crée réellement la valeur ?',
    date: '2026-05-06',
    duration: '02:17',
    videoUrl: 'https://youtube.com/shorts/Vm5xR6bbjKA',
    youtubeId: 'Vm5xR6bbjKA',
  },
  {
    slug: 'mobutu-les-faits-pas-le-recit',
    title: 'Mobutu : les faits, pas le récit',
    description:
      'Mobutu aurait eu 95 ans aujourd’hui. Le récit est connu, les faits le sont moins : Le Memo publie un portrait décomplexé, faits et chronologie à l’appui.',
    date: '2026-05-05',
    duration: '00:30',
    videoUrl: 'https://youtube.com/shorts/XTw6I7_Vle8',
    youtubeId: 'XTw6I7_Vle8',
  },
  {
    slug: 'qui-detient-linfrastructure-numerique-en-afrique-short',
    title: 'Qui détient l\'infrastructure numérique en Afrique ?',
    description:
      'Câbles sous-marins, satellites, centres de données : une grande partie de l’infrastructure Internet en Afrique est développée et financée par des acteurs internationaux.',
    date: '2026-05-04',
    duration: '02:36',
    videoUrl: 'https://youtube.com/shorts/2CjNGVrmq2Y',
    youtubeId: '2CjNGVrmq2Y',
  },
  {
    slug: 'lessentiel-de-lactualite-rien-dautre',
    title: 'L’essentiel de l’actualité. Rien d’autre.',
    description:
      'L’actualité produit du volume, Le Memo la structure. Chaque jour, Le Memo sélectionne les faits qui comptent et explique ce qu’ils impliquent.',
    date: '2026-05-03',
    duration: '00:30',
    videoUrl: 'https://youtube.com/shorts/9Vhies3Tkk8',
    youtubeId: '9Vhies3Tkk8',
  },
]

async function uploadThumbnail(client: AnyClient, video: VideoInput): Promise<{ id: string; cdnUrl: string }> {
  const thumbUrl = `https://i.ytimg.com/vi/${video.youtubeId}/maxresdefault.jpg`
  const res = await fetch(thumbUrl)
  if (!res.ok) throw new Error(`Failed to download thumbnail for ${video.youtubeId}: ${res.status}`)
  const blob = await res.blob()

  const form = new FormData()
  form.append('title', video.title)
  form.append('file', blob, `${video.slug}.jpg`)

  const file = await client.request(uploadFiles(form) as AnyClient)
  return { id: file.id, cdnUrl: `${CDN_ORIGIN}/${file.filename_disk}` }
}

async function main() {
  const client = getClient()
  await login(client)
  console.log('Logged in.\n')

  for (const video of VIDEOS) {
    console.log(`=== ${video.slug} ===`)
    const { id: thumbnailFileId, cdnUrl } = await uploadThumbnail(client, video)
    console.log(`  uploaded thumbnail: ${thumbnailFileId} (${cdnUrl})`)

    const created = await client.request(
      createItem('video', {
        slug: video.slug,
        title: video.title,
        description: video.description,
        date: video.date,
        status: 'published',
        duration: video.duration,
        thumbnail: cdnUrl,
        thumbnail_file: thumbnailFileId,
        platform: 'youtube',
        orientation: 'vertical',
        video_url: video.videoUrl,
        seo: {
          title: video.title,
          meta_description: video.description,
          focus_keyphrase: '',
          og_image: '',
          sitemap: { priority: '0.5', change_frequency: 'weekly' },
          no_index: false,
          no_follow: false,
          additional_fields: {},
        },
      }) as AnyClient,
    )
    console.log(`  created item: ${created.id}\n`)
  }

  console.log('Done.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
