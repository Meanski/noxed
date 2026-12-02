// ── Connection types ──────────────────────────────────────────────────────────

export type ConnectionType = 'ssh' | 'sftp' | 'database' | 'kubernetes' | 'redis' | 'rdp'

export interface Connection {
  id: string
  type: ConnectionType
  name: string
  host: string
  port: number
  color: string
  tags: string[]
  isFavorite: boolean
  group?: string
  createdAt: number
  // SSH / SFTP auth
  username?: string
  authType?: 'password' | 'key' | 'agent'
  password?: string
  keyPath?: string
  // Database specific
  dbType?: 'postgresql' | 'mysql' | 'mariadb' | 'sqlite' | 'mongodb'
  databaseName?: string
  sslMode?: 'disable' | 'require' | 'verify-ca' | 'verify-full'
  // Polling (SSH)
  pollingEnabled?: boolean
  pollingIntervalSeconds?: number
  // SFTP
  sftpMode?: 'standalone' | 'linkedToSSH'
  linkedSSHId?: string
}

// Legacy compat: keep Session for the SSH IPC layer
export interface Session {
  id: string
  label: string
  host: string
  port: number
  username: string
  authType: 'password' | 'key' | 'agent'
  password?: string
  keyPath?: string
  group?: string
  createdAt: number
  // Extended fields
  type?: ConnectionType
  color?: string
  tags?: string[]
  isFavorite?: boolean
  pollingEnabled?: boolean
  pollingIntervalSeconds?: number
  dbType?: string
  databaseName?: string
  sslMode?: string
  // SQLite connections: the database file
  filePath?: string
  // Redis-specific
  redisDb?: number
  // Auto-connect on app start
  connectOnStart?: boolean
  // Kubernetes-specific
  contextName?: string
  kubeconfigPath?: string
  // Connect through another saved SSH connection (ProxyJump)
  jumpHostId?: string
  // Forward the local SSH agent to this host (opt-in)
  agentForward?: boolean
  // Record terminal output to a log file; unset follows the Settings default
  recordOutput?: boolean
  // MongoDB: auth database, and mongodb+srv:// (DNS seed list) hosts
  authSource?: string
  mongoSrv?: boolean
  // Databases and Redis: reach the server through this saved SSH connection
  sshHostId?: string
  // Set by main process — indicates a credential exists in the OS keychain
  hasPassword?: boolean
  // Quick-connect session: lives only while its tabs are open, never saved
  adhoc?: boolean
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

export type TabView =
  | 'terminal' | 'sftp' | 'k8s' | 'database' | 'redis' | 'editor' | 'docker' | 'local-term'
  | 'dashboard' | 'connections' | 'settings' | 'tunnels' | 'runner' | 'rdp' | 'mongo'
export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error'

export interface EditorFile {
  source: 'remote' | 'local'
  path: string
}

export interface Tab {
  id: string
  sessionId?: string
  k8sContext?: string
  kubeconfigPath?: string
  label: string
  view: TabView
  streamId?: string
  status: ConnectionStatus
  errorMessage?: string
  connectedAt?: number
  filesOpen: boolean
  isSystem?: boolean
  editorFile?: EditorFile
  isDirty?: boolean
  // Set when this terminal renders as a split pane inside another tab
  paneOf?: string
}

// ── Metrics ──────────────────────────────────────────────────────────────────

export interface ServerMetrics {
  cpu: number
  memUsed: number
  memTotal: number
  diskUsed?: number
  diskTotal?: number
  load1?: number
  uptimeSec?: number
  available: boolean
  lastUpdated: number
  cpuHistory?: number[]
}

// ── Auto-updater ──────────────────────────────────────────────────────────────

export type UpdaterStatus =
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available'; version: string }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string }

// ── Notifications ─────────────────────────────────────────────────────────────

export interface AppNotification {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
  createdAt: number
}
