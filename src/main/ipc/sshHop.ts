import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { Duplex } from 'node:stream'
import type { ClientChannel } from 'ssh2'
import { openJumpThroughShared, validateSshSessionId } from './sshPool'
import { getSessionById } from './sessions'
import { ConnectionError, NotFoundError, SshHopError, toMessage } from './errors'
import { pipeBoth } from './duplex'

// Database and Redis connections that go "through SSH host X". Every
// channel rides on the shared, already-authenticated connection to X from
// sshPool; nothing here ever logs in by itself, so a database pool reopening
// sockets can't add logins for fail2ban to count.

const liveHops = new Set<SshHop>()

/**
 * Validates an optional "connect through SSH host" reference from the
 * renderer: absent means a direct connection; otherwise it must name a saved
 * SSH connection that still exists.
 */
export function parseSshHostId(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  try {
    return validateSshSessionId(raw)
  } catch (err) {
    if (err instanceof NotFoundError) throw new NotFoundError('The SSH host this connection goes through (edit the connection to pick another)')
    throw err
  }
}

/** True for addresses a socket on this machine connects from. */
export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  return address === '::1' || /^(::ffff:)?127\./.test(address)
}

/**
 * A socket-shaped stream over an SSH channel that may still be opening, for
 * drivers that take a custom stream. pg calls connect() and waits for
 * 'connect'; mysql2 just writes; ioredis wants an open stream (await
 * `ready`). Writes made before the channel opens wait for it.
 */
export class ChannelSocket extends Duplex {
  connecting = true
  /** Settles when the channel has opened or failed to. */
  ready!: Promise<void>
  private channel: ClientChannel | null = null
  private whenOpen: (() => void) | null = null

  private constructor() {
    super({ allowHalfOpen: false })
  }

  /** The socket is returned at once (drivers need it synchronously); the channel opens behind it. */
  static open(open: () => Promise<ClientChannel>): ChannelSocket {
    const socket = new ChannelSocket()
    socket.ready = open().then(
      (channel) => socket.attach(channel),
      (err: unknown) => {
        socket.destroy(err instanceof Error ? err : new SshHopError(toMessage(err)))
        throw err
      },
    )
    // The failure reaches the driver as an 'error' event; `ready` is only
    // awaited by callers that hand the socket over once it's open.
    socket.ready.catch(() => undefined)
    return socket
  }

  private attach(channel: ClientChannel): void {
    if (this.destroyed) {
      channel.destroy()
      return
    }
    this.channel = channel
    this.connecting = false
    channel.on('data', (chunk: Buffer) => {
      if (!this.push(chunk)) channel.pause()
    })
    channel.on('end', () => this.push(null))
    channel.on('error', (err: Error) => this.destroy(err))
    channel.on('close', () => this.destroy())
    const pending = this.whenOpen
    this.whenOpen = null
    pending?.()
    this.emit('connect')
  }

  override _write(chunk: Buffer, encoding: BufferEncoding, callback: (err?: Error | null) => void): void {
    const channel = this.channel
    if (!channel) {
      this.whenOpen = () => this._write(chunk, encoding, callback)
      return
    }
    if (channel.write(chunk, encoding)) callback()
    else channel.once('drain', () => callback())
  }

  override _final(callback: (err?: Error | null) => void): void {
    const channel = this.channel
    if (!channel) {
      this.whenOpen = () => this._final(callback)
      return
    }
    channel.end()
    callback()
  }

  override _read(): void {
    this.channel?.resume()
  }

  override _destroy(err: Error | null, callback: (err?: Error | null) => void): void {
    this.channel?.destroy()
    callback(err)
  }

  // net.Socket methods the drivers call; an SSH channel has no such knobs
  // (the shared connection keeps itself alive).
  connect(): this { return this }
  setNoDelay(): this { return this }
  setKeepAlive(): this { return this }
  setTimeout(): this { return this }
  ref(): this { return this }
  unref(): this { return this }
}

/**
 * The SSH side of one database or Redis connection: channels to
 * `destHost:destPort` as resolved on the SSH server, plus (for drivers that
 * only dial TCP) a private loopback listener. close() releases everything.
 */
