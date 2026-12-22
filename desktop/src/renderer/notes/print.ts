// The page the app prints a note's PDF from, in a window that isn't shown. See main/notePdf.ts.
import { blocksOf, printedAbout } from '../../core/notes'
import css from './markdown.css?inline'
import { block, element } from './markdown'
import printCss from './print.css?inline'

/** height: of the space for text on a page, in points. Done when every picture has loaded, or can't. */
export async function print(text: string, height: number) {
  const styles = new CSSStyleSheet()
  styles.replaceSync(`.printed { ${css} }\n${printCss}`)
  document.adoptedStyleSheets = [styles]
  const page = element('div', 'printed', ...blocksOf(text).map((b) => b.is === 'properties' ? element('div', 'about', printedAbout(b.pairs)) : block(b)))
  page.style.setProperty('--page-height', `${height}pt`)
  for (const box of page.querySelectorAll('input')) box.disabled = false   // which would be printed grey
  document.getElementById('root')!.replaceChildren(page)
  await Promise.all([...page.querySelectorAll('img')].map((image) => image.decode().catch(() => {})))
  await document.fonts.ready
  await new Promise((done) => setTimeout(done))   // pictures get their size, or their message, when they've loaded
}
