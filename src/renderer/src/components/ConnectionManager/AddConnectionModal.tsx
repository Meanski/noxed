import { useState, useEffect } from 'react'
import { X, Check, ArrowRight, ArrowLeft, Wifi } from 'lucide-react'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import { defaultDatabasePort } from './DatabaseFields'
import { reachableThroughSsh } from './SshHostPicker'
import { toRecordOutputChoice, type RecordOutputChoice } from './recordOutputChoice'
import {
  COLORS, validateDatabaseFields, validateRedisDb, sessionData, k8sSessionData,
  type ConnectionType, type ConnectionFormState,
} from './connectionForm'
import { probeConnection } from './connectionProbe'
import { useK8sContexts } from './useK8sContexts'
import TypeSelector from './TypeSelector'
import ConfigForm from './ConfigForm'

type Step = 'type' | 'config'

interface Props {
  onClose: () => void
}

export default function AddConnectionModal({ onClose }: Props) {
  const { addSession, sessions, editingConnectionId, setEditingConnectionId, pendingConnectionGroup, setPendingConnectionGroup } = useAppStore()
  const [step, setStep] = useState<Step>('type')
  const [selectedType, setSelectedType] = useState<ConnectionType>('ssh')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null)
  const [error, setError] = useState('')
  const { k8sContexts, k8sLoading, k8sSelected, setK8sSelected, loadDefaultK8sContexts, handleImportFile } = useK8sContexts(setError)

  const editingSession = editingConnectionId
    ? sessions.find(s => s.id === editingConnectionId)
    : null

  const [passwordDirty, setPasswordDirty] = useState(false)

  const [form, setForm] = useState<ConnectionFormState>({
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
  const sshHostId = reachableThroughSsh(selectedType, form.dbType) && form.sshHostId ? form.sshHostId : undefined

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

      await probeConnection({ type: selectedType, form, host, port, password, sshHostId })

      setTestResult('success')
    } catch (err: any) {
      setTestResult('error')
      setError(ipcErrorMessage(err, 'Connection failed'))
    } finally {
      setTesting(false)
    }
  }

  const persistSession = async (data: Record<string, unknown>) => {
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
      await persistSession(selectedType === 'kubernetes'
        ? k8sSessionData(form, k8sSelected!)
        : sessionData(selectedType, form, { port: parsedPort(), includePassword: !editingConnectionId || passwordDirty, sshHostId }))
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

function saveButtonLabel(saving: boolean, editing: boolean): string {
  if (saving) return 'Saving…'
  return editing ? 'Save Changes' : 'Save Connection'
}
