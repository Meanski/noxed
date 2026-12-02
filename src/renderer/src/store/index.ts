import { create } from 'zustand'
import { clearAdhocPassword } from '../lib/sshCredentials'
import { withRecent, type RecentConnection } from '../lib/recents'
import { ipcErrorMessage } from '../lib/format'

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

// ── Store ─────────────────────────────────────────────────────────────────────

interface AppState {
  sessions: Session[]
  tabs: Tab[]
  activeTabId: string | null
  showAddSession: boolean
  showCommandPalette: boolean
  // Prefilled target for the quick-connect dialog; null when it's closed
  quickConnectTarget: string | null
  // Saved connection the "copy public key" dialog targets; null when it's closed
  copyKeySessionId: string | null
  adhocSessions: Session[]
  // Saved connections the user opened most recently, newest first
  recentConnections: RecentConnection[]
  showAddConnection: boolean
  editingConnectionId: string | null
  notifications: AppNotification[]
  serverMetrics: Record<string, ServerMetrics>
  sidebarView: 'type' | 'project'
  sidebarExpanded: boolean
  sidebarWidth: number
  isDarkMode: boolean
  isLocked: boolean
  sectionOrder: Record<string, string[]>
  projectGroupOrder: string[]
  broadcastEnabled: boolean
  focusedPaneId: string | null
  groupColors: Record<string, string>
  // Pre-selected project group for the next "New Connection" modal
  pendingConnectionGroup: string | null
  // Latest auto-updater status (null until the first check reports in)
  updateStatus: UpdaterStatus | null

  /** True once saved connections have loaded; until then an empty list means "not known yet". */
  sessionsLoaded: boolean
  /** Why loading saved connections failed, until a retry succeeds. */
  sessionsLoadError: string | null
  /** Loads saved connections from main (no credentials; those stay in the keychain). */
  loadSessions: () => Promise<void>
  setSessions: (sessions: Session[]) => void
  addSession: (session: Session) => void
  updateSession: (id: string, data: Partial<Session>) => void
  removeSession: (id: string) => void

  openTab: (session: Session) => void
  openEditorTab: (opts: { path: string; source: 'remote' | 'local'; session?: Session; streamId?: string }) => void
  openK8sTab: (context: string) => void
  openDockerTab: (session: Session) => void
  openRdpTab: (session: Session) => void
  openDashboardTab: () => void
  openConnectionsTab: () => void
  openSettingsTab: () => void
  openTunnelsTab: () => void
  openRunnerTab: () => void
  openLocalTerminalTab: () => void
  closeTab: (tabId: string) => void
  setActiveTab: (tabId: string) => void
  reorderTabs: (draggedId: string, targetId: string) => void
  splitTab: (parentTabId: string, session: Session) => void
  setFocusedPane: (tabId: string | null) => void
  updateTab: (tabId: string, data: Partial<Tab>) => void
  toggleFilesDrawer: (tabId: string) => void
  setShowAddSession: (show: boolean) => void
  setShowCommandPalette: (show: boolean) => void
  setQuickConnectTarget: (target: string | null) => void
  setCopyKeySessionId: (id: string | null) => void
  openAdhocSession: (session: Session) => void
  setRecentConnections: (list: RecentConnection[]) => void
  setShowAddConnection: (show: boolean) => void
  setEditingConnectionId: (id: string | null) => void
  openRedisTab: (session: Session) => void
  setLocked: (v: boolean) => void
  setSidebarView: (view: 'type' | 'project') => void
  setSidebarExpanded: (v: boolean) => void
  setSidebarWidth: (px: number) => void
  setSectionOrder: (section: string, order: string[]) => void
  setProjectGroupOrder: (order: string[]) => void
  setGroupColor: (group: string, color: string | null) => void
  setPendingConnectionGroup: (group: string | null) => void
  setBroadcastEnabled: (v: boolean) => void
  setUpdateStatus: (status: UpdaterStatus | null) => void
  setServerMetrics: (sessionId: string, metrics: ServerMetrics) => void
  addNotification: (n: Omit<AppNotification, 'id' | 'createdAt'>) => void
  dismissNotification: (id: string) => void
  toggleDarkMode: () => void
}

let tabCounter = 0
let notifCounter = 0

// Fire-and-forget settings write, guarded so the store works in tests (no window)
function persistSetting(key: string, value: unknown): void {
  if (typeof window === 'undefined') {
    return
  }
  ;(window as any).api?.settings?.set(key, value)
}

