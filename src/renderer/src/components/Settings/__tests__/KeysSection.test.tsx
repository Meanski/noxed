// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import KeysSection from '../KeysSection'
import { installWindowApi, seedStore } from '../../../__tests__/harness'
import { useAppStore } from '../../../store'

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

describe('KeysSection', () => {
  it('lists keys with type, size, comment and fingerprint', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockResolvedValue([workKey, lockedKey])
    seedStore({ isLocked: false })
    render(<KeysSection />)
    expect(await screen.findByText('SHA256:workfp')).toBeTruthy()
    expect(screen.getByText(/ED25519 256 · me@laptop/)).toBeTruthy()
    expect(screen.getByText(/ED25519 256 · passphrase/)).toBeTruthy()
  })

  it('shows an empty state and reports load failures', async () => {
    const api = installWindowApi()
    api.sshKeys.list.mockRejectedValueOnce(new Error('App is locked'))
    seedStore({ isLocked: false, notifications: [] })
    render(<KeysSection />)
    expect(await screen.findByText('No SSH keys in ~/.ssh yet.')).toBeTruthy()
    expect(useAppStore.getState().notifications.some((n) => n.message === 'App is locked')).toBe(true)
  })

  it('opens the generator and closes it when the app locks', async () => {
    installWindowApi()
    seedStore({ isLocked: false })
    render(<KeysSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Generate key' }))
    expect(await screen.findByText('Generate SSH key')).toBeTruthy()
    useAppStore.setState({ isLocked: true })
    await waitFor(() => expect(screen.queryByText('Generate SSH key')).toBeNull())
  })
})
