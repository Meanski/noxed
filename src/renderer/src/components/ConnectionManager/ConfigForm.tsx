import { Check } from 'lucide-react'
import { useAppStore } from '../../store'
import SshFields, { PasswordInput } from './SshFields'
import { FormField, FormInput, storedPasswordPlaceholder } from './FormControls'
import DatabaseFields from './DatabaseFields'
import SshOptions from './SshOptions'
import SshHostPicker, { reachableThroughSsh } from './SshHostPicker'
import { COLORS } from './connectionForm'
import type { K8sContextEntry, ConnectionType } from './connectionForm'
import K8sContextForm from './K8sContextForm'

export default function ConfigForm({ type, form, set, error, testResult, isEditing, hasExistingPassword, k8sContexts, k8sLoading, k8sSelected, onK8sSelect, onK8sImport, onK8sRefresh }: Readonly<{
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
              placeholder={type === 'database' ? 'db.example.com' : 'server.example.com'}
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