// Every way of opening a saved connection counts as a recent one; quick-connect
// sessions vanish with their tabs, so they never do.
function recentsAfterOpening(s: AppState, session: Session): RecentConnection[] {
  return session.adhoc ? s.recentConnections : withRecent(s.recentConnections, session.id, Date.now())
}

type SetState = (fn: (s: AppState) => Partial<AppState>) => void

const TYPE_TO_VIEW: Record<string, TabView> = {
  kubernetes: 'k8s', sftp: 'sftp', database: 'database', rdp: 'rdp', redis: 'redis',
}
const viewForSessionType = (type?: string): TabView => TYPE_TO_VIEW[type ?? ''] ?? 'terminal'

// System views (dashboard, settings, …) only ever get one tab each.
function openSingletonTab(set: SetState, view: TabView, label: string): void {
  set((s) => {
    const existing = s.tabs.find((t) => t.view === view)
    if (existing) return { activeTabId: existing.id, focusedPaneId: null }
    const tab: Tab = {
      id: `tab-${++tabCounter}`,
      label,
      view,
      status: 'connected',
      filesOpen: false,
    }
    return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null }
  })
}

export const useAppStore = create<AppState>((set) => ({
  sessions: [],
  sessionsLoaded: false,
  sessionsLoadError: null,
  tabs: [],
  activeTabId: null,
  showAddSession: false,
  showCommandPalette: false,
  quickConnectTarget: null,
  copyKeySessionId: null,
  adhocSessions: [],
  recentConnections: [],
  showAddConnection: false,
  editingConnectionId: null,
  notifications: [],
  serverMetrics: {},
  sidebarView: 'type',
  sidebarExpanded: true,
  sidebarWidth: 220,
  isDarkMode: false,
  isLocked: true,
  sectionOrder: {},
  projectGroupOrder: [],
  broadcastEnabled: false,
  focusedPaneId: null,
  groupColors: {},
  pendingConnectionGroup: null,
  updateStatus: null,

  loadSessions: async () => {
    set({ sessionsLoadError: null })
    try {
      const sessions = await window.api.sessions.list()
      set({ sessions, sessionsLoaded: true })
    } catch (err) {
      set({ sessionsLoadError: ipcErrorMessage(err, 'Could not load your saved connections') })
    }
  },
  setSessions: (sessions) => set({ sessions, sessionsLoaded: true, sessionsLoadError: null }),
  addSession: (session) => set((s) => ({ sessions: [...s.sessions, session] })),
  updateSession: (id, data) =>
    set((s) => ({ sessions: s.sessions.map((sess) => (sess.id === id ? { ...sess, ...data } : sess)) })),
  removeSession: (id) => set((s) => ({ sessions: s.sessions.filter((sess) => sess.id !== id) })),

  openTab: (session) =>
    set((s) => {
      // Quick-connect sessions vanish with their tabs, so they never become recents.
      const recentConnections = recentsAfterOpening(s, session)
      const existing = s.tabs.find((t) => t.sessionId === session.id && t.status !== 'error' && !t.paneOf)
      if (existing) return { activeTabId: existing.id, focusedPaneId: null, recentConnections }
      // MongoDB has its own explorer; other databases share the SQL one.
      const view = session.type === 'database' && session.dbType === 'mongodb' ? 'mongo' : viewForSessionType(session.type)
      const isK8s = view === 'k8s'
      const isRdp = view === 'rdp'
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session.id,
        label: isRdp ? `RDP · ${session.label || session.host}` : session.label || session.host,
        view,
        status: isK8s || isRdp ? 'connected' : 'idle',
        filesOpen: false,
        k8sContext: isK8s ? session.contextName : undefined,
        kubeconfigPath: isK8s ? session.kubeconfigPath : undefined,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null, recentConnections }
    }),

  openEditorTab: ({ path, source, session, streamId }) =>
    set((s) => {
      const existing = s.tabs.find(t =>
        t.view === 'editor' &&
        t.editorFile?.path === path &&
        t.editorFile?.source === source &&
        t.sessionId === session?.id
      )
      if (existing) return { activeTabId: existing.id, focusedPaneId: null }
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session?.id,
        streamId,
        label: path.split('/').pop() || path,
        view: 'editor',
        status: 'idle',
        filesOpen: false,
        editorFile: { source, path },
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null }
    }),

  openK8sTab: (context) =>
    set((s) => {
      const existing = s.tabs.find((t) => t.k8sContext === context && t.view === 'k8s')
      if (existing) return { activeTabId: existing.id, focusedPaneId: null }
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        k8sContext: context,
        label: context,
        view: 'k8s',
        status: 'connected',
        filesOpen: false,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null }
    }),

  openDashboardTab: () => openSingletonTab(set, 'dashboard', 'Dashboard'),
  openConnectionsTab: () => openSingletonTab(set, 'connections', 'Connections'),
  openSettingsTab: () => openSingletonTab(set, 'settings', 'Settings'),
  openTunnelsTab: () => openSingletonTab(set, 'tunnels', 'Tunnels'),
  openRunnerTab: () => openSingletonTab(set, 'runner', 'Run Command'),

  // Each invocation opens a fresh shell — no dedup on purpose
  openLocalTerminalTab: () =>
    set((s) => {
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        label: 'Local',
        view: 'local-term',
        status: 'connected',
        filesOpen: false,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null }
    }),

  openDockerTab: (session) =>
    set((s) => {
      const existing = s.tabs.find((t) => t.sessionId === session.id && t.view === 'docker')
      if (existing) return { activeTabId: existing.id, focusedPaneId: null }
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session.id,
        label: `Docker · ${session.label || session.host}`,
        view: 'docker',
        status: 'connected',
        filesOpen: false,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null }
    }),

  openRdpTab: (session) =>
    set((s) => {
      const recentConnections = recentsAfterOpening(s, session)
      const existing = s.tabs.find((t) => t.sessionId === session.id && t.view === 'rdp')
      if (existing) return { activeTabId: existing.id, focusedPaneId: null, recentConnections }
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session.id,
        label: `RDP · ${session.label || session.host}`,
        view: 'rdp',
        status: 'connected',
        filesOpen: false,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null, recentConnections }
    }),

  closeTab: (tabId) =>
    set((s) => {
      // Closing a tab takes its split panes with it
      const tabs = s.tabs.filter((t) => t.id !== tabId && t.paneOf !== tabId)
      let activeTabId = s.activeTabId
      if (activeTabId === tabId) {
        const visible = tabs.filter((t) => !t.paneOf)
        const idx = s.tabs.filter((t) => !t.paneOf).findIndex((t) => t.id === tabId)
        const next = visible[idx] ?? visible[idx - 1] ?? null
        activeTabId = next?.id ?? null
      }
      const focusedPaneId = s.focusedPaneId === tabId || s.activeTabId === tabId ? null : s.focusedPaneId
      // A quick-connect session goes away with the last tab that uses it.
      const inUse = new Set(tabs.map((t) => t.sessionId))
      const adhocSessions = s.adhocSessions.filter((a) => inUse.has(a.id))
      for (const gone of s.adhocSessions) {
        if (!inUse.has(gone.id)) clearAdhocPassword(gone.id)
      }
      return { tabs, activeTabId, focusedPaneId, adhocSessions }
    }),

  setActiveTab: (tabId) => set({ activeTabId: tabId, focusedPaneId: null }),

  // Reorder a top-level tab to the position of another. Split panes ride along
  // with their parent; the dashboard is pinned (UI never makes it a drop target).
  reorderTabs: (draggedId, targetId) =>
    set((s) => {
      if (draggedId === targetId) return {}
      const visible = s.tabs.filter((t) => !t.paneOf)
      const from = visible.findIndex((t) => t.id === draggedId)
      const to = visible.findIndex((t) => t.id === targetId)
      if (from === -1 || to === -1 || visible[from].view === 'dashboard') return {}
      const reordered = [...visible]
      const [moved] = reordered.splice(from, 1)
      reordered.splice(to, 0, moved)
      const panes = s.tabs.filter((t) => t.paneOf)
      const result: Tab[] = []
      for (const t of reordered) {
        result.push(t)
        for (const p of panes) if (p.paneOf === t.id) result.push(p)
      }
      return { tabs: result }
    }),

  splitTab: (parentTabId, session) =>
    set((s) => {
      const parent = s.tabs.find((t) => t.id === parentTabId)
      if (!parent || parent.view !== 'terminal' || parent.paneOf) return {}
      const paneCount = s.tabs.filter((t) => t.paneOf === parentTabId).length
      if (paneCount >= 3) return {}
      const pane: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session.id,
        label: session.label || session.host,
        view: 'terminal',
        status: 'idle',
        filesOpen: false,
        paneOf: parentTabId,
      }
      return { tabs: [...s.tabs, pane], focusedPaneId: pane.id }
    }),

  setFocusedPane: (tabId) => set({ focusedPaneId: tabId }),
  updateTab: (tabId, data) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...data } : t)) })),
  toggleFilesDrawer: (tabId) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, filesOpen: !t.filesOpen } : t)) })),
  setShowAddSession: (show) => set({ showAddSession: show }),
  setShowCommandPalette: (show) => set({ showCommandPalette: show }),
  setQuickConnectTarget: (target) => set({ quickConnectTarget: target }),
  setCopyKeySessionId: (id) => set({ copyKeySessionId: id }),
  setRecentConnections: (list) => set({ recentConnections: list }),
  openAdhocSession: (session) => {
    const adhoc = { ...session, adhoc: true }
    set((s) => ({ adhocSessions: [...s.adhocSessions.filter((x) => x.id !== adhoc.id), adhoc], quickConnectTarget: null }))
    useAppStore.getState().openTab(adhoc)
  },
  setShowAddConnection: (show) => set({ showAddConnection: show }),
  setEditingConnectionId: (id) => set({ editingConnectionId: id }),
  openRedisTab: (session) =>
    set((s) => {
      const recentConnections = recentsAfterOpening(s, session)
      const existing = s.tabs.find((t) => t.sessionId === session.id && t.view === 'redis')
      if (existing) return { activeTabId: existing.id, focusedPaneId: null, recentConnections }
      const tab: Tab = {
        id: `tab-${++tabCounter}`,
        sessionId: session.id,
        label: session.label || session.host,
        view: 'redis',
        status: 'idle',
        filesOpen: false,
      }
      return { tabs: [...s.tabs, tab], activeTabId: tab.id, focusedPaneId: null, recentConnections }
    }),
  // Locking closes dialogs that can hold typed credentials or act on
  // connections; quick connect's would even sit above the lock screen (native
  // modals live in the top layer).
  setLocked: (v) => set(v
    ? { isLocked: true, quickConnectTarget: null, copyKeySessionId: null, showAddConnection: false, showAddSession: false, showCommandPalette: false }
    : { isLocked: false }),
  setSidebarView: (view) => set({ sidebarView: view }),
  setSidebarExpanded: (v) => set({ sidebarExpanded: v }),
  setSidebarWidth: (px) => set({ sidebarWidth: px }),
  setSectionOrder: (section, order) =>
    set((s) => {
      const sectionOrder = { ...s.sectionOrder, [section]: order }
      persistSetting('sectionOrder', sectionOrder)
      return { sectionOrder }
    }),
  setProjectGroupOrder: (order) =>
    set(() => {
      persistSetting('projectGroupOrder', order)
      return { projectGroupOrder: order }
    }),
  setPendingConnectionGroup: (group) => set({ pendingConnectionGroup: group }),
  setGroupColor: (group, color) =>
    set((s) => {
      const groupColors = { ...s.groupColors }
      if (color) groupColors[group] = color
      else delete groupColors[group]
      persistSetting('groupColors', groupColors)
      return { groupColors }
    }),
  setBroadcastEnabled: (v) => set({ broadcastEnabled: v }),
  setUpdateStatus: (status) => set({ updateStatus: status }),
  setServerMetrics: (sessionId, metrics) =>
    set((s) => {
      const cpuHistory = [...(s.serverMetrics[sessionId]?.cpuHistory ?? []), metrics.cpu].slice(-30)
      return { serverMetrics: { ...s.serverMetrics, [sessionId]: { ...metrics, cpuHistory } } }
    }),
  addNotification: (n) =>
    set((s) => ({
      notifications: [
        ...s.notifications,
        { ...n, id: `n-${++notifCounter}`, createdAt: Date.now() },
      ].slice(-20),
    })),
  dismissNotification: (id) =>
    set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),
  toggleDarkMode: () =>
    set((s) => {
      const next = !s.isDarkMode
      if (next) document.documentElement.classList.add('dark')
      else document.documentElement.classList.remove('dark')
      persistSetting('isDarkMode', next)
      return { isDarkMode: next }
    }),
}))

// Re-export shared utilities so existing imports from store keep working
export { groupColor, connectionColor, dbTypeLabel } from '../lib/colors'

/** Looks a tab's session up among saved and quick-connect sessions. */
export const selectSession = (id: string | undefined) => (s: AppState): Session | undefined =>
  id === undefined ? undefined : s.sessions.find((x) => x.id === id) ?? s.adhocSessions.find((x) => x.id === id)
