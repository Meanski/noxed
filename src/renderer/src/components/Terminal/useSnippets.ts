import { useEffect, useState } from 'react'
import type { Snippet, SnippetScope } from './SnippetRunner'

/**
 * Global and per-host snippets for a terminal, loaded from and saved to
 * settings. `host` is undefined while the tab has no session: host snippets
 * are then neither loaded nor saved.
 */
export function useSnippets(host: string | undefined) {
  const [globalSnippets, setGlobalSnippets] = useState<Snippet[]>([])
  const [hostSnippets, setHostSnippets] = useState<Snippet[]>([])

  useEffect(() => {
    window.api.settings.get().then((s: any) => {
      if (s?.['snippets:global']) setGlobalSnippets(s['snippets:global'].map((sn: Snippet) => ({ ...sn, scope: sn.scope || 'global' })))
      if (host !== undefined && s?.[`snippets:${host}`]) setHostSnippets(s[`snippets:${host}`].map((sn: Snippet) => ({ ...sn, scope: sn.scope || 'host' })))
    }).catch((err: any) => {
      console.error('[snippets] failed to load:', err?.message ?? err)
    })
  }, [host])

  function saveSnippet(snippet: Snippet) {
    const onError = (err: any) => console.error('[snippets] save failed:', err?.message ?? err)
    if (snippet.scope === 'global') {
      const next = [...globalSnippets, snippet]
      setGlobalSnippets(next)
      window.api.settings.set('snippets:global', next).catch(onError)
    } else {
      const next = [...hostSnippets, snippet]
      setHostSnippets(next)
      if (host !== undefined) window.api.settings.set(`snippets:${host}`, next).catch(onError)
    }
  }

  function deleteSnippet(id: string, scope: SnippetScope) {
    const onError = (err: any) => console.error('[snippets] delete failed:', err?.message ?? err)
    if (scope === 'global') {
      const next = globalSnippets.filter(s => s.id !== id)
      setGlobalSnippets(next)
      window.api.settings.set('snippets:global', next).catch(onError)
    } else {
      const next = hostSnippets.filter(s => s.id !== id)
      setHostSnippets(next)
      if (host !== undefined) window.api.settings.set(`snippets:${host}`, next).catch(onError)
    }
  }

  return { globalSnippets, hostSnippets, saveSnippet, deleteSnippet }
}
