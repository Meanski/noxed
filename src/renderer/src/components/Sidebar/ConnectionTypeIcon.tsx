import { Terminal, FolderOpen, Database, Layers, Monitor } from 'lucide-react'
import K8sIcon from '../K8sIcon'

export default function ConnectionTypeIcon({ type, size = 12 }: Readonly<{ type?: string; size?: number }>) {
  const color = 'var(--nox-text-3)'
  switch (type) {
    case 'sftp': return <FolderOpen size={size} style={{ color }} className="flex-shrink-0" />
    case 'database': return <Database size={size} style={{ color }} className="flex-shrink-0" />
    case 'kubernetes': return <K8sIcon size={size} color="var(--nox-text-3)" className="flex-shrink-0" />
    case 'redis': return <Layers size={size} style={{ color }} className="flex-shrink-0" />
    case 'rdp': return <Monitor size={size} style={{ color }} className="flex-shrink-0" />
    default: return <Terminal size={size} style={{ color }} className="flex-shrink-0" />
  }
}
