import { vi, type Mock } from 'vitest'
import { NotFoundError } from '../errors'

// A stand-in for the sshHop module, for tests of the handlers that use it.
// The real hop is covered by sshHop.test.ts.

export interface FakeHop {
  sshHostId: string
  host: string
  port: number
  socket: Mock
  listenLocally: Mock
  close: Mock
  explain: Mock
}

export const fakeHops: FakeHop[] = []

export function fakeSshHopModule() {
  return {
    parseSshHostId: vi.fn((raw: unknown) => {
      if (raw === undefined || raw === null || raw === '') return undefined
      if (raw === 'gone') throw new NotFoundError('The SSH host this connection goes through')
      return raw
    }),
    openSshHop: vi.fn((sshHostId: string | undefined, host: string, port: number) => {
      if (!sshHostId) return undefined
      const hop: FakeHop = {
        sshHostId,
        host,
        port,
        socket: vi.fn(() => ({ ready: Promise.resolve(), once: vi.fn() })),
        listenLocally: vi.fn(async () => 40555),
        close: vi.fn(),
        explain: vi.fn((err: Error, db: string) => new Error(`via SSH, ${db} failed: ${err.message}`)),
      }
      fakeHops.push(hop)
      return hop
    }),
  }
}
