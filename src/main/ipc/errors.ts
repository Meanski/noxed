export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

/** The server refused every authentication method offered (as opposed to noxed being locked). */
export class AuthRejectedError extends AuthError {
  constructor(message: string) {
    super(message)
    this.name = 'AuthRejectedError'
  }
}

/**
 * The user cancelled a login prompt or let it time out. Nothing was sent to the
 * server, so unlike AuthRejectedError it doesn't count as a failed attempt.
 */
export class AuthCancelledError extends AuthError {
  constructor(message: string) {
    super(message)
    this.name = 'AuthCancelledError'
  }
}

export class ConnectionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ConnectionError'
  }
}

/** The SSH hop in front of a database or Redis failed, as opposed to the server behind it. */
export class SshHopError extends ConnectionError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SshHopError'
  }
}

export class NotFoundError extends Error {
  constructor(resource: string) {
    super(`${resource} not found`)
    this.name = 'NotFoundError'
  }
}

export class OwnershipError extends Error {
  constructor(resource: string) {
    super(`${resource} belongs to another window`)
    this.name = 'OwnershipError'
  }
}

export function toMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  return 'Unknown error'
}
