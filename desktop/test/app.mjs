// Drives the built app: node test/app.mjs <marks|close|scroll> <pdf> <output folder>. Changes the PDF.
// node test/app.mjs smoke [executable] makes its own PDF and can test the packaged app.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { makePdf } from './makePdf.ts'

const scenario = process.argv[2]
const smoke = scenario === 'smoke'
const executablePath = smoke ? process.argv[3] : undefined
const shots = smoke ? mkdtempSync(join(tmpdir(), 'weekly-papers-')) : process.argv[4]
const pdf = smoke ? join(shots, 'smoke.pdf') : process.argv[3]
if (smoke) writeFileSync(pdf, makePdf())
const launch = async () => {
  const start = Date.now()
  const app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--user-data-dir=${shots}/profile-${scenario}`, pdf] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('console', (m) => console.log('  console:', m.text()))
  page.on('pageerror', (e) => console.log('  page error:', e.message))
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((c) => c.width !== 300), null, { timeout: 20000 })
  console.log(`first page drawn ${Date.now() - start} ms after launch`)
  await page.waitForTimeout(800)
  return { app, page }
}
const saved = (page) => page.waitForFunction(() => document.querySelector('#status').textContent === 'Saved', null, { timeout: 15000 })
const drag = async (page, x1, y1, x2, y2) => {
  const box = await page.locator('.page').first().boundingBox()
  const at = (x, y) => [box.x + x * box.width, box.y + y * box.height]
  await page.mouse.move(...at(x1, y1)); await page.mouse.down()
  await page.mouse.move(...at((x1 + x2) / 2, (y1 + y2) / 2)); await page.mouse.move(...at(x2, y2)); await page.waitForTimeout(150)
  await page.mouse.up(); await page.waitForTimeout(150)
}

const clickMarkup = (app, index) => app.evaluate(({ Menu }, i) =>
  Menu.getApplicationMenu().items.find((m) => m.label === '&Markup').submenu.items[i].click(), index)
/** By keyboard, except on a Mac, where the menu bar owns the keys and Playwright can't reach it. */
const markup = (app, page, key) => process.platform === 'darwin' ? clickMarkup(app, 'hu'.indexOf(key)) : page.keyboard.press(`Control+Alt+${key}`)

if (scenario === 'marks') {
  const { app, page } = await launch()
  console.log('opens at:', await page.evaluate(() => document.querySelector('#scroller').scrollTop))
  await drag(page, 0.4, 0.43, 0.8, 0.45)
  await page.screenshot({ path: `${shots}/2-selected.png` })
  await markup(app, page, 'h')
  await page.click('#underline')
  await drag(page, 0.4, 0.50, 0.8, 0.50)
  await page.keyboard.press('Escape')
  await drag(page, 0.1, 0.57, 0.4, 0.59)
  await page.click('#comment')
  await page.fill('#comment-text', 'Linux comment: é 重要')
  await page.click('dialog button[value=ok]')
  await saved(page)
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${shots}/3-marked.png` })
  console.log('page/zoom:', await page.textContent('#page'), await page.textContent('#zoom'))

  const box = await page.locator('.page').first().boundingBox()
  await page.mouse.move(box.x + 0.5 * box.width, box.y + 0.575 * box.height)
  console.log('hover shows:', await page.getAttribute('#pages', 'title'))
  await page.mouse.click(box.x + 0.5 * box.width, box.y + 0.575 * box.height, { button: 'right' })
  await page.waitForSelector('dialog[open]')
  console.log('clicked mark shows:', await page.inputValue('#comment-text'))
  await page.fill('#comment-text', 'Edited on Linux')
  await page.click('dialog button[value=ok]')
  await page.waitForTimeout(100)   // until the status says Edited
  await saved(page)
  await page.mouse.dblclick(box.x + 0.5 * box.width, box.y + 0.47 * box.height)
  await page.waitForTimeout(300)
  const selected = () => page.locator('.page rect').count()
  const afterDouble = await selected()
  await page.waitForTimeout(600)
  await page.mouse.click(box.x + 0.2 * box.width, box.y + 0.47 * box.height)
  await page.waitForTimeout(300)
  console.log('lines selected after double-click, then click:', afterDouble, await selected())

  // Another app touches the file; the next save must be refused.
  await page.waitForTimeout(100)
  utimesSync(pdf, new Date(), new Date())
  await drag(page, 0.4, 0.47, 0.7, 0.47)
  await markup(app, page, 'h')
  await page.waitForSelector('#error', { timeout: 10000 })
  console.log('conflict:', await page.textContent('#error span'))
  await page.click('#error-discard')
  await app.waitForEvent('close', { timeout: 5000 }).catch(() => app.close())
}
if (scenario === 'close') {
  // Closing straight after a mark must still save it.
  const { app, page } = await launch()
  await drag(page, 0.4, 0.50, 0.7, 0.50)
  await markup(app, page, 'u')
  const closed = app.waitForEvent('close', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  console.log('closed after saving')
}
if (scenario === 'scroll') {
  const { app, page } = await launch()
  const result = await page.evaluate(async () => {
    const s = document.querySelector('#scroller')
    const frames = []
    let blank = 0, last = performance.now()
    const end = last + 8000
    while (last < end) {
      s.scrollTop += 60
      const now = await new Promise(requestAnimationFrame)
      frames.push(now - last); last = now
      const mid = s.getBoundingClientRect().top + s.clientHeight / 2
      const c = document.elementsFromPoint(innerWidth / 2, mid).find((e) => e.tagName === 'CANVAS')
      if (c && c.width === 300) blank++
    }
    frames.sort((a, b) => a - b)
    return { frames: frames.length, median: frames[frames.length >> 1], p99: frames[Math.floor(frames.length * 0.99)], max: frames.at(-1), blank }
  })
  console.log('scrolling 60 px a frame:', result, await page.textContent('#page'))
  await page.locator('#scroller').hover()
  for (let i = 0; i < 4; i++) { await page.keyboard.down('Control'); await page.mouse.wheel(0, -60); await page.keyboard.up('Control') }
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${shots}/4-zoomed.png` })
  console.log('after Ctrl+wheel:', await page.textContent('#zoom'), await page.textContent('#page'))
  await app.close()
}
if (smoke) {
  const { app, page } = await launch()
  await drag(page, 0.1, 0.31, 0.6, 0.31)
  const before = await app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy())
  await page.waitForTimeout(200)
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'Hello brave world')
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), before)
  await clickMarkup(app, 0)
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Edited')
  const closed = app.waitForEvent('close', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  assert.match(readFileSync(pdf, 'latin1'), /\(wp-[0-9a-f]{8}-0\)/)
  console.log('opened, copied, marked, saved and closed')
}
