import { utils } from 'ssh2'
import { isWholeEd25519Line } from '../sshKeyFormat'

type Options = Parameters<typeof utils.generateKeyPairSync>[1]

/** An ed25519 pair for a test, never one of ssh2's short ones (see generatePair in sshKeys), which would fail it at random. */
export function ed25519Pair(options?: Options): { private: string; public: string } {
  for (;;) {
    const pair = utils.generateKeyPairSync('ed25519', options)
    if (isWholeEd25519Line(pair.public)) return pair
  }
}
