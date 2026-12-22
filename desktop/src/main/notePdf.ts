// A note as PDF pages: its text with pictures and tables, and a footer on each page. The footer tells these pages from the paper's own
// (NOTES_PAGE), so adding notes to a paper again replaces them. The Swift app uses the same words. After App/NotesPDF.swift.
import { app, type BrowserWindow } from 'electron'
import { NOTES_PAGE } from '../core/notes'
import type { PageSize } from '../pdf/types'

/** In points, 72 to an inch. */
const MARGINS = { top: 56, left: 62, bottom: 60, right: 62 }
const LETTER_COUNTRIES = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PA', 'DO', 'PR', 'SV', 'HN', 'NI']

export const usualPage = (): PageSize => LETTER_COUNTRIES.includes(app.getLocaleCountryCode()) ? { width: 612, height: 792 } : { width: 595.28, height: 841.89 }

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** open: makes a hidden window with the page that draws it. title: for the footer. */
export async function notePdf(open: () => { window: BrowserWindow; loaded: Promise<void> }, text: string, title: string, size: PageSize): Promise<Uint8Array> {
  const { window, loaded } = open()
  try {
    await loaded
    // Very small pages still need room for text.
    const page = { width: Math.max(size.width, 250), height: Math.max(size.height, 250) }
    await window.webContents.executeJavaScript(`printNote(${JSON.stringify(text)}, ${page.height - MARGINS.top - MARGINS.bottom})`)
    const short = title.length > 70 ? `${title.slice(0, 68)}…` : title
    const inches = Object.fromEntries(Object.entries(MARGINS).map(([side, points]) => [side, points / 72])) as typeof MARGINS
    return await window.webContents.printToPDF({
      pageSize: { width: page.width / 72, height: page.height / 72 }, margins: inches, printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="flex: 1; margin: 0 ${MARGINS.right}pt 18pt ${MARGINS.left}pt; padding-top: 5pt; border-top: 0.5pt solid #d5d8dd; font: 7.5pt system-ui, sans-serif; color: #8a9099; -webkit-print-color-adjust: exact">`
        + `${NOTES_PAGE}&nbsp; ·&nbsp; ${escaped(short)}&nbsp; ·&nbsp; page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
    })
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}
