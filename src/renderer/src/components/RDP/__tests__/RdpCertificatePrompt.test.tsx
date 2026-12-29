// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react'
import RdpCertificatePrompt from '../RdpCertificatePrompt'
import { installWindowApi, seedStore } from '../../../__tests__/harness'
import { useAppStore } from '../../../store'

type Prompt = Parameters<Parameters<Window['api']['rdpCertificates']['onPrompt']>[0]>[0]

const prompt = (over: Partial<Prompt> = {}): Prompt => ({
  requestId: 'req-1',
  host: 'win-pc',
  port: 3389,
  status: 'new',
  fingerprint: 'AA:BB',
  thumbprint: 'ccdd',
  knownFingerprint: null,
  names: ['WIN-PC'],
  issuer: 'WIN-PC',
  selfSigned: true,
  validFrom: '2026-12-29T09:29:52.000Z',
  validTo: '2027-06-29T09:29:52.000Z',
  nameMismatch: false,
  expired: false,
  ...over,
})

function setup() {
  let emitPrompt: (p: Prompt) => void = () => {}
  let emitDismiss: (id: string) => void = () => {}
  const api = installWindowApi({
    rdpCertificates: {
      onPrompt: vi.fn((cb: (p: Prompt) => void) => { emitPrompt = cb; return () => {} }),
      onDismiss: vi.fn((cb: (id: string) => void) => { emitDismiss = cb; return () => {} }),
    },
  })
  seedStore({ isLocked: false })
  render(<RdpCertificatePrompt />)
  return {
    api,
    ask: (p: Prompt) => act(() => emitPrompt(p)),
    dismiss: (id: string) => act(() => emitDismiss(id)),
  }
}

const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => cleanup())

describe('RdpCertificatePrompt', () => {
  it('shows what identifies an unknown PC and sends the decision', () => {
    const { api, ask } = setup()
    ask(prompt())
    expect(screen.getByText('Trust win-pc:3389?')).toBeTruthy()
    for (const text of ['AA:BB', 'ccdd', 'WIN-PC', /itself/]) expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText(/isn't the address/)).toBeNull()
    fireEvent.click(button('Trust and connect'))
    expect(api.rdpCertificates.respond).toHaveBeenCalledWith('req-1', 'trust')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('warns about a changed certificate, with cancelling as the default', () => {
    const { api, ask } = setup()
    ask(prompt({ status: 'changed', knownFingerprint: '11:22' }))
    expect(screen.getByText('Certificate changed for win-pc:3389')).toBeTruthy()
    expect(screen.getByText(/Someone could be intercepting/)).toBeTruthy()
    expect(screen.getByText('11:22')).toBeTruthy()
    expect(document.activeElement).toBe(button('Cancel connection'))
    fireEvent.click(button('Replace and connect'))
    expect(api.rdpCertificates.respond).toHaveBeenCalledWith('req-1', 'trust')
  })

  it('points out an expired certificate and one for another name', () => {
    const { ask } = setup()
    ask(prompt({ expired: true, nameMismatch: true }))
    expect(screen.getByText(/expired/)).toBeTruthy()
    expect(screen.getByText(/isn't the address you connected to/)).toBeTruthy()
  })

  it('refuses on Escape', () => {
    const { api, ask } = setup()
    ask(prompt())
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(api.rdpCertificates.respond).toHaveBeenCalledWith('req-1', 'reject')
  })

  it('closes when main withdraws the question', () => {
    const { api, ask, dismiss } = setup()
    ask(prompt())
    dismiss('req-1')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.rdpCertificates.respond).not.toHaveBeenCalled()
  })

  it('stays behind the lock screen', () => {
    const { ask } = setup()
    ask(prompt())
    act(() => useAppStore.setState({ isLocked: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => useAppStore.setState({ isLocked: false }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('asks again when main refused the answer', async () => {
    const { api, ask } = setup()
    api.rdpCertificates.respond.mockRejectedValueOnce(new Error('Unlock noxed to trust a certificate'))
    ask(prompt())
    fireEvent.click(button('Connect once'))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
  })
})
