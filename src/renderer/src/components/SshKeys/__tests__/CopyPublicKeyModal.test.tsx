// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import CopyPublicKeyModal from '../CopyPublicKeyModal'
import { installWindowApi, makeSession, seedStore } from '../../../__tests__/harness'

const workKey = {
  name: 'work',
  privateKeyPath: '/home/me/.ssh/work',
  publicKeyPath: '/home/me/.ssh/work.pub',
  type: 'ssh-ed25519',
  bits: 256,
  fingerprint: 'SHA256:workfp',
  comment: 'me@laptop',
  encrypted: false,
}
const lockedKey = { ...workKey, name: 'locked', privateKeyPath: '/home/me/.ssh/locked', publicKeyPath: null, encrypted: true, fingerprint: 'SHA256:lockedfp', comment: '' }

beforeEach(() => cleanup())

describe('CopyPublicKeyModal', () => {
  const prod = makeSession({ id: 'prod', label: 'Prod' })

  it('installs the chosen public key and reports success', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockResolvedValue([lockedKey, workKey])
    api.sshKeys.install.mockResolvedValue({ status: 'installed', host: 'Prod' })
    seedStore({ sessions: [prod] })
    render(<CopyPublicKeyModal sessionId="prod" onClose={() => {}} />)
    const select = await screen.findByLabelText('Key') as HTMLSelectElement
    // Only keys with a .pub file can be installed.
    expect([...select.options].map((o) => o.value)).toEqual(['/home/me/.ssh/work.pub'])
    fireEvent.click(screen.getByRole('button', { name: 'Copy key' }))
    expect((await screen.findByRole('status')).textContent).toBe('Added to ~/.ssh/authorized_keys on Prod.')
    expect(api.sshKeys.install).toHaveBeenCalledWith('prod', '/home/me/.ssh/work.pub')
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  })

  it('says when the key was already there', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockResolvedValue([workKey])
    api.sshKeys.install.mockResolvedValue({ status: 'already-present', host: 'Prod' })
    seedStore({ sessions: [prod] })
    render(<CopyPublicKeyModal sessionId="prod" onClose={() => {}} />)
    await screen.findByLabelText('Key')
    fireEvent.click(screen.getByRole('button', { name: 'Copy key' }))
    expect((await screen.findByRole('status')).textContent).toMatch(/already has this key/)
  })

  it('shows a clear error and lets you retry', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockResolvedValue([workKey])
    api.sshKeys.install.mockRejectedValue(new Error("Error invoking remote method 'sshkeys:install': ConnectionError: Could not create ~/.ssh on the server: Permission denied"))
    seedStore({ sessions: [prod] })
    render(<CopyPublicKeyModal sessionId="prod" onClose={() => {}} />)
    await screen.findByLabelText('Key')
    fireEvent.click(screen.getByRole('button', { name: 'Copy key' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not create ~/.ssh on the server: Permission denied')
    expect(screen.getByRole('button', { name: 'Copy key' })).toBeTruthy()
  })

  it('explains when there is no public key to copy', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockResolvedValue([lockedKey])
    seedStore({ sessions: [prod] })
    render(<CopyPublicKeyModal sessionId="prod" onClose={() => {}} />)
    expect(await screen.findByText(/No public keys in ~\/.ssh/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Copy key' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
