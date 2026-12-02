// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import SessionLogSection from '../SessionLogSection'
import { installWindowApi, seedStore } from '../../../__tests__/harness'

function setup(settings: Record<string, unknown> = {}) {
  const api = installWindowApi()
  seedStore({})
  const update = vi.fn()
  render(<SessionLogSection settings={{ sessionLogDefault: false, sessionLogRaw: false, sessionLogDir: '', ...settings }} update={update} />)
  return { api, update }
}

beforeEach(() => cleanup())

describe('SessionLogSection', () => {
  it('says plainly that keystrokes and hidden passwords are never recorded', () => {
    setup()
    expect(screen.getByText(/never your keystrokes, so passwords typed at sudo or other hidden prompts are not logged/)).toBeTruthy()
  })

  it('saves the recording and raw-output switches', () => {
    const { update } = setup()
    fireEvent.click(screen.getByLabelText('Record SSH sessions'))
    expect(update).toHaveBeenCalledWith('sessionLogDefault', true)
    fireEvent.click(screen.getByLabelText('Keep raw output'))
    expect(update).toHaveBeenCalledWith('sessionLogRaw', true)
  })

  it('shows the default folder and saves a new one through main, which validates it', async () => {
    const { api } = setup()
    const input = await screen.findByPlaceholderText('/home/me/Documents/noxed-logs')
    fireEvent.change(input, { target: { value: ' /home/me/logs ' } })
    fireEvent.blur(input)
    await waitFor(() => expect(api.sessionLog.setDir).toHaveBeenCalledWith('/home/me/logs'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows why a folder was refused', async () => {
    const { api } = setup()
    api.sessionLog.setDir.mockRejectedValueOnce(new Error('Path must be inside your home directory'))
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '/etc' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect((await screen.findByRole('alert')).textContent).toBe('Path must be inside your home directory')
  })
})
