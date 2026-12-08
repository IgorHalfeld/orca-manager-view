// Linear ticket keys and links. The Linear CLI is not used (it may be missing or signed out), so a
// task shows the key it can find in its own text and a link built from a linear.app URL seen anywhere.
import type { RawItem, RawLink } from './raw'

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/g
/** Prefixes that look like keys but are not tickets. */
const NOT_KEYS = new Set(['UTF', 'ISO', 'SHA', 'RFC', 'CVE', 'GPT', 'ES', 'HTTP', 'TLS', 'AES', 'MD', 'X'])
const LINEAR_URL_RE = /https:\/\/linear\.app\/([\w-]+)\/issue\/([A-Z][A-Z0-9]{1,9}-\d{1,6})/g

/** Every key in `text`, in order, without duplicates. */
export function keysIn(text: string | null | undefined): string[] {
  if (!text) return []
  const out: string[] = []
  for (const m of text.matchAll(KEY_RE)) {
    const key = m[1]
    if (NOT_KEYS.has(key.split('-')[0]) || out.includes(key)) continue
    out.push(key)
  }
  return out
}

/** linear.app issue URLs in `text`: workspace slug and key. */
export function linearUrlsIn(text: string | null | undefined): { slug: string; key: string; url: string }[] {
  if (!text) return []
  return [...text.matchAll(LINEAR_URL_RE)].map((m) => ({ slug: m[1], key: m[2], url: m[0] }))
}

/** Texts of an item in the order its key is looked for: Linear URLs, PR titles, title, description, done-means, worker titles. */
export function itemTexts(item: RawItem): string[] {
  const links: RawLink[] = item.links ?? []
  const urls = links.filter((l) => l.kind === 'url').map((l) => l.ref)
  const prTitles = links.map((l) => ('pr' in l && l.pr ? l.pr.title : '')).filter(Boolean)
  const dispatchTitles = links.map((l) => (l.kind === 'dispatch' ? `${l.title ?? ''} ${l.report?.subject ?? ''}` : ''))
  return [...urls, ...prTitles, item.title, item.description ?? '', item.doneMeans ?? '', ...dispatchTitles]
}

/**
 * The item's Linear key: the first key found in its texts (itemTexts order), then in `extra`
 * (subjects of the messages matched to it). Null when none.
 */
export function linearKey(item: RawItem, extra: string[] = []): string | null {
  for (const text of [...itemTexts(item), ...extra]) {
    const [first] = keysIn(text)
    if (first) return first
  }
  return null
}

/** The workspace slug the most linear.app URLs name, or null. */
export function linearSlug(texts: string[]): string | null {
  const counts = new Map<string, number>()
  for (const t of texts) for (const u of linearUrlsIn(t)) counts.set(u.slug, (counts.get(u.slug) ?? 0) + 1)
  let best: string | null = null
  for (const [slug, n] of counts) if (!best || n > counts.get(best)!) best = slug
  return best
}

/** An exact linear.app URL for `key` from the texts, else one built from the slug, else null. */
export function linearUrl(key: string | null, texts: string[], slug: string | null): string | null {
  if (!key) return null
  for (const t of texts) for (const u of linearUrlsIn(t)) if (u.key === key) return u.url
  return slug ? `https://linear.app/${slug}/issue/${key}` : null
}
