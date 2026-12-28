// Keeps the package managers on the latest release:
//   node scripts/packages.mjs bump v1.2.3    rewrites the Scoop, Homebrew and winget files for that release
//   node scripts/packages.mjs winget v1.2.3  opens the pull request on microsoft/winget-pkgs from the fork
// Used by .github/workflows/packages.yml.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const REPO = 'Meanski/noxed'
const WINGET_UPSTREAM = 'microsoft/winget-pkgs'
const WINGET_FORK = 'Meanski/winget-pkgs'
const WINGET_PATH = 'manifests/m/Meanski/noxed'
const SCOOP = 'bucket/noxed.json'
const CASK = 'Casks/noxed.rb'
const WINGET_DIR = 'packaging/winget/Meanski.noxed'
const WINGET_INSTALLER = `${WINGET_DIR}/Meanski.noxed.installer.yaml`
const WINGET_LOCALE = `${WINGET_DIR}/Meanski.noxed.locale.en-US.yaml`
const WINGET_VERSION = `${WINGET_DIR}/Meanski.noxed.yaml`

async function github(path, { token, method = 'GET', body, allow404 = false } = {}) {
  const res = await fetch(`https://api.github.com/${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'noxed-packages',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  })
  if (allow404 && res.status === 404) return null
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

// A pattern that stops matching would leave an old version behind unnoticed,
// so every replacement must match exactly once.
function rewrite(file, replacements) {
  let text = readFileSync(file, 'utf8')
  for (const [pattern, value] of replacements) {
    const count = [...text.matchAll(new RegExp(pattern, 'gm'))].length
    if (count !== 1) throw new Error(`${file}: ${pattern} matches ${count} times, expected 1`)
    text = text.replace(new RegExp(pattern, 'm'), (_, before) => before + value)
  }
  writeFileSync(file, text)
}

function isOlder(version, than) {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number))
  const i = a.findIndex((part, n) => part !== b[n])
  return i !== -1 && a[i] < b[i]
}

async function bump(version) {
  const current = JSON.parse(readFileSync(SCOOP, 'utf8')).version
  if (isOlder(version, current)) throw new Error(`the packages are already on ${current}, newer than ${version}`)

  const release = await github(`repos/${REPO}/releases/tags/v${version}`, { token: process.env.GITHUB_TOKEN })
  const sha256 = (name) => {
    const digest = release.assets.find((a) => a.name === name)?.digest
    if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? '')) throw new Error(`release v${version} has no ${name} with a sha256`)
    return digest.slice('sha256:'.length)
  }
  const setup = `noxed.Setup.${version}.exe`
  const setupHash = sha256(setup)
  const setupUrl = `https://github.com/${REPO}/releases/download/v${version}/${setup}`

  rewrite(SCOOP, [
    ['^(    "version": ")[^"]+', version],
    ['^(            "url": "(?!.*\\$version))[^"]+', `${setupUrl}#/dl.7z`],
    ['^(            "hash": ")[^"]+', setupHash],
  ])
  rewrite(CASK, [
    ['^(  version ")[^"]+', version],
    ['^(  sha256 ")[^"]+', sha256(`noxed-${version}-arm64.dmg`)],
  ])
  rewrite(WINGET_INSTALLER, [
    ['^(PackageVersion: ).+$', version],
    ['^(ReleaseDate: ).+$', release.published_at.slice(0, 10)],
    ['^( +InstallerUrl: ).+$', setupUrl],
    ['^( +InstallerSha256: ).+$', setupHash.toUpperCase()],
  ])
  rewrite(WINGET_LOCALE, [
    ['^(PackageVersion: ).+$', version],
    ['^(ReleaseNotesUrl: ).+$', release.html_url],
  ])
  rewrite(WINGET_VERSION, [['^(PackageVersion: ).+$', version]])
  console.log(`Scoop, Homebrew and winget files are on ${version}`)
}

async function winget(version) {
  const token = process.env.WINGET_TOKEN
  if (!token) return console.log('::warning::No WINGET_TOKEN secret, so no winget pull request was opened')

  const read = (path) => github(`repos/${WINGET_UPSTREAM}/contents/${path}`, { token, allow404: true })
  if (!(await read(WINGET_PATH)))
    return console.log('::warning::noxed is not in winget yet (its first pull request must merge); run this workflow again after that')
  if (await read(`${WINGET_PATH}/${version}`)) return console.log(`winget already has ${version}`)

  const branch = `Meanski.noxed-${version}`
  const [owner] = WINGET_FORK.split('/')
  const open = await github(`repos/${WINGET_UPSTREAM}/pulls?state=open&head=${owner}:${branch}`, { token })
  if (open.length) return console.log(`Already open: ${open[0].html_url}`)

  const files = readdirSync(WINGET_DIR).map((name) => ({ name, content: readFileSync(`${WINGET_DIR}/${name}`, 'utf8') }))
  const stale = files.find((f) => !f.content.includes(`\nPackageVersion: ${version}\n`))
  if (stale) throw new Error(`${stale.name} is not on ${version}`)

  // Branches off the fork's own master, however old: the pull request only adds
  // files, and syncing the fork would need a token that can change workflows.
  const fork = `repos/${WINGET_FORK}/git`
  const base = (await github(`${fork}/ref/heads/master`, { token })).object.sha
  const tree = await github(`${fork}/trees`, {
    token,
    method: 'POST',
    body: {
      base_tree: (await github(`${fork}/commits/${base}`, { token })).tree.sha,
      tree: files.map((f) => ({ path: `${WINGET_PATH}/${version}/${f.name}`, mode: '100644', type: 'blob', content: f.content })),
    },
  })
  const title = `New version: Meanski.noxed version ${version}`
  const commit = await github(`${fork}/commits`, { token, method: 'POST', body: { message: title, tree: tree.sha, parents: [base] } })
  // A branch without an open pull request is left over from a failed run.
  if (await github(`${fork}/ref/heads/${branch}`, { token, allow404: true }))
    await github(`${fork}/refs/heads/${branch}`, { token, method: 'PATCH', body: { sha: commit.sha, force: true } })
  else await github(`${fork}/refs`, { token, method: 'POST', body: { ref: `refs/heads/${branch}`, sha: commit.sha } })

  const pr = await github(`repos/${WINGET_UPSTREAM}/pulls`, {
    token,
    method: 'POST',
    body: {
      title,
      head: `${owner}:${branch}`,
      base: 'master',
      body: `Updates Meanski.noxed to ${version}: https://github.com/${REPO}/releases/tag/v${version}\n\nOpened by noxed's release workflow, after \`winget validate\` and \`winget install\` passed on these manifests in CI.`,
    },
  })
  console.log(`Opened ${pr.html_url}`)
}

const [command, tag = ''] = process.argv.slice(2)
const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1]
const run = { bump, winget }[command]
if (!run || !version) throw new Error('usage: packages.mjs bump|winget vX.Y.Z')
await run(version)
