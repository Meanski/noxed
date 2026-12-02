import { useEffect, useId, useState } from 'react'
import Modal, { ModalButton } from '../Modal'
import { hostWithPort, ipcErrorMessage } from '../../lib/format'
import { useAppStore } from '../../store'
import { withRequest, withoutRequest } from '../../lib/requestQueue'

type KeyboardAuthRequest = Parameters<Parameters<Window['api']['kbdAuth']['onPrompt']>[0]>[0]

interface PromptFormProps {
  request: KeyboardAuthRequest
  onSubmit: (answers: string[]) => void
  onCancel: () => void
}

// Keyed by request id, so answers typed for one prompt never carry into the next.
function PromptForm({ request, onSubmit, onCancel }: Readonly<PromptFormProps>) {
  const formId = useId()
  const [answers, setAnswers] = useState<string[]>(() => request.prompts.map(() => ''))
  const target = `${request.username}@${hostWithPort(request.host, request.port)}`

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    onSubmit(answers)
    setAnswers(request.prompts.map(() => ''))
  }

  return (
    <Modal
      title={`Sign in to ${request.connection}`}
      onClose={onCancel}
      footer={
        <>
          <ModalButton onClick={onCancel}>Cancel</ModalButton>
          <ModalButton variant="primary" type="submit" form={formId}>Continue</ModalButton>
        </>
      }
    >
      {/* Everything below except `target` is server-supplied text, rendered as plain text. */}
      <p className="break-all" style={{ color: 'var(--nox-text-2)' }}>{target}</p>
      {request.name && <p className="font-medium break-words" style={{ color: 'var(--nox-text)' }}>{request.name}</p>}
      {request.instructions && <p className="whitespace-pre-wrap break-words">{request.instructions}</p>}
      <form id={formId} onSubmit={submit} className="space-y-3">
        {request.prompts.map((p, i) => (
          <label key={i} className="block">
            <span className="block text-[11px] mb-1 break-words" style={{ color: 'var(--nox-text-2)' }}>
              {p.prompt || `Answer ${i + 1}`}
            </span>
            <input
              type={p.echo ? 'text' : 'password'}
              value={answers[i]}
              onChange={(e) => setAnswers((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))}
              autoComplete={p.echo ? 'off' : 'one-time-code'}
              spellCheck={false}
              data-autofocus={i === 0 ? '' : undefined}
              className="w-full px-2.5 py-1.5 rounded-md text-[12.5px] font-['JetBrains_Mono'] outline-none"
              style={{ background: 'var(--nox-sidebar)', color: 'var(--nox-text)', border: '1px solid var(--nox-border)' }}
            />
          </label>
        ))}
      </form>
      <p className="text-[11px]">A wrong answer ends this login; noxed won&apos;t retry it on its own.</p>
    </Modal>
  )
}

// Main asks when an SSH server wants a verification code or another answer
// noxed can't give from saved credentials. Prompts queue like host-key prompts.
export default function KeyboardAuthPrompt() {
  const [queue, setQueue] = useState<KeyboardAuthRequest[]>([])
  const isLocked = useAppStore((s) => s.isLocked)

  useEffect(() => {
    const offPrompt = window.api.kbdAuth.onPrompt((prompt) => setQueue((q) => [...q, prompt]))
    const offDismiss = window.api.kbdAuth.onDismiss((requestId) => setQueue(withoutRequest(requestId)))
    return () => {
      offPrompt()
      offDismiss()
    }
  }, [])

  const current = queue[0]
  if (!current || isLocked) return null

  const respond = (answers: string[] | null) => {
    setQueue(withoutRequest(current.requestId))
    const answered = current
    window.api.kbdAuth.respond(answered.requestId, answers).catch((err: unknown) => {
      useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not send the login answer') })
      // Main still holds the request (e.g. it just auto-locked), so bring the
      // prompt back to answer again or cancel.
      if (answers !== null) setQueue(withRequest(answered))
    })
  }

  return <PromptForm key={current.requestId} request={current} onSubmit={respond} onCancel={() => respond(null)} />
}
