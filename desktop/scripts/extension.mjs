// Packs the browser extension for the Chrome Web Store (also Edge's) and for Firefox: npm run extension
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..'), out = join(root, 'dist/extension')
const manifest = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8'))
const { minimum_chrome_version: _, ...shared } = manifest
const manifests = {
  chrome: manifest,
  firefox: {
    ...shared,
    background: { scripts: [manifest.background.service_worker] },   // it has no service workers for extensions
    browser_specific_settings: { gecko: { id: 'add@weeklypapers.app', strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } } },
  },
}
rmSync(out, { recursive: true, force: true })
for (const [browser, contents] of Object.entries(manifests)) {
  const folder = join(out, browser)
  mkdirSync(folder, { recursive: true })
  cpSync(join(root, 'extension'), folder, { recursive: true, filter: (path) => !path.endsWith('.DS_Store') })
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(contents, null, 2) + '\n')
  execFileSync('zip', ['-qrX', `../add-to-weekly-papers-${browser}-${manifest.version}.zip`, '.'], { cwd: folder })
}
console.log(`Packed in ${out}`)
