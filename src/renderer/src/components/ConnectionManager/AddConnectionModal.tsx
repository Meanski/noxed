import { useState, useEffect } from 'react'
import {
  X, Terminal, FolderOpen, Database, Boxes, Check, ArrowRight,
  ArrowLeft, Wifi, Layers, Monitor, FileCode2, RefreshCw, ChevronRight,
} from 'lucide-react'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import { readPrivateKey } from '../../lib/sshCredentials'
import { rdpSupported } from '../../lib/platform'
import SshFields, { PasswordInput } from './SshFields'
import { FormField, FormInput, storedPasswordPlaceholder } from './FormControls'
import DatabaseFields, { defaultDatabasePort } from './DatabaseFields'
import SshOptions from './SshOptions'
import SshHostPicker, { reachableThroughSsh } from './SshHostPicker'
import { fromRecordOutputChoice, toRecordOutputChoice, type RecordOutputChoice } from './recordOutputChoice'

interface K8sContextEntry {
  name: string
  server: string
  source: string  // 'default' or a kubeconfig file path
}

type ConnectionType = 'ssh' | 'sftp' | 'database' | 'kubernetes' | 'redis' | 'rdp'
type Step = 'type' | 'config'

interface Props {
  onClose: () => void
}

const COLORS = ['#3B5CCC', '#8B5CF6', '#10B981', '#F59E0B', '#EC4899', '#EF4444']

const TYPE_OPTIONS: { type: ConnectionType; label: string; icon: any; desc: string; color: string }[] = [
  { type: 'ssh', label: 'SSH Server', icon: Terminal, desc: 'Secure shell access to remote servers', color: '#3B5CCC' },
  { type: 'sftp', label: 'SFTP Server', icon: FolderOpen, desc: 'File transfer over SSH connection', color: '#EC4899' },
  { type: 'database', label: 'Database', icon: Database, desc: 'Direct TCP connection to SQL databases', color: '#10B981' },
  { type: 'kubernetes', label: 'Kubernetes', icon: Boxes, desc: 'Cluster management with Helm & metrics', color: '#8B5CF6' },
  { type: 'redis', label: 'Redis', icon: Layers, desc: 'Key-value store browser and CLI', color: '#DC382D' },
  { type: 'rdp', label: 'Remote Desktop', icon: Monitor, desc: 'Graphical Windows desktop over RDP', color: '#06B6D4' },
]

function validateDatabaseFields(form: Readonly<{ dbType: string; filePath: string; username: string; databaseName: string }>): string | null {
  if (form.dbType === 'sqlite') return form.filePath.trim() ? null : 'Choose a database file'
  // MongoDB may have no login, and picks a database after connecting.
  if (form.dbType === 'mongodb') return null
  if (!form.username.trim()) return 'Username is required'
  if (!form.databaseName.trim()) return 'Database name is required'
  return null
}

function validateRedisDb(raw: string): string | null {
  const db = Number.parseInt(raw)
  return Number.isInteger(db) && db >= 0 && db <= 15 ? null : 'DB index must be 0–15'
}

