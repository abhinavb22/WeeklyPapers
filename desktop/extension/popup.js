import { appLink, readPage } from './page.js'

const { scripting, storage, tabs } = chrome
const show = (id) => document.getElementById(id)

/** A link that was right-clicked, or the page in front. */
async function chosen() {
  const { link } = await storage.session.get('link')
  if (link) {
    await storage.session.remove('link')
    return appLink(link)
  }
  const [tab] = await tabs.query({ active: true, currentWindow: true })
  if (!/^https?:/.test(tab?.url ?? '')) return undefined
  // The browser's PDF viewer and its own store can't be read; the address may do.
  const page = await scripting.executeScript({ target: { tabId: tab.id }, func: readPage }).then(([frame]) => frame?.result, () => undefined)
  return appLink(tab.url, page ?? { title: tab.title })
}

const link = await chosen()
if (link) {
  show('message').textContent = 'Sending to Weekly Papers…'
  show('again').href = link
  setTimeout(() => { show('hint').hidden = false }, 1500)
  location.href = link
} else {
  show('message').textContent = 'Open a paper’s page first, then click this button.'
}
