/** Strips tags, decodes entities and collapses whitespace, as HTML.text in App/Sources.swift. */
export function htmlText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .replace(/ ([,.;:)])/g, '$1')
    .trim()
}

const character = (code: number) => code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : ''

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  return s
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, hex: string) => character(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => character(parseInt(dec, 10)))
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'")
    .replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&')
}

export interface XmlHandler {
  start(name: string, attributes: Record<string, string>): void
  text(text: string): void
  end(name: string): void
}

/** Walks well-formed XML from an API. Names lose their namespace prefix. */
export function walkXml(xml: string, handler: XmlHandler) {
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[!?][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>|([^<]+)/g
  const local = (name: string) => name.slice(name.indexOf(':') + 1)
  for (const [, cdata, closing, opening, attributes, selfClosing, text] of xml.matchAll(token)) {
    if (cdata !== undefined) handler.text(cdata)
    else if (text !== undefined) handler.text(decodeEntities(text))
    else if (closing) handler.end(local(closing))
    else if (opening) {
      handler.start(local(opening), Object.fromEntries(
        [...attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decodeEntities(m[2] ?? m[3])])))
      if (selfClosing) handler.end(local(opening))
    }
  }
}

/** Items with a repeated key dropped, the first kept. */
export function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => { const k = key(item); return !seen.has(k) && seen.add(k) })
}
