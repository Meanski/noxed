import { useState } from 'react'
import { Boxes, Check, FileCode2, RefreshCw, ChevronRight } from 'lucide-react'
import { FormField, FormInput } from './FormControls'
import { COLORS } from './connectionForm'
import type { K8sContextEntry } from './connectionForm'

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

export default function K8sContextForm({ form, set, error, k8sContexts, k8sLoading, k8sSelected, onK8sSelect, onK8sImport, onK8sRefresh }: Readonly<{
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
