// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import ConnectionScreen from '../ConnectionScreen'

const base = { name: 'LM-Prod', detail: 'PostgreSQL · app on db:5432', icon: null, color: '#10B981' }

describe('ConnectionScreen', () => {
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('names the connection and the SSH host it goes through', () => {
    render(<ConnectionScreen {...base} via="Bastion" onRetry={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toBe('Connecting to LM-Prod')
    expect(screen.getByText('through Bastion')).toBeTruthy()
    expect(screen.queryByText('Retry')).toBeNull()
  })

  it('says how long it has waited once that is more than a few seconds', () => {
    vi.useFakeTimers()
    render(<ConnectionScreen {...base} onRetry={vi.fn()} onClose={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(4000) })
    expect(screen.queryByText(/Still trying/)).toBeNull()
    act(() => { vi.advanceTimersByTime(3000) })
    expect(screen.getByText('Still trying, 7s')).toBeTruthy()
  })

  it('shows the error with retry and close', () => {
    const onRetry = vi.fn(), onClose = vi.fn()
    render(<ConnectionScreen {...base} error="ECONNREFUSED" onRetry={onRetry} onClose={onClose} />)
    expect(screen.getByRole('alert').textContent).toBe('Couldn’t connect to LM-Prod')
    expect(screen.getByText('ECONNREFUSED')).toBeTruthy()
    fireEvent.click(screen.getByText('Retry'))
    fireEvent.click(screen.getByText('Close tab'))
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })
})
