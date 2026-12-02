import { useState } from 'react'
import { ipcErrorMessage } from '../../lib/format'
import type { K8sContextEntry } from './connectionForm'

/** Kubeconfig contexts the add-connection form can pick from: ~/.kube/config plus imported files. */
export function useK8sContexts(setError: (message: string) => void) {
  const [k8sContexts, setK8sContexts] = useState<K8sContextEntry[]>([])
  const [k8sLoading, setK8sLoading] = useState(false)
  const [k8sSelected, setK8sSelected] = useState<K8sContextEntry | null>(null)

  const loadDefaultK8sContexts = async () => {
    setK8sLoading(true)
    try {
      const ctxs = await window.api.k8s.contextsDetailed()
      setK8sContexts(prev => {
        const nonDefault = prev.filter(c => c.source !== 'default')
        return [...ctxs.map(c => ({ ...c, source: 'default' as const })), ...nonDefault]
      })
    } catch {
      // kubeconfig may not exist — silently leave list empty
    } finally {
      setK8sLoading(false)
    }
  }

  const handleImportFile = async (droppedPath?: string) => {
    const picked = droppedPath ?? await window.api.k8s.showFilePicker()
    if (!picked) return
    setK8sLoading(true)
    setError('')
    try {
      // Main copies the file into noxed's managed kubeconfig folder; the
      // saved connection references that stable copy, not e.g. ~/Downloads
      const { path, contexts } = await window.api.k8s.importKubeconfig(picked)
      setK8sContexts(prev => {
        const withoutThisFile = prev.filter(c => c.source !== path)
        return [...withoutThisFile, ...contexts.map(c => ({ ...c, source: path }))]
      })
    } catch (e: any) {
      setError(ipcErrorMessage(e, 'Failed to import kubeconfig file'))
    } finally {
      setK8sLoading(false)
    }
  }

  return { k8sContexts, k8sLoading, k8sSelected, setK8sSelected, loadDefaultK8sContexts, handleImportFile }
}
