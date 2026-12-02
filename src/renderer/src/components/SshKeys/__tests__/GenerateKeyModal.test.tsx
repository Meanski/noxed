// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import GenerateKeyModal from '../GenerateKeyModal'
import { installWindowApi, makeSession, seedStore } from '../../../__tests__/harness'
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

describe('GenerateKeyModal', () => {
  const renderModal = (existingNames: string[] = []) => {
    let generated = 0
    render(<GenerateKeyModal existingNames={existingNames} onGenerated={() => { generated++ }} onClose={() => {}} />)
    return { generatedCount: () => generated }
  }

  it('suggests a free name that follows the key type', async () => {
    installWindowApi()
    seedStore({ sessions: [] })
    renderModal(['id_ed25519'])
    const name = screen.getByLabelText('File name in ~/.ssh') as HTMLInputElement
    expect(name.value).toBe('id_ed25519_2')
    fireEvent.click(screen.getByLabelText('RSA 4096'))
    expect(name.value).toBe('id_rsa')
    expect(await screen.findByPlaceholderText('me@laptop')).toBeTruthy()
  })

  it('needs matching passphrases before generating', () => {
    installWindowApi()
    seedStore({ sessions: [] })
    renderModal()
    fireEvent.change(screen.getByLabelText('Passphrase (optional)'), { target: { value: 'secret1' } })
    fireEvent.change(screen.getByLabelText('Confirm passphrase'), { target: { value: 'secret2' } })
    expect(screen.getByText("The passphrases don't match.")).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Generate' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('generates, then sets the key on a chosen connection', async () => {
    const api = installWindowApi()
    api.sshKeys.generate.mockResolvedValue(workKey)
    const prod = makeSession({ id: 'prod', label: 'Prod', authType: 'password' })
    api.sessions.update.mockResolvedValue({ ...prod, authType: 'key', keyPath: workKey.privateKeyPath })
    seedStore({ sessions: [prod, makeSession({ id: 'cache', type: 'redis', label: 'Cache' })] })
    const { generatedCount } = renderModal()

    fireEvent.change(screen.getByLabelText('File name in ~/.ssh'), { target: { value: 'work' } })
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: ' me@laptop ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))

    expect(await screen.findByText('Key created')).toBeTruthy()
    expect(api.sshKeys.generate).toHaveBeenCalledWith({ name: 'work', type: 'ed25519', passphrase: '', comment: 'me@laptop' })
    expect(generatedCount()).toBe(1)
    expect(screen.getByText('SHA256:workfp')).toBeTruthy()

    const select = screen.getByLabelText('Use this key for a connection') as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual(['Choose a connection…', 'Prod'])
    fireEvent.change(select, { target: { value: 'prod' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use key' }))
    await waitFor(() => expect(api.sessions.update).toHaveBeenCalledWith('prod', { authType: 'key', keyPath: '/home/me/.ssh/work' }))
    expect(await screen.findByText(/Prod now logs in with work/)).toBeTruthy()
    expect(useAppStore.getState().sessions.find((s) => s.id === 'prod')?.keyPath).toBe('/home/me/.ssh/work')
  })

  it('points passphrase-protected keys at the agent instead', async () => {
    const api = installWindowApi()
    api.sshKeys.generate.mockResolvedValue(lockedKey)
    seedStore({ sessions: [makeSession()] })
    renderModal()
    fireEvent.change(screen.getByLabelText('Passphrase (optional)'), { target: { value: 'secret1' } })
    fireEvent.change(screen.getByLabelText('Confirm passphrase'), { target: { value: 'secret1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    expect(await screen.findByText(/ssh-add \/home\/me\/.ssh\/locked/)).toBeTruthy()
    expect(screen.queryByLabelText('Use this key for a connection')).toBeNull()
  })

  it('shows why generation failed', async () => {
    const api = installWindowApi()
    api.sshKeys.generate.mockRejectedValue(new Error("Error invoking remote method 'sshkeys:generate': ValidationError: id_ed25519 already exists"))
    seedStore({ sessions: [] })
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    expect((await screen.findByRole('alert')).textContent).toBe('id_ed25519 already exists')
  })
})
