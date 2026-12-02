import { ipcMain, dialog, BrowserWindow } from 'electron'
import * as k8s from '@kubernetes/client-node'
import { copyFileSync, mkdirSync, statSync } from 'node:fs'
import { join, basename, resolve as resolvePath } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { isAllowedKubeconfigPath, registerAllowedKubeconfigDir } from './security'
import { ValidationError, toMessage } from './errors'
import { MAX_KUBECONFIG_IMPORT_BYTES, managedKubeconfigDir, loadKubeConfig, contextsWithServer } from './k8sConfig'
import { registerK8sResourceHandlers } from './k8sResources'
import { registerK8sStreamHandlers } from './k8sStreams'

export { disposeK8sSessionsForSender } from './k8sSessions'

export function registerK8sHandlers(): void {
  registerAllowedKubeconfigDir(managedKubeconfigDir())

  ipcMain.handle('k8s:contexts', () => loadKubeConfig().getContexts().map(c => c.name))

  ipcMain.handle('k8s:contextsDetailed', () => contextsWithServer(loadKubeConfig()))

  // Imports a kubeconfig from anywhere in the user's home: validates that it
  // really parses as a kubeconfig, then copy it into the app's managed folder
  // so the saved connection keeps working when the original moves (Downloads).
  ipcMain.handle('k8s:importKubeconfig', (_e, rawPath: unknown) => {
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0') || rawPath.length > 4096) {
      throw new ValidationError('Invalid kubeconfig path')
    }
    const src = resolvePath(rawPath.replace(/^~/, homedir()))
    const home = homedir()
    if (src !== home && !src.startsWith(`${home}/`)) {
      throw new ValidationError('Kubeconfig must be inside your home directory')
    }

    let size: number
    try {
      const stat = statSync(src)
      if (!stat.isFile()) throw new ValidationError('Path is not a regular file')
      size = stat.size
    } catch (err) {
      if (err instanceof ValidationError) throw err
      throw new ValidationError('File does not exist or is not accessible')
    }
    if (size > MAX_KUBECONFIG_IMPORT_BYTES) {
      throw new ValidationError(`Kubeconfig is too large (max ${MAX_KUBECONFIG_IMPORT_BYTES / 1024 / 1024}MB)`)
    }

    const kc = new k8s.KubeConfig()
    try {
      kc.loadFromFile(src)
    } catch (err) {
      throw new ValidationError(`Not a valid kubeconfig: ${toMessage(err)}`)
    }
    if (kc.getContexts().length === 0) {
      throw new ValidationError('Kubeconfig contains no contexts')
    }

    // Files already inside an allowed directory are referenced in place
    const allowed = isAllowedKubeconfigPath(src)
    if (allowed.ok) {
      return { path: allowed.resolved, contexts: contextsWithServer(kc) }
    }

    const dir = managedKubeconfigDir()
    mkdirSync(dir, { recursive: true })
    const suffix = createHash('sha256').update(src).digest('hex').slice(0, 8)
    const safeName = basename(src).replace(/[^a-zA-Z0-9._-]/g, '_')
    const dest = join(dir, `${safeName}-${suffix}`)
    copyFileSync(src, dest)
    return { path: dest, contexts: contextsWithServer(kc) }
  })

  ipcMain.handle('k8s:showFilePicker', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new ValidationError('No active window')
    const result = await dialog.showOpenDialog(win, {
      title: 'Select kubeconfig file',
      properties: ['openFile'],
    })
    return result.canceled ? null : result.filePaths[0]
  })

  registerK8sResourceHandlers()
  registerK8sStreamHandlers()
}