export class SshHop {
  /** The SSH side's latest failure, so a driver's vaguer error can be blamed on the right hop. */
  lastError: SshHopError | undefined
  private readonly label: string
  private readonly channels = new Map<ClientChannel, (destroy: boolean) => void>()
  private readonly localSockets = new Set<Socket>()
  private server: Server | null = null
  private listening: Promise<number> | null = null
  private closed = false

  constructor(
    private readonly sessionId: string,
    private readonly destHost: string,
    private readonly destPort: number,
  ) {
    const session = getSessionById(sessionId)
    this.label = session?.label || session?.host || sessionId
    liveHops.add(this)
  }

  /** A stream to the destination, for drivers that accept one (pg, mysql2, ioredis). */
  socket(): ChannelSocket {
    return ChannelSocket.open(() => this.openChannel())
  }

  /**
   * Starts (once) a listener on 127.0.0.1 at a free port that forwards each
   * connection to the destination, for drivers that can only dial TCP
   * (tedious, mongodb). Resolves to the port.
   */
  listenLocally(): Promise<number> {
    this.listening ??= this.startListener()
    return this.listening
  }

  /** The error to report when the database behind the hop fails to connect. */
  explain(err: unknown, database: string): Error {
    if (err instanceof SshHopError) return err
    if (this.lastError) return this.lastError
    return new ConnectionError(
      `Reached ${this.destHost}:${this.destPort} through SSH host "${this.label}", but ${database} failed: ${toMessage(err)}`,
      { cause: err },
    )
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    liveHops.delete(this)
    this.server?.close()
    for (const socket of this.localSockets) socket.destroy()
    for (const release of this.channels.values()) release(true)
  }

  private hopError(message: string, cause?: unknown): SshHopError {
    return new SshHopError(`SSH host "${this.label}": ${message}`, cause === undefined ? undefined : { cause })
  }

  private async openChannel(): Promise<ClientChannel> {
    if (this.closed) throw this.hopError('the connection was closed')
    let opened: Awaited<ReturnType<typeof openJumpThroughShared>>
    try {
      opened = await openJumpThroughShared(this.sessionId, this.destHost, this.destPort)
    } catch (err) {
      this.lastError = this.hopError(toMessage(err), err)
      throw this.lastError
    }
    const { upstream, sock } = opened
    if (this.closed) {
      sock.destroy()
      upstream.dispose()
      throw this.hopError('the connection was closed')
    }
    this.lastError = undefined
    const release = (destroy: boolean) => {
      if (!this.channels.delete(sock)) return
      if (destroy) sock.destroy()
      upstream.dispose()
    }
    this.channels.set(sock, release)
    sock.once('close', () => release(false))
    return sock
  }

  private async startListener(): Promise<number> {
    if (this.closed) throw this.hopError('the connection was closed')
    const server = createServer((socket) => this.acceptLocal(socket))
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', (err) => reject(this.hopError(`could not open a local port: ${toMessage(err)}`, err)))
      server.listen(0, '127.0.0.1', () => resolve())
    })
    return (server.address() as AddressInfo).port
  }

  private acceptLocal(socket: Socket): void {
    // The listener is bound to 127.0.0.1 already; checking again keeps this
    // authenticated hop from ever serving another machine.
    if (this.closed || !isLoopbackAddress(socket.remoteAddress)) {
      socket.destroy()
      return
    }
    this.localSockets.add(socket)
    socket.on('close', () => this.localSockets.delete(socket))
    socket.on('error', () => socket.destroy())
    this.openChannel().then(
      (channel) => {
        if (socket.destroyed) channel.destroy()
        else pipeBoth(socket, channel)
      },
      // lastError keeps the reason for explain(); the driver sees a closed socket.
      () => socket.destroy(),
    )
  }
}

/** A hop for a validated reference, or none for a direct connection. */
export function openSshHop(sshHostId: string | undefined, destHost: string, destPort: number): SshHop | undefined {
  return sshHostId ? new SshHop(sshHostId, destHost, destPort) : undefined
}

/** Closes every hop still open (app quit). */
export function disposeAllSshHops(): void {
  for (const hop of liveHops) {
    try {
      hop.close()
    } catch (err) {
      // One hop failing to close must not strand the rest on shutdown
      console.error(`[ssh-hop] close: ${toMessage(err)}`)
    }
  }
}
