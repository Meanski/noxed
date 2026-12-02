// electron-builder's custom Windows signer (win.sign in electron-builder.yml).
// It's called for every file electron-builder signs: noxed.exe, the bundled
// .exe helpers, the uninstaller and the installer, before latest.yml is
// written, so the updater's hashes match the signed installer.
//
// Signing uses the Certum Open Source Code Signing certificate held in
// Certum's SimplySign cloud, through ssign (github.com/Le-Syl21/ssign, MIT).
// The release workflow downloads ssign, checks its hash and puts its path in
// SSIGN_EXE; the SimplySign account comes from CERTUM_EMAIL and CERTUM_OTP
// (the authenticator seed). ssign reads those from the environment, so they
// never appear on a command line.
//
// With NOXED_SIGN=true (the release workflow) a file that doesn't end up
// validly signed, timestamped and by the expected certificate fails the
// build. Without it (local builds) nothing is signed.

const { execFileSync } = require('node:child_process')
const { copyFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

// The certificate every file must be signed with (SHA-1 thumbprint). Renewing
// the certificate means updating this and the release workflow's check.
const THUMBPRINT = 'DA2740E54A26C220E04E264FEEAAED40F8E13DD1'
const ATTEMPTS = 3

function signature(file) {
  // The path goes in through the environment, not the script text.
  const script =
    '$s = Get-AuthenticodeSignature -LiteralPath $env:SIGN_FILE; ' +
    '[pscustomobject]@{ status = "$($s.Status)"; thumbprint = $s.SignerCertificate.Thumbprint; ' +
    'timestamped = [bool]$s.TimeStamperCertificate } | ConvertTo-Json -Compress'
  // PowerShell 7 (pwsh) first: started from a pwsh CI step, Windows PowerShell
  // 5 inherits pwsh's PSModulePath and can't load Get-AuthenticodeSignature.
  const env = { ...process.env, SIGN_FILE: file }
  let out
  try {
    out = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { env, encoding: 'utf8' })
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    const legacy = 'Import-Module Microsoft.PowerShell.Security; ' + script
    out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', legacy], { env, encoding: 'utf8' })
  }
  return JSON.parse(out)
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function signFile(file) {
  // ssign wants a PE file it recognises by extension; NSIS hands over the
  // uninstaller as a temporary file, so anything else is signed as an .exe copy.
  const ext = path.extname(file).toLowerCase()
  const work = ext === '.exe' || ext === '.dll' ? file : path.join(tmpdir(), `sign-${randomUUID()}.exe`)
  // Already-signed files keep their signature: bundled third-party binaries
  // (node-pty's OpenConsole.exe is signed by Microsoft) and files electron-builder
  // hands over twice. ssign refuses to sign them again anyway.
  const existing = signature(file)
  if (existing.status === 'Valid') {
    console.log(`left ${path.basename(file)} with its existing signature (${existing.thumbprint})`)
    return
  }
  if (work !== file) copyFileSync(file, work)
  try {
    for (let attempt = 1; ; attempt++) {
      let failure = null
      // A retry after a sign that went through but didn't verify would make
      // ssign refuse the file ("already has a signature"); check it first.
      const before = attempt > 1 ? signature(work) : null
      if (!before || before.status !== 'Valid') {
        try {
          execFileSync(process.env.SSIGN_EXE, [work], { stdio: 'inherit' })
        } catch (err) {
          failure = err.message
        }
      }
      const sig = signature(work)
      if (!failure && sig.status === 'Valid' && sig.timestamped) {
        if (sig.thumbprint !== THUMBPRINT) {
          throw new Error(`${file} was signed with certificate ${sig.thumbprint}, expected ${THUMBPRINT}`)
        }
        break
      }
      if (attempt >= ATTEMPTS) {
        throw new Error(`signing ${file} failed: ${failure ?? 'ssign exited 0'}, signature ${sig.status}${sig.timestamped ? '' : ', no timestamp'}`)
      }
      // ssign keeps its login for 20 minutes, but Certum may refuse a one-time
      // code used moments before; wait for the next one.
      console.warn(`signing ${file} didn't take (signature ${sig.status}); trying again with a new code`)
      sleep(31_000)
    }
    if (work !== file) copyFileSync(work, file)
  } finally {
    if (work !== file) rmSync(work, { force: true })
  }
  console.log(`signed ${path.basename(file)} with certificate ${THUMBPRINT}`)
}

// electron-builder signs some files four at a time; ssign shares one login
// between runs, so signings go one after another.
let queue = Promise.resolve()

exports.default = async function sign(configuration) {
  if (process.env.NOXED_SIGN !== 'true') return
  for (const name of ['SSIGN_EXE', 'CERTUM_EMAIL', 'CERTUM_OTP']) {
    if (!process.env[name]) throw new Error(`${name} is not set; Windows signing needs it (see build/sign-windows.js)`)
  }
  const run = queue.then(() => signFile(configuration.path))
  queue = run.catch(() => {})
  return run
}
