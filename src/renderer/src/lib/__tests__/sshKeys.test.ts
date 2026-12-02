import { describe, it, expect } from 'vitest'
import { describeKeyType, freeKeyName, speaksSsh } from '../sshKeys'

describe('describeKeyType', () => {
  it('names the type and size like ssh-keygen -l', () => {
    expect(describeKeyType({ type: 'ssh-ed25519', bits: 256, encrypted: false })).toBe('ED25519 256')
    expect(describeKeyType({ type: 'ssh-rsa', bits: 4096, encrypted: false })).toBe('RSA 4096')
    expect(describeKeyType({ type: 'ecdsa-sha2-nistp384', bits: 384, encrypted: false })).toBe('ECDSA 384')
  })

  it('flags encrypted keys and keys with no private half', () => {
    expect(describeKeyType({ type: 'ssh-ed25519', bits: 256, encrypted: true })).toBe('ED25519 256 · passphrase')
    expect(describeKeyType({ type: 'ssh-rsa', bits: null, encrypted: null })).toBe('RSA · public key only')
  })
})

describe('freeKeyName', () => {
  it('picks the first unused id_<type> name', () => {
    expect(freeKeyName('ed25519', [])).toBe('id_ed25519')
    expect(freeKeyName('ed25519', ['id_ed25519', 'id_ed25519_2'])).toBe('id_ed25519_3')
    expect(freeKeyName('rsa', ['id_ed25519'])).toBe('id_rsa')
  })
})

describe('speaksSsh', () => {
  it('is true for SSH and SFTP connections, including untyped legacy ones', () => {
    expect(speaksSsh({})).toBe(true)
    expect(speaksSsh({ type: 'sftp' })).toBe(true)
    expect(speaksSsh({ type: 'redis' })).toBe(false)
  })
})
