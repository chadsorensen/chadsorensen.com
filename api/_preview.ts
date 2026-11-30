import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Best-effort product image lookup for a gift link.
 *
 * Fetches the page and reads the image the store publishes for link previews
 * (og:image / twitter:image / JSON-LD Product.image / <link rel=image_src>).
 * Returns an https image URL, or '' when nothing usable turns up. Never throws:
 * a missing photo is fine, a failed save is not.
 *
 * Many big retailers (Amazon, Walmart, URBN) block server fetches, so expect
 * gaps. People can paste an image link by hand to fill those in.
 */

const TIMEOUT_MS = 4000
const MAX_BYTES = 600_000 // the <head> is almost always well inside this
const MAX_REDIRECTS = 4

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

/** Blocks loopback, private, link-local and similar addresses (SSRF guard). */
function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    if (v === '::1' || v === '::') return true
    if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const [a, b] = ip.split('.').map(Number)
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

async function isPublicHttps(raw: string): Promise<boolean> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || (url.port && url.port !== '443')) return false
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  try {
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
    return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address))
  } catch {
    return false
  }
}

/** Fetch with manual redirects so every hop is checked against the SSRF guard. */
async function fetchPage(start: string, signal: AbortSignal): Promise<{ html: string; url: string } | null> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(await isPublicHttps(current))) return null
    const res = await fetch(current, {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    })
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location')
      if (!next) return null
      current = new URL(next, current).href
      continue
    }
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html') || !res.body) return null

    // Read only the first chunk of the page.
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let html = ''
    while (html.length < MAX_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      html += decoder.decode(value, { stream: true })
      if (html.includes('</head>') && html.length > 20_000) break
    }
    void reader.cancel().catch(() => {})
    return { html, url: current }
  }
  return null
}

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x2F;|&#47;/g, '/')

function metaContent(html: string, keys: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase()
    if (!key || !keys.includes(key)) continue
    const content = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]
    if (content) return decodeEntities(content.trim())
  }
  return null
}

/** Pulls Product.image out of any JSON-LD blocks. */
function jsonLdImage(html: string): string | null {
  const blocks = html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) ?? []
  const pick = (img: unknown): string | null => {
    if (typeof img === 'string') return img
    if (Array.isArray(img)) return pick(img[0])
    if (img && typeof img === 'object' && 'url' in img) return pick((img as { url: unknown }).url)
    return null
  }
  const visit = (node: unknown): string | null => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const n of node) {
        const found = visit(n)
        if (found) return found
      }
      return null
    }
    const obj = node as Record<string, unknown>
    const type = obj['@type']
    const isProduct = type === 'Product' || (Array.isArray(type) && type.includes('Product'))
    if (isProduct && obj.image) return pick(obj.image)
    return visit(obj['@graph'])
  }
  for (const block of blocks) {
    const body = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '')
    try {
      const found = visit(JSON.parse(body))
      if (found) return found
    } catch {
      /* malformed JSON-LD is common; skip it */
    }
  }
  return null
}

export function extractImage(html: string): string | null {
  return (
    metaContent(html, ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) ??
    jsonLdImage(html) ??
    html.match(/<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*href\s*=\s*["']([^"']+)["']/i)?.[1] ??
    null
  )
}

/** Normalizes a found image (relative, protocol-less or http) to an https URL. */
function toHttps(found: string, pageUrl: string): string {
  try {
    const url = new URL(found.trim(), pageUrl)
    if (url.protocol === 'http:') url.protocol = 'https:'
    return url.protocol === 'https:' && url.href.length <= 2000 ? url.href : ''
  } catch {
    return ''
  }
}

export async function findProductImage(pageUrl: string): Promise<string> {
  if (!pageUrl || pageUrl.startsWith('https://www.google.com/search')) return ''
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const page = await fetchPage(pageUrl, controller.signal)
    const found = page && extractImage(page.html)
    return found && page ? toHttps(found, page.url) : ''
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}
