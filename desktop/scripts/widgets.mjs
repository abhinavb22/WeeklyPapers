// electron-builder's afterPack step on a Mac: builds the Swift app's widgets and the helper that feeds them, and puts both into
// the app before it's signed. They share storage, which macOS only allows between things signed by the same team, so without its
// certificate (as on GitHub) the app is made without widgets.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const TEAM = '2535BCAZHN'
const APP = 'com.weeklypapers.desktop'
const ROOT = join(import.meta.dirname, '../..'), HERE = join(ROOT, 'desktop/widget')
const ARCHITECTURES = { 1: 'x86_64', 3: 'arm64' }

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 })

/** The certificate's fingerprint. Its name has the person's id, not the team's. */
function certificate() {
  const found = [...run('security', ['find-identity', '-v', '-p', 'codesigning']).matchAll(/\) ([0-9A-F]{40}) "((?:Developer ID Application|Apple Development): .*)"/g)]
  const ours = found.filter(([, , name]) => run('sh', ['-c', 'security find-certificate -c "$1" -p | openssl x509 -noout -subject', 'sh', name]).includes(`OU=${TEAM}`))
  return (ours.find(([, , name]) => name.startsWith('Developer ID')) ?? ours[0])?.[1]
}

export default async function addWidgets({ electronPlatformName, appOutDir, arch, packager }) {
  if (electronPlatformName !== 'darwin') return
  const identity = process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false' ? undefined : certificate()
  if (!identity) return console.log(`  • no certificate of team ${TEAM}, so the app has no widgets`)

  const contents = join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents')
  const build = join(ROOT, 'desktop/dist/widget-build')
  const { version } = packager.appInfo, architecture = ARCHITECTURES[arch]
  mkdirSync(build, { recursive: true })
  // Through Xcode, as buttons and the label choice need what it makes from the App Intents.
  const widget = () => run('xcodebuild', ['-project', join(ROOT, 'WeeklyPapers.xcodeproj'), '-target', 'WeeklyPapersWidget', '-configuration', 'Release', '-sdk', 'macosx', `ARCHS=${architecture}`,
    `SYMROOT=${build}`, `OBJROOT=${join(build, 'intermediate')}`, `PRODUCT_BUNDLE_IDENTIFIER=${APP}.widget`, 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=WEEKLY_PAPERS_DESKTOP',
    `MARKETING_VERSION=${version}`, 'CODE_SIGNING_ALLOWED=NO', 'build'])
  try { widget() } catch (e) { throw new Error(`The widgets didn’t build:\n${String(e.stdout).split('\n').filter((l) => /error/i.test(l)).join('\n')}`) }
  const appex = join(contents, 'PlugIns/WeeklyPapersWidget.appex')
  mkdirSync(join(contents, 'PlugIns'), { recursive: true })
  cpSync(join(build, 'Release/WeeklyPapersWidget.appex'), appex, { recursive: true, verbatimSymlinks: true })

  const helper = join(contents, 'MacOS/weekly-papers-widgets')
  run('swiftc', ['-O', '-swift-version', '5', '-target', `${architecture}-apple-macos26.0`, '-D', 'WEEKLY_PAPERS_DESKTOP', '-o', helper,
    join(HERE, 'main.swift'), ...['Shared/Shared.swift', 'Shared/ReadingList.swift', 'App/Summarizer.swift'].map((f) => join(ROOT, f))])

  const reload = join(contents, 'Resources/widgets.node'), object = join(build, 'reload.o')
  run('clang', ['-c', '-O2', '-target', `${architecture}-apple-macos13.0`, '-o', object, join(HERE, 'reload.c')])
  run('swiftc', ['-O', '-swift-version', '5', '-parse-as-library', '-emit-library', '-module-name', 'WidgetReload', '-target', `${architecture}-apple-macos13.0`, '-Xlinker', '-undefined', '-Xlinker', 'dynamic_lookup',
    '-o', reload, join(HERE, 'reload.swift'), object])

  const sign = (path, id, entitlements) => run('codesign', ['--force', '--options', 'runtime', '--timestamp=none', '--sign', identity, '--identifier', id, '--entitlements', join(HERE, entitlements), path])
  run('codesign', ['--force', '--options', 'runtime', '--timestamp=none', '--sign', identity, reload])
  sign(appex, `${APP}.widget`, 'widget.entitlements')
  sign(helper, APP, 'helper.entitlements')
  console.log('  • added the widgets')
}
