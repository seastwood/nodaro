import ssh2 from 'ssh2'

/** Both halves can be read. */
export const sshKeyWorks = (k: { private: string | Buffer; public: string | Buffer }) =>
  !(ssh2.utils.parseKey(k.private) instanceof Error) && !(ssh2.utils.parseKey(k.public) instanceof Error)

/**
 * A new ed25519 key pair for SSH. ssh2 drops the zero bytes a public key happens to start with (about
 * one key in 256), and then nothing can read the pair: such a pair is made again.
 */
export function newSshKey(comment?: string): { private: string; public: string } {
  for (;;) {
    const k = ssh2.utils.generateKeyPairSync('ed25519', comment ? { comment } : {})
    if (sshKeyWorks(k)) return k
  }
}