export default function AddConnectionModal({ onClose }: Props) {
  const { addSession, sessions, editingConnectionId, setEditingConnectionId, pendingConnectionGroup, setPendingConnectionGroup } = useAppStore()
  const [step, setStep] = useState<Step>('type')
  const [selectedType, setSelectedType] = useState<ConnectionType>('ssh')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null)
  const [error, setError] = useState('')

  // Kubernetes-specific state
  const [k8sContexts, setK8sContexts] = useState<K8sContextEntry[]>([])
  const [k8sLoading, setK8sLoading] = useState(false)
  const [k8sSelected, setK8sSelected] = useState<K8sContextEntry | null>(null)

  const editingSession = editingConnectionId
    ? sessions.find(s => s.id === editingConnectionId)
    : null

  const [passwordDirty, setPasswordDirty] = useState(false)

  const [form, setForm] = useState({
    label: '',
    host: '',
    port: '22',
    username: '',
    authType: 'password' as 'password' | 'key' | 'agent',
    password: '',
    keyPath: '',
    jumpHostId: '',
    sshHostId: '',
    group: pendingConnectionGroup ?? '',
    color: COLORS[0],
    tags: '',
    pollingEnabled: false,
    pollingIntervalSeconds: '60',
    connectOnStart: false,
    agentForward: false,
    recordOutput: 'default' as RecordOutputChoice,
    dbType: 'postgresql',
    filePath: '',
    databaseName: '',
    sslMode: 'disable',
    redisDb: '0',
    authSource: '',
    mongoSrv: false,
    showPassword: false,
  })

  useEffect(() => {
    if (editingSession) {
      const type = (editingSession.type as ConnectionType) ?? 'ssh'
      setSelectedType(type)
      setStep('config')
      setForm(f => ({
        ...f,
        label: editingSession.label ?? '',
        host: editingSession.host ?? '',
        port: String(editingSession.port ?? 22),
        username: editingSession.username ?? '',
        authType: editingSession.authType ?? 'password',
        password: editingSession.password ?? '',
        keyPath: editingSession.keyPath ?? '',
        jumpHostId: editingSession.jumpHostId ?? '',
        sshHostId: editingSession.sshHostId ?? '',
        group: editingSession.group ?? '',
        color: editingSession.color ?? COLORS[0],
        tags: (editingSession.tags ?? []).join(', '),
        pollingEnabled: editingSession.pollingEnabled ?? false,
        pollingIntervalSeconds: String(editingSession.pollingIntervalSeconds ?? 60),
        connectOnStart: editingSession.connectOnStart ?? false,
        agentForward: editingSession.agentForward ?? false,
        recordOutput: toRecordOutputChoice(editingSession.recordOutput),
        dbType: editingSession.dbType ?? 'postgresql',
        filePath: editingSession.filePath ?? '',
        databaseName: editingSession.databaseName ?? '',
        sslMode: editingSession.sslMode ?? 'disable',
        redisDb: String(editingSession.redisDb ?? 0),
        authSource: editingSession.authSource ?? '',
        mongoSrv: editingSession.mongoSrv ?? false,
      }))
      if (type === 'kubernetes') {
        loadDefaultK8sContexts().then(() => {
          if (editingSession.contextName) {
            setK8sSelected({
              name: editingSession.contextName,
              server: '',
              source: editingSession.kubeconfigPath ?? 'default',
            })
          }
        })
      }
    }
  }, [editingConnectionId])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const handleClose = () => {
    setEditingConnectionId(null)
    setPendingConnectionGroup(null)
    onClose()
  }

  const set = (field: string, value: any) => {
    setError('')
    setTestResult(null)
    if (field === 'password') setPasswordDirty(true)
    setForm(f => {
      // Switching engines moves an untouched default port along with it
      // (5432 → 1433 for SQL Server), but never overrides a port you typed.
      if (field === 'dbType' && (f.port === '' || f.port === defaultDatabasePort(f.dbType))) {
        return { ...f, dbType: value, port: defaultDatabasePort(value) }
      }
      return { ...f, [field]: value }
    })
  }

  const getDefaultPort = (type: ConnectionType) => {
    switch (type) {
      case 'ssh': return '22'
      case 'sftp': return '22'
      case 'database': return defaultDatabasePort(form.dbType)
      case 'redis': return '6379'
      case 'rdp': return '3389'
      default: return '443'
    }
  }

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

  const handleTypeSelect = (type: ConnectionType) => {
    setSelectedType(type)
    set('port', getDefaultPort(type))
    if (type === 'rdp') {
      set('authType', 'password')
    }
    if (type === 'kubernetes' && k8sContexts.length === 0) {
      loadDefaultK8sContexts()
    }
  }

  const isSqlite = selectedType === 'database' && form.dbType === 'sqlite'
  const isMongo = selectedType === 'database' && form.dbType === 'mongodb'
  const sshHostId = reachableThroughSsh(selectedType, form.dbType) && form.sshHostId ? form.sshHostId : undefined

  const mongoTarget = (host: string, port: number, password: string | undefined) => ({
    host,
    port,
    username: form.username.trim() || undefined,
    password,
    authSource: form.authSource.trim() || undefined,
    srv: form.mongoSrv,
    tls: form.sslMode !== 'disable',
    sshHostId,
  })

  const parsedPort = (): number => {
    const raw = form.port.trim()
    if (!raw) return Number.parseInt(getDefaultPort(selectedType))
    return Number.parseInt(raw)
  }

  // One source of truth for "is this form submittable" — Test and Save must
  // never disagree about what a valid connection looks like.
  const validateTypeFields = (): string | null => {
    switch (selectedType) {
      case 'ssh':
      case 'sftp':
        if (!form.username.trim()) return 'Username is required'
        if (form.authType === 'key' && !form.keyPath.trim()) return 'Private key path is required'
        return null
      case 'database':
        return validateDatabaseFields(form)
      case 'redis':
        return validateRedisDb(form.redisDb)
      case 'rdp':
        return form.username.trim() ? null : 'Username is required'
      default:
        return null
    }
  }

  const validateConfigForm = (): string | null => {
    if (selectedType === 'kubernetes') {
      return k8sSelected ? null : 'Select a context to continue'
    }
    // SQLite is a local file: no host or port to check.
    if (isSqlite) return validateTypeFields()
    if (!form.host.trim()) return 'Host is required'
    const port = parsedPort()
    if (!Number.isInteger(port) || port < 1 || port > 65535) return 'Port must be between 1 and 65535'
    return validateTypeFields()
  }

  // When editing without retyping the password, fall back to the stored one
  // so Test Connection exercises the credentials that will actually be used.
  const effectivePassword = async (): Promise<string | undefined> => {
    if (form.password) return form.password
    if (editingConnectionId && editingSession?.hasPassword && !passwordDirty) {
      try {
        const creds = await window.api.sessions.getCredentials(editingConnectionId)
        return creds.password
      } catch (err: any) {
        // Locked app or missing keychain entry — test proceeds without a password
        console.error('[connections] stored credential unavailable:', err?.message ?? err)
      }
    }
    return undefined
  }

  // Opens and closes the connection the form describes, throwing if it fails.
  const probeSsh = async (host: string, port: number, password: string | undefined) => {
    const target = {
      host,
      port,
      username: form.username.trim(),
      password: form.authType === 'password' ? password : undefined,
      privateKey: form.authType === 'key' ? await readPrivateKey(form.keyPath.trim()) : undefined,
      jumpHostId: form.jumpHostId || undefined,
    }
    if (selectedType === 'ssh') {
      await window.api.ssh.disconnect(await window.api.ssh.connect(target))
    } else {
      await window.api.sftp.disconnect(await window.api.sftp.connect(target))
    }
  }

  const probeDatabase = async (host: string, port: number, password: string | undefined) => {
    if (isMongo) {
      await window.api.mongo.disconnect(await window.api.mongo.connect(mongoTarget(host, port, password)))
      return
    }
    const id = await window.api.database.connect(isSqlite ? { dbType: 'sqlite', filePath: form.filePath.trim() } : {
      dbType: form.dbType,
      host,
      port,
      username: form.username.trim(),
      password,
      database: form.databaseName.trim(),
      ssl: form.sslMode,
      sshHostId,
    })
    await window.api.database.disconnect(id)
  }

  const probeConnection = async (host: string, port: number, password: string | undefined) => {
    if (selectedType === 'ssh' || selectedType === 'sftp') return probeSsh(host, port, password)
    if (selectedType === 'database') return probeDatabase(host, port, password)
    if (selectedType === 'redis') {
      await window.api.redis.disconnect(await window.api.redis.connect({ host, port, password, db: Number.parseInt(form.redisDb), sshHostId }))
    }
  }

  const handleTest = async () => {
    const invalid = validateConfigForm()
    if (invalid) {
      setTestResult(null)
      setError(invalid)
      return
    }

    setTesting(true)
    setTestResult(null)
    setError('')
    const host = form.host.trim()
    const port = parsedPort()

    try {
      const password = await effectivePassword()

      await probeConnection(host, port, password)

      setTestResult('success')
    } catch (err: any) {
      setTestResult('error')
      setError(ipcErrorMessage(err, 'Connection failed'))
    } finally {
      setTesting(false)
    }
  }

  const parsedTags = (): string[] =>
    form.tags ? form.tags.split(',').map((t: string) => t.trim()).filter(Boolean) : []

  const k8sSessionData = (): any => ({
    type: 'kubernetes',
    label: form.label.trim() || k8sSelected!.name,
    host: k8sSelected!.server || k8sSelected!.name,
    port: 0,
    username: '',
    authType: 'password',
    color: form.color,
    tags: parsedTags(),
    contextName: k8sSelected!.name,
    kubeconfigPath: k8sSelected!.source !== 'default' ? k8sSelected!.source : undefined,
  })

  const sessionData = (): any => {
    const includePassword = !editingConnectionId || passwordDirty
    const forSsh = <T,>(value: T) => (selectedType === 'ssh' ? value : undefined)
    const forDb = <T,>(value: T) => (selectedType === 'database' ? value : undefined)
    return {
      type: selectedType,
      label: form.label.trim() || undefined,
      // A SQLite session shows its file name where others show a host.
      host: isSqlite ? fileName(form.filePath.trim()) : form.host.trim(),
      port: isSqlite ? 0 : parsedPort(),
      filePath: isSqlite ? form.filePath.trim() : undefined,
      username: form.username.trim() || undefined,
      authType: form.authType,
      password: includePassword && form.authType === 'password' ? form.password : undefined,
      keyPath: form.authType === 'key' ? form.keyPath.trim() : undefined,
      jumpHostId: (selectedType === 'ssh' || selectedType === 'sftp') && form.jumpHostId ? form.jumpHostId : undefined,
      sshHostId,
      group: form.group || undefined,
      color: form.color,
      tags: parsedTags(),
      pollingEnabled: forSsh(form.pollingEnabled),
      pollingIntervalSeconds: forSsh(Number.parseInt(form.pollingIntervalSeconds)),
      connectOnStart: forSsh(form.connectOnStart),
      agentForward: forSsh(form.agentForward),
      recordOutput: forSsh(fromRecordOutputChoice(form.recordOutput)),
      dbType: forDb(form.dbType),
      databaseName: forDb(form.databaseName),
      sslMode: forDb(form.sslMode),
      authSource: isMongo && form.authSource.trim() ? form.authSource.trim() : undefined,
      mongoSrv: isMongo ? form.mongoSrv : undefined,
      redisDb: selectedType === 'redis' ? Number.parseInt(form.redisDb) : undefined,
    }
  }

  const persistSession = async (data: any) => {
    if (editingConnectionId) {
      const updated = await window.api.sessions.update(editingConnectionId, data)
      useAppStore.getState().updateSession(editingConnectionId, updated)
    } else {
      const session = await window.api.sessions.create(data)
      addSession(session)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()

    const invalid = validateConfigForm()
    if (invalid) {
      setTestResult(null)
      return setError(invalid)
    }

    setSaving(true)
    try {
      await persistSession(selectedType === 'kubernetes' ? k8sSessionData() : sessionData())
      handleClose()
    } catch (err: any) {
      setTestResult(null)
      setError(ipcErrorMessage(err, 'Failed to save'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onClick={e => { if (e.target === e.currentTarget) handleClose() }}
      onKeyDown={e => { if (e.key === 'Escape') handleClose() }}
    >
      <div
        className="rounded-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
        style={{
          background: 'var(--nox-shell)',
          border: '1px solid var(--nox-border)',
          boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
        }}
      >
        {/* Modal header */}
        <div className="px-6 py-4 flex-shrink-0" style={{ borderBottom: '1px solid var(--nox-border)' }}>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] font-semibold text-[17px]" style={{ color: 'var(--nox-text)' }}>
                {editingConnectionId ? 'Edit Connection' : 'Add New Connection'}
              </h2>
              <p className="font-['Inter'] text-[12px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
                {step === 'type' ? 'Choose a connection type to get started' : 'Step 2 — Enter connection details'}
              </p>
            </div>
            <button
              onClick={handleClose}
              className="p-1.5 rounded-md transition-colors"
              style={{ color: 'var(--nox-text-2)' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--nox-hover)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Stepper */}
          <div className="flex items-center gap-3 mt-4">
            {['Type', 'Configure', 'Save'].map((label, i) => {
              const active = (step === 'type' && i === 0) || (step === 'config' && i >= 1)
              const done = (step === 'config' && i === 0)
              return (
                <div key={label} className="flex items-center gap-2">
                  {i > 0 && (
                    <div
                      className="flex-1 h-[2px] w-12"
                      style={{ background: done || (step === 'config' && i === 1) ? '#3B5CCC' : 'var(--nox-border)' }}
                    />
                  )}
                  <div className="flex items-center gap-2">
                    <div
                      className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold"
                      style={{
                        background: done || active ? '#3B5CCC' : 'var(--nox-border)',
                        color: done || active ? '#fff' : 'var(--nox-text-2)',
                      }}
                    >
                      {done ? <Check className="w-3 h-3" /> : i + 1}
                    </div>
                    <span
                      className="font-['Inter'] text-[11.5px]"
                      style={{ color: active || done ? '#3B5CCC' : 'var(--nox-text-3)', fontWeight: active ? 500 : 400 }}
                    >
                      {label}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {step === 'type' ? (
            <TypeSelector
              selected={selectedType}
              onSelect={handleTypeSelect}
            />
          ) : (
            <ConfigForm
              type={selectedType}
              form={form}
              set={set}
              error={error}
              testResult={testResult}
              isEditing={!!editingConnectionId}
              hasExistingPassword={!!editingSession?.hasPassword}
              k8sContexts={k8sContexts}
              k8sLoading={k8sLoading}
              k8sSelected={k8sSelected}
              onK8sSelect={setK8sSelected}
              onK8sImport={handleImportFile}
              onK8sRefresh={loadDefaultK8sContexts}
            />
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 flex-shrink-0 flex items-center justify-between" style={{ borderTop: '1px solid var(--nox-border)' }}>
          {step === 'type' ? (
            <>
              <button
                onClick={handleClose}
                className="px-4 py-2 rounded-md font-['Inter'] text-[12.5px] transition-colors"
                style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'var(--nox-hover)' }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
              >
                Cancel
              </button>
              <button
                onClick={() => setStep('config')}
                className="px-4 py-2 rounded-md text-white font-['Inter'] text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
                style={{ background: '#3B5CCC' }}
                onMouseEnter={e => { e.currentTarget.style.background = '#2A4299' }}
                onMouseLeave={e => { e.currentTarget.style.background = '#3B5CCC' }}
              >
                Next <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setStep('type')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-md font-['Inter'] text-[12px] transition-colors"
                style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'var(--nox-hover)' }}
                onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <div className="flex items-center gap-2">
                {selectedType !== 'kubernetes' && selectedType !== 'rdp' && (
                  <button
                    onClick={handleTest}
                    disabled={testing}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md font-['Inter'] text-[12px] transition-colors disabled:opacity-60"
                    style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
                    onMouseEnter={e => { if (!testing) e.currentTarget.style.background = 'var(--nox-hover)' }}
                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
                  >
                    <Wifi className="w-3.5 h-3.5" />
                    {testing ? 'Testing…' : 'Test Connection'}
                    {testResult === 'success' && <span className="text-[#10B981]">✓</span>}
                    {testResult === 'error' && <span className="text-[#EF4444]">✗</span>}
                  </button>
                )}
                <button
                  onClick={handleSave as any}
                  disabled={saving}
                  className="px-4 py-2 rounded-md text-white font-['Inter'] text-[12.5px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  style={{ background: '#3B5CCC' }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#2A4299' }}
                  onMouseLeave={e => { e.currentTarget.style.background = '#3B5CCC' }}
                >
                  <Check className="w-3.5 h-3.5" />
                  {saveButtonLabel(saving, !!editingConnectionId)}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── Type selector ───────────────────────────────────────────────────────── */
function TypeSelector({ selected, onSelect }: Readonly<{
  selected: ConnectionType
  onSelect: (t: ConnectionType) => void
}>) {
  const options = TYPE_OPTIONS.filter(o => o.type !== 'rdp' || rdpSupported())
  return (
    <div className="px-6 py-4">
      <div className="grid grid-cols-2 gap-3">
        {options.map(opt => (
          <button
            key={opt.type}
            onClick={() => onSelect(opt.type)}
            className="flex items-start gap-3 p-4 rounded-lg text-left transition-all"
            style={selected === opt.type
              ? { borderColor: '#3B5CCC', background: 'var(--nox-active)', border: '1px solid #3B5CCC', boxShadow: '0 2px 8px rgba(59,92,204,0.1)' }
              : { border: '1px solid var(--nox-border)', background: 'var(--nox-bg)' }}
            onMouseEnter={e => { if (selected !== opt.type) e.currentTarget.style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { if (selected !== opt.type) e.currentTarget.style.background = 'var(--nox-bg)' }}
          >
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ background: opt.color + '18' }}
            >
              <opt.icon className="w-5 h-5" style={{ color: opt.color }} />
            </div>
            <div>
              <span className="font-['Plus_Jakarta_Sans'] font-semibold text-[13.5px] block" style={{ color: 'var(--nox-text)' }}>
                {opt.label}
              </span>
              <span className="font-['Inter'] text-[11.5px] mt-0.5 block leading-relaxed" style={{ color: 'var(--nox-text-2)' }}>
                {opt.desc}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

/* ── Config form ─────────────────────────────────────────────────────────── */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function saveButtonLabel(saving: boolean, editing: boolean): string {
  if (saving) return 'Saving…'
  return editing ? 'Save Changes' : 'Save Connection'
}

function K8sContextList({ k8sContexts, k8sLoading, k8sSelected, dropActive, onK8sSelect }: Readonly<{
  k8sContexts: K8sContextEntry[]
  k8sLoading: boolean
  k8sSelected: K8sContextEntry | null
  dropActive: boolean
  onK8sSelect: (ctx: K8sContextEntry) => void
}>) {
  if (k8sLoading && k8sContexts.length === 0) {
    return (
      <div className="flex items-center justify-center py-8 gap-2" style={{ color: 'var(--nox-text-3)' }}>
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        <span className="font-['Inter'] text-[12px]">Reading kubeconfig…</span>
      </div>
    )
  }
  if (k8sContexts.length === 0) {
    return (
      <div className="py-8 text-center">
        {dropActive ? (
          <>
            <FileCode2 className="w-6 h-6 mx-auto mb-2 text-[#3B5CCC]" />
            <p className="font-['Inter'] text-[12px] text-[#3B5CCC] font-medium">Drop to import</p>
          </>
        ) : (
          <>
            <p className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-3)' }}>No contexts found</p>
            <p className="font-['Inter'] text-[11px] mt-1" style={{ color: 'var(--nox-text-3)', opacity: 0.6 }}>
              Click "Import file" or drag a kubeconfig here
            </p>
          </>
        )}
      </div>
    )
  }
  const defaultContexts = k8sContexts.filter(c => c.source === 'default')
  const importedFiles = [...new Set(k8sContexts.filter(c => c.source !== 'default').map(c => c.source))]
  return (
    <>
      {dropActive && (
        <div className="flex items-center justify-center gap-2 py-2 text-[#3B5CCC]" style={{ background: 'var(--nox-active)', borderBottom: '1px solid var(--nox-border)' }}>
          <FileCode2 className="w-3.5 h-3.5" />
          <span className="font-['Inter'] text-[11.5px] font-medium">Drop to import file</span>
        </div>
      )}
      {defaultContexts.length > 0 && (
        <ContextGroup
          label="Default (~/.kube/config)"
          contexts={defaultContexts}
          selected={k8sSelected}
          onSelect={onK8sSelect}
        />
      )}
      {importedFiles.map(filePath => (
        <ContextGroup
          key={filePath}
          label={filePath.split('/').pop() ?? filePath}
          labelTitle={filePath}
          contexts={k8sContexts.filter(c => c.source === filePath)}
          selected={k8sSelected}
          onSelect={onK8sSelect}
        />
      ))}
    </>
  )
}

function K8sContextForm({ form, set, error, k8sContexts, k8sLoading, k8sSelected, onK8sSelect, onK8sImport, onK8sRefresh }: Readonly<{
  form: any
  set: (f: string, v: any) => void
  error: string
  k8sContexts: K8sContextEntry[]
  k8sLoading: boolean
  k8sSelected: K8sContextEntry | null
  onK8sSelect: (ctx: K8sContextEntry) => void
  onK8sImport: (filePath?: string) => void
  onK8sRefresh: () => void
}>) {
  const [dropActive, setDropActive] = useState(false)

  return (
    <div
      className="px-6 py-4 space-y-4"
      onDragOver={e => { e.preventDefault(); setDropActive(true) }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropActive(false) }}
      onDrop={e => {
        e.preventDefault()
        setDropActive(false)
        const file = e.dataTransfer.files[0]
        if (!file) return
        const filePath = window.api.localfs.pathForFile(file)
        if (filePath) onK8sImport(filePath)
      }}
      style={dropActive ? { outline: '2px dashed #3B5CCC', outlineOffset: -2, borderRadius: 6 } : undefined}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="font-['Plus_Jakarta_Sans'] font-semibold text-[13.5px]" style={{ color: 'var(--nox-text)' }}>Select a context</p>
          <p className="font-['Inter'] text-[11.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
            Auto-discovered from <code className="font-mono text-[10.5px] px-1 py-0.5 rounded" style={{ background: 'var(--nox-hover)', color: 'var(--nox-text-2)' }}>~/.kube/config</code>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onK8sRefresh}
            disabled={k8sLoading}
            className="p-1.5 rounded-md transition-colors disabled:opacity-40"
            style={{ color: 'var(--nox-text-2)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${k8sLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onK8sImport()}
            disabled={k8sLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[12px] transition-colors disabled:opacity-40"
            style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Import file
          </button>
        </div>
      </div>

      {/* Context list / drop zone */}
      <div
        className="rounded-md overflow-hidden"
        style={{ border: dropActive ? '1px dashed #3B5CCC' : '1px solid var(--nox-border)', maxHeight: 280, overflowY: 'auto' }}
      >
        <K8sContextList k8sContexts={k8sContexts} k8sLoading={k8sLoading} k8sSelected={k8sSelected} dropActive={dropActive} onK8sSelect={onK8sSelect} />
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2.5 rounded-md" style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}>
          <span className="text-[#EF4444] text-[12px]">✗</span>
          <p className="font-['Inter'] text-[12px] text-[#EF4444]">{error}</p>
        </div>
      )}

      {/* Optional label + color for selected context */}
      {k8sSelected && (
        <div className="space-y-3 pt-1">
          <FormField label="Display Name">
            <FormInput
              placeholder={k8sSelected.name}
              value={form.label}
              onChange={e => set('label', e.target.value)}
            />
          </FormField>
          <FormField label="Color">
            <div className="flex items-center gap-2">
              {COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => set('color', c)}
                  className="w-6 h-6 rounded-full transition-all"
                  style={{
                    background: c,
                    border: form.color === c ? '2px solid var(--nox-text)' : '2px solid transparent',
                    outline: form.color === c ? '2px solid rgba(128,128,128,0.3)' : 'none',
                    outlineOffset: 1,
                  }}
                />
              ))}
            </div>
          </FormField>
        </div>
      )}
    </div>
  )
}

function ConfigForm({ type, form, set, error, testResult, isEditing, hasExistingPassword, k8sContexts, k8sLoading, k8sSelected, onK8sSelect, onK8sImport, onK8sRefresh }: Readonly<{
  type: ConnectionType
  form: any
  set: (f: string, v: any) => void
  error: string
  testResult: 'success' | 'error' | null
  isEditing: boolean
  hasExistingPassword: boolean
  k8sContexts: K8sContextEntry[]
  k8sLoading: boolean
  k8sSelected: K8sContextEntry | null
  onK8sSelect: (ctx: K8sContextEntry) => void
  onK8sImport: (filePath?: string) => void
  onK8sRefresh: () => void
}>) {
  const sessions = useAppStore(s => s.sessions)
  const editingConnectionId = useAppStore(s => s.editingConnectionId)
  const jumpHostCandidates = sessions.filter(s => (s.type ?? 'ssh') === 'ssh' && s.id !== editingConnectionId)
  const projectNames = [...new Set(sessions.map(s => s.group).filter(Boolean))] as string[]

  if (type === 'kubernetes') {
    return (
      <K8sContextForm
        form={form} set={set} error={error}
        k8sContexts={k8sContexts} k8sLoading={k8sLoading} k8sSelected={k8sSelected}
        onK8sSelect={onK8sSelect} onK8sImport={onK8sImport} onK8sRefresh={onK8sRefresh}
      />
    )
  }

  return (
    <div className="px-6 py-4 space-y-4">
      {/* Name */}
      <FormField label="Connection Name">
        <FormInput
          placeholder="e.g. web-server-01"
          value={form.label}
          onChange={e => set('label', e.target.value)}
        />
      </FormField>

      {/* Host + Port (a SQLite database is a file instead) */}
      {!(type === 'database' && form.dbType === 'sqlite') && <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <FormField label="Hostname / IP">
            <FormInput
              placeholder={type === 'database' ? '192.168.1.30' : '192.168.1.10'}
              value={form.host}
              onChange={e => set('host', e.target.value)}
            />
          </FormField>
        </div>
        <FormField label="Port">
          <FormInput
            placeholder="22"
            value={form.port}
            onChange={e => set('port', e.target.value)}
            className="font-mono"
          />
        </FormField>
      </div>}

      {reachableThroughSsh(type, form.dbType) && (
        <SshHostPicker
          label="Connect through SSH host"
          value={form.sshHostId}
          onChange={id => set('sshHostId', id)}
          candidates={jumpHostCandidates}
          hint="The hostname and port above are resolved on the SSH server, e.g. localhost for a server running there."
        />
      )}

      {/* Type-specific fields */}
      {(type === 'ssh' || type === 'sftp') && (
        <SshFields form={form} set={set} isEditing={isEditing} hasExistingPassword={hasExistingPassword} jumpHostCandidates={jumpHostCandidates} />
      )}

      {type === 'database' && (
        <DatabaseFields form={form} set={set} isEditing={isEditing} hasExistingPassword={hasExistingPassword} />
      )}

      {type === 'rdp' && (
        <>
          <FormField label="Username">
            <FormInput
              placeholder="Administrator  (or DOMAIN\\user)"
              value={form.username}
              onChange={e => set('username', e.target.value)}
            />
          </FormField>
          <FormField label="Password">
            <PasswordInput form={form} set={set} placeholder={storedPasswordPlaceholder(isEditing, hasExistingPassword, 'Enter password')} />
          </FormField>
        </>
      )}

      {type === 'redis' && (
        <>
          <FormField label="Password (optional)">
            <FormInput
              type="password"
              placeholder={storedPasswordPlaceholder(isEditing, hasExistingPassword, 'Leave blank if no auth')}
              value={form.password}
              onChange={e => set('password', e.target.value)}
            />
          </FormField>
          <FormField label="Database Index">
            <FormInput
              placeholder="0"
              value={form.redisDb}
              onChange={e => set('redisDb', e.target.value)}
              className="font-mono"
            />
          </FormField>
        </>
      )}

      {type === 'ssh' && <SshOptions form={form} set={set} />}

      {/* Project */}
      <FormField label="Project (optional)">
        <FormInput
          list="nx-project-options"
          placeholder="e.g. Homelab"
          value={form.group}
          onChange={e => set('group', e.target.value)}
        />
        <datalist id="nx-project-options">
          {projectNames.map(g => <option key={g} value={g} />)}
        </datalist>
      </FormField>

      {/* Color + Tags */}
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Color">
          <div className="flex items-center gap-2">
            {COLORS.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => set('color', c)}
                className="w-6 h-6 rounded-full transition-all"
                style={{
                  background: c,
                  border: form.color === c ? '2px solid var(--nox-text)' : '2px solid transparent',
                  outline: form.color === c ? '2px solid rgba(128,128,128,0.3)' : 'none',
                  outlineOffset: 1,
                }}
              />
            ))}
          </div>
        </FormField>
        <FormField label="Tags (comma separated)">
          <FormInput
            placeholder="production, web"
            value={form.tags}
            onChange={e => set('tags', e.target.value)}
          />
        </FormField>
      </div>

      {/* Error */}
      {error && (
        <div
          className="flex items-center gap-2 px-3 py-2.5 rounded-md"
          style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}
        >
          <span className="text-[#EF4444] text-[12px]">✗</span>
          <p className="font-['Inter'] text-[12px] text-[#EF4444]">{error}</p>
        </div>
      )}

      {testResult === 'success' && (
        <div
          className="flex items-center gap-2 px-3 py-2.5 rounded-md"
          style={{ background: '#F0FDF4', border: '1px solid #BBF7D0' }}
        >
          <Check className="w-4 h-4 text-[#10B981]" />
          <p className="font-['Inter'] text-[12px] text-[#10B981]">Connection successful!</p>
        </div>
      )}

      {testResult === 'error' && (
        <div
          className="flex items-center gap-2 px-3 py-2.5 rounded-md"
          style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}
        >
          <span className="text-[#EF4444] text-[12px]">✗</span>
          <p className="font-['Inter'] text-[12px] text-[#EF4444]">Connection failed. Check your credentials.</p>
        </div>
      )}
    </div>
  )
}

function ContextGroup({ label, labelTitle, contexts, selected, onSelect }: Readonly<{
  label: string
  labelTitle?: string
  contexts: K8sContextEntry[]
  selected: K8sContextEntry | null
  onSelect: (ctx: K8sContextEntry) => void
}>) {
  return (
    <div>
      <div className="px-3 py-1.5" style={{ background: 'var(--nox-bg)', borderBottom: '1px solid var(--nox-border)' }}>
        <span className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--nox-text-3)' }} title={labelTitle}>
          {label}
        </span>
      </div>
      {contexts.map((ctx, i) => {
        const isSelected = selected?.name === ctx.name && selected?.source === ctx.source
        return (
          <button
            key={ctx.name + ctx.source}
            type="button"
            onClick={() => onSelect(ctx)}
            className="w-full flex items-center justify-between px-3 py-2.5 text-left transition-colors"
            style={{
              background: isSelected ? 'var(--nox-active)' : 'transparent',
              borderTop: i > 0 ? '1px solid var(--nox-border)' : undefined,
            }}
            onMouseEnter={e => { if (!isSelected) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { if (!isSelected) (e.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Boxes className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#8B5CF6' }} />
              <div className="min-w-0">
                <span className="font-['Inter'] text-[12.5px] font-medium block truncate" style={{ color: isSelected ? '#3B5CCC' : 'var(--nox-text)' }}>
                  {ctx.name}
                </span>
                {ctx.server && (
                  <span className="font-mono text-[10px] truncate block" style={{ color: 'var(--nox-text-3)' }}>{ctx.server}</span>
                )}
              </div>
            </div>
            {isSelected
              ? <Check className="w-3.5 h-3.5 flex-shrink-0 text-[#3B5CCC]" />
              : <ChevronRight className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--nox-text-3)' }} />
            }
          </button>
        )
      })}
    </div>
  )
}
