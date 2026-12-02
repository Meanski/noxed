import { useState, useEffect, useCallback, useRef } from 'react'
import { RefreshCw, Search, AlertTriangle, Clock } from 'lucide-react'
import PodLogsModal from './PodLogsModal'
import PodExecModal from './PodExecModal'
import ResourceDetailModal from './ResourceDetailModal'
import K8sSidebar from './K8sSidebar'
import ResourceTable from './ResourceTable'
import ScaleModal from './ScaleModal'
import DeleteModal from './DeleteModal'
import { connStateOf, fetchKind, kindTitle } from '../../lib/k8s'
import type {
  ResourceKind, PortForward, LogsTarget, ExecTarget, DetailTarget, ScaleTarget, DeleteTarget,
} from '../../lib/k8s'
import { useAppStore } from '../../store'

export default function K8sDashboard({ context, kubeconfigPath, tabId }: Readonly<{ context: string; kubeconfigPath?: string; tabId?: string }>) {
  const [namespaces, setNamespaces] = useState<string[]>([])
  const [namespace, setNamespace] = useState('default')
  const [kind, setKind] = useState<ResourceKind>('pods')
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date())
  const [filter, setFilter] = useState('')
  const [portForwards, setPortForwards] = useState<PortForward[]>([])

  // Stale-fetch guard: each fetch gets an ID; results from superseded fetches are discarded
  const fetchSeqRef = useRef(0)

  // Modals
  const [logsTarget, setLogsTarget] = useState<LogsTarget | null>(null)
  const [execTarget, setExecTarget] = useState<ExecTarget | null>(null)
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null)
  const [scaleTarget, setScaleTarget] = useState<ScaleTarget | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)

  useEffect(() => {
    window.api.k8s.namespaces(context, kubeconfigPath)
      .then((ns: string[]) => {
        setNamespaces(ns)
        if (ns.includes('default')) setNamespace('default')
        else if (ns.length > 0) setNamespace(ns[0])
      })
      .catch((err: any) => {
        setError(err?.message ?? 'Failed to load namespaces')
      })
  }, [context, kubeconfigPath])

  // Port forwards live in the main process; rehydrate so they survive tab remounts
  useEffect(() => {
    window.api.k8s.portForwardList()
      .then(list => setPortForwards(list.filter(pf => pf.context === context)))
      .catch((err: any) => {
        console.error('[k8s] port forward list failed:', err?.message ?? err)
      })
  }, [context])

  const refresh = useCallback(async () => {
    const seq = ++fetchSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const rows = await fetchKind(context, namespace, kind, kubeconfigPath)
      if (seq !== fetchSeqRef.current) return // stale — a newer fetch is already in flight
      setData(rows)
      setLastRefresh(new Date())
    } catch (err: any) {
      if (seq !== fetchSeqRef.current) return
      setError(err?.message ?? 'Failed to fetch resources')
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false)
    }
  }, [context, namespace, kind, kubeconfigPath])

  useEffect(() => { refresh() }, [refresh])
  useEffect(() => { const id = setInterval(refresh, 30_000); return () => clearInterval(id) }, [refresh])

  function switchKind(k: ResourceKind) {
    setData([])   // clear immediately so stale rows don't flash
    setKind(k)
    setFilter('')
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  async function handleDeletePod(name: string) {
    try {
      await window.api.k8s.deletePod(context, namespace, name, kubeconfigPath)
      setData(prev => prev.filter(r => r.name !== name))
    } catch (err: any) {
      setError(err?.message ?? 'Delete failed')
    }
    setDeleteTarget(null)
  }

  async function handleScale(name: string, replicas: number) {
    try {
      await window.api.k8s.scaleDeployment(context, namespace, name, replicas, kubeconfigPath)
      await refresh()
    } catch (err: any) {
      setError(err?.message ?? 'Scale failed')
    }
    setScaleTarget(null)
  }

  async function handleRestart(name: string) {
    try {
      await window.api.k8s.restartDeployment(context, namespace, name, kubeconfigPath)
      setTimeout(refresh, 2000)
    } catch (err: any) {
      setError(err?.message ?? 'Restart failed')
    }
  }

  async function handlePortForward(podName: string, targetPort: number) {
    try {
      const result = await window.api.k8s.portForwardStart(context, namespace, podName, targetPort, 0, kubeconfigPath)
      setPortForwards(prev => [...prev, { id: result.id, localPort: result.localPort, podName, targetPort }])
    } catch (err: any) {
      setError(err?.message ?? 'Port forward failed')
    }
  }

  async function handleServicePortForward(serviceName: string, servicePort: number) {
    try {
      const result = await window.api.k8s.servicePortForwardStart(context, namespace, serviceName, servicePort, 0, kubeconfigPath)
      setPortForwards(prev => [...prev, { id: result.id, localPort: result.localPort, podName: serviceName, targetPort: servicePort, service: serviceName }])
    } catch (err: any) {
      setError(err?.message ?? 'Port forward failed')
    }
  }

  async function stopPortForward(id: string) {
    await window.api.k8s.portForwardStop(id)
    setPortForwards(prev => prev.filter(pf => pf.id !== id))
  }

  // ── Filtered data ─────────────────────────────────────────────────────────

  const filtered = filter
    ? data.filter(r => r.name?.toLowerCase().includes(filter.toLowerCase()))
    : data

  const count = data.length
  const connState = connStateOf(error, loading, data.length === 0)

  // Keep the tab-bar dot honest: a failing cluster should not show as connected
  const updateTab = useAppStore(s => s.updateTab)
  useEffect(() => {
    if (tabId) updateTab(tabId, { status: error ? 'error' : 'connected' })
  }, [tabId, !!error, updateTab])

  return (
    <div className="h-full w-full flex flex-col overflow-hidden" style={{ background: 'var(--nox-bg)' }}>
      {/* Top bar */}
      <div
        className="h-11 flex items-center px-4 gap-3 flex-shrink-0"
        style={{ background: 'var(--nox-shell)', borderBottom: '1px solid var(--nox-border)' }}
      >
        <div
          className="flex items-center gap-1.5 flex-1 rounded-md px-2.5 py-1.5"
          style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)' }}
        >
          <Search className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--nox-text-3)' }} />
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder={`Filter ${kind}…`}
            className="flex-1 bg-transparent outline-none font-['Inter'] text-[12px]"
            style={{ color: 'var(--nox-text)' }}
          />
        </div>
        <button
          onClick={refresh}
          disabled={loading}
          className="p-1.5 rounded-md transition-colors disabled:opacity-40"
          style={{ color: 'var(--nox-text-2)' }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden min-h-0">
        <K8sSidebar
          context={context}
          connState={connState}
          namespace={namespace}
          namespaces={namespaces}
          onNamespaceChange={setNamespace}
          kind={kind}
          count={data.length}
          onSwitchKind={switchKind}
          portForwards={portForwards}
          onStopPortForward={stopPortForward}
        />

        {/* Main content */}
        <div className="flex-1 flex flex-col overflow-hidden min-h-0">
          <div
            className="flex items-center justify-between px-5 py-3.5 flex-shrink-0"
            style={{ borderBottom: '1px solid var(--nox-border)' }}
          >
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] font-semibold text-[16px]" style={{ color: 'var(--nox-text)' }}>
                {kindTitle(kind)}
              </h2>
              <p className="font-['Inter'] text-[12px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
                {kind === 'nodes' ? `${data.length} nodes` : `Namespace: ${namespace} · ${data.length} ${kind}`}
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {error ? (
              <ErrorBanner message={error} onRetry={refresh} />
            ) : (
              <ResourceTable
                kind={kind}
                rows={filtered}
                loading={loading}
                namespace={namespace}
                onLogs={t => setLogsTarget(t)}
                onExec={t => setExecTarget(t)}
                onDetail={t => setDetailTarget(t)}
                onScale={t => setScaleTarget(t)}
                onDelete={t => setDeleteTarget(t)}
                onRestart={handleRestart}
                onPortForward={handlePortForward}
                onServicePortForward={handleServicePortForward}
              />
            )}
          </div>
        </div>
      </div>

      {/* Status bar */}
      <div
        className="h-7 flex items-center px-4 gap-4 flex-shrink-0"
        style={{ background: 'var(--nox-shell)', borderTop: '1px solid var(--nox-border)' }}
      >
        <div className="flex items-center gap-1.5">
          <div className="w-1.5 h-1.5 rounded-full" style={{ background: connState.color }} />
          <span className="font-['Inter'] text-[10.5px]" style={{ color: 'var(--nox-text-2)' }}>{connState.label}</span>
        </div>
        <span style={{ color: 'var(--nox-border)' }}>|</span>
        <span className="font-['Inter'] text-[10.5px] truncate" style={{ color: 'var(--nox-text-2)' }}>
          {context}
        </span>
        <span style={{ color: 'var(--nox-border)' }}>|</span>
        <span className="font-['Inter'] text-[10.5px]" style={{ color: 'var(--nox-text-2)' }}>
          {count} {kind}
        </span>
        {portForwards.length > 0 && (
          <>
            <span style={{ color: 'var(--nox-border)' }}>|</span>
            <span className="font-['Inter'] text-[10.5px]" style={{ color: '#8B5CF6' }}>
              {portForwards.length} port forward{portForwards.length > 1 ? 's' : ''} active
            </span>
          </>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Clock className="w-3 h-3" style={{ color: 'var(--nox-text-3)' }} />
          <span className="font-['Inter'] text-[10.5px]" style={{ color: 'var(--nox-text-3)' }}>
            {formatTime(lastRefresh)}
          </span>
        </div>
      </div>

      {/* Modals */}
      {logsTarget && (
        <PodLogsModal
          context={context}
          namespace={namespace}
          pod={logsTarget.pod}
          containers={logsTarget.containers}
          kubeconfigPath={kubeconfigPath}
          onClose={() => setLogsTarget(null)}
        />
      )}
      {execTarget && (
        <PodExecModal
          context={context}
          namespace={namespace}
          pod={execTarget.pod}
          containers={execTarget.containers}
          kubeconfigPath={kubeconfigPath}
          onClose={() => setExecTarget(null)}
        />
      )}
      {detailTarget && (
        <ResourceDetailModal
          context={context}
          namespace={namespace}
          kind={detailTarget.kind}
          name={detailTarget.name}
          kubeconfigPath={kubeconfigPath}
          onClose={() => setDetailTarget(null)}
        />
      )}
      {scaleTarget && (
        <ScaleModal
          name={scaleTarget.name}
          current={scaleTarget.current}
          onConfirm={r => handleScale(scaleTarget.name, r)}
          onClose={() => setScaleTarget(null)}
        />
      )}
      {deleteTarget && (
        <DeleteModal
          kind={deleteTarget.kind}
          name={deleteTarget.name}
          onConfirm={() => {
            if (deleteTarget.kind === 'pods') handleDeletePod(deleteTarget.name)
            else setDeleteTarget(null)
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function ErrorBanner({ message, onRetry }: Readonly<{ message: string; onRetry: () => void }>) {
  return (
    <div className="m-5 rounded-md p-4 flex items-start gap-3" style={{ background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.25)' }}>
      <AlertTriangle className="w-4 h-4 text-[#EF4444] flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="font-['Inter'] text-[13px] font-medium text-[#EF4444] mb-1">Cluster request failed</p>
        <p className="font-['Inter'] text-[12px] leading-relaxed" style={{ color: 'var(--nox-text-2)' }}>{message}</p>
      </div>
      <button onClick={onRetry}
        className="flex-shrink-0 px-3 py-1.5 rounded-md font-['Inter'] text-[12px] font-medium text-[#EF4444] transition-colors"
        style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)' }}
        onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(239,68,68,0.2)' }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(239,68,68,0.1)' }}>
        Retry
      </button>
    </div>
  )
}
