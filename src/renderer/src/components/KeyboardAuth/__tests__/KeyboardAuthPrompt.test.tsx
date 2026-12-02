// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react'
import KeyboardAuthPrompt from '../KeyboardAuthPrompt'
import { installWindowApi, seedStore } from '../../../__tests__/harness'
import { useAppStore } from '../../../store'

type Prompt = Parameters<Parameters<Window['api']['kbdAuth']['onPrompt']>[0]>[0]

const newPrompt = (over: Partial<Prompt> = {}): Prompt => ({
  requestId: 'req-1',
  connection: 'Bastion',
  host: 'bastion.example.com',
  port: 22,
  username: 'deploy',
  name: '',
  instructions: '',
  prompts: [{ prompt: 'Verification code:', echo: false }],
  ...over,
})

function setup() {
  let emitPrompt: (p: Prompt) => void = () => {}
  let emitDismiss: (id: string) => void = () => {}
  const api = installWindowApi({
    kbdAuth: {
      onPrompt: vi.fn((cb: (p: Prompt) => void) => { emitPrompt = cb; return () => {} }),
      onDismiss: vi.fn((cb: (id: string) => void) => { emitDismiss = cb; return () => {} }),
    },
  })
  seedStore({ isLocked: false })
  render(<KeyboardAuthPrompt />)
  return {
    api,
    prompt: (p: Prompt) => act(() => emitPrompt(p)),
    dismiss: (id: string) => act(() => emitDismiss(id)),
  }
}

beforeEach(() => cleanup())

describe('KeyboardAuthPrompt', () => {
  it('renders nothing until main asks', () => {
    setup()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('masks hidden prompts, shows echoed ones, and sends the answers in order', () => {
    const { api, prompt } = setup()
    prompt(newPrompt({ prompts: [{ prompt: 'Verification code:', echo: false }, { prompt: 'Option (1-3):', echo: true }] }))
    expect(screen.getByRole('dialog', { name: 'Sign in to Bastion' })).toBeTruthy()
    expect(screen.getByText('deploy@bastion.example.com')).toBeTruthy()
    const code = screen.getByLabelText('Verification code:') as HTMLInputElement
    const option = screen.getByLabelText('Option (1-3):') as HTMLInputElement
    expect(code.type).toBe('password')
    expect(option.type).toBe('text')
    expect(document.activeElement).toBe(code)
    fireEvent.change(code, { target: { value: '123456' } })
    fireEvent.change(option, { target: { value: '1' } })
    fireEvent.click(screen.getByText('Continue'))
    expect(api.kbdAuth.respond).toHaveBeenCalledWith('req-1', ['123456', '1'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders server text as text, never as markup', () => {
    const { prompt } = setup()
    prompt(newPrompt({ name: '<b>Duo</b>', instructions: '<img src=x onerror=alert(1)>\nPick one' }))
    expect(screen.getByText('<b>Duo</b>')).toBeTruthy()
    expect(document.querySelector('dialog img')).toBeNull()
    expect(document.querySelector('dialog b')).toBeNull()
  })

  it('cancels with the button or Escape', () => {
    const { api, prompt } = setup()
    prompt(newPrompt({ requestId: 'a' }))
    prompt(newPrompt({ requestId: 'b', connection: 'Second' }))
    fireEvent.click(screen.getByText('Cancel'))
    expect(api.kbdAuth.respond).toHaveBeenCalledWith('a', null)
    expect(screen.getByRole('dialog', { name: 'Sign in to Second' })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(api.kbdAuth.respond).toHaveBeenCalledWith('b', null)
  })

  it('never carries typed answers into the next prompt', () => {
    const { prompt } = setup()
    prompt(newPrompt({ requestId: 'a' }))
    prompt(newPrompt({ requestId: 'b' }))
    fireEvent.change(screen.getByLabelText('Verification code:'), { target: { value: '111111' } })
    fireEvent.click(screen.getByText('Continue'))
    expect((screen.getByLabelText('Verification code:') as HTMLInputElement).value).toBe('')
  })

  it('holds prompts behind the lock screen', () => {
    const { prompt } = setup()
    act(() => useAppStore.setState({ isLocked: true }))
    prompt(newPrompt())
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => useAppStore.setState({ isLocked: false }))
    expect(screen.getByRole('dialog', { name: 'Sign in to Bastion' })).toBeTruthy()
  })

  it('drops a prompt main has withdrawn', () => {
    const { prompt, dismiss } = setup()
    prompt(newPrompt())
    dismiss('req-1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports a refused answer and brings the prompt back', async () => {
    const { api, prompt } = setup()
    api.kbdAuth.respond.mockRejectedValueOnce(new Error('Unlock noxed to answer the login prompt'))
    prompt(newPrompt())
    fireEvent.click(screen.getByText('Continue'))
    await waitFor(() =>
      expect(useAppStore.getState().notifications.some((n) => n.message === 'Unlock noxed to answer the login prompt')).toBe(true),
    )
    expect(await screen.findByRole('dialog', { name: 'Sign in to Bastion' })).toBeTruthy()
  })
})
