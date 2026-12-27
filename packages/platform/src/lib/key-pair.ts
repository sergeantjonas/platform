import { generateKeyPairSync, randomBytes } from 'node:crypto';

const KIND = 'ssh-ed25519';

/**
 * Makes a key pair for ssh, in memory only. `ssh-keygen` can only write the private
 * half to a file, and that stays behind when someone stops the command right then.
 * It is in OpenSSH's own form, because the ssh on GitHub's machine (9.6) refuses the
 * one that Node writes.
 */
export function makeKeyPair(): { publicKey: string; privateKey: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  const { d = '', x = '' } = privateKey.export({ format: 'jwk' });
  const [secret, open] = [Buffer.from(d, 'base64url'), Buffer.from(x, 'base64url')];

  const publicHalf = Buffer.concat([text(KIND), text(open)]);
  // The same number twice. With a password, that shows whether it was the right one.
  const check = randomBytes(4);
  const comment = text('');
  const both = Buffer.concat([
    ...[check, check, publicHalf, text(Buffer.concat([secret, open])), comment],
  ]);
  const padding = Buffer.from(Array.from({ length: -both.length & 7 }, (_, index) => index + 1));
  const file = Buffer.concat([
    Buffer.from('openssh-key-v1\0'),
    // No cipher, no password, and nothing about either.
    ...[text('none'), text('none'), text('')],
    number(1),
    text(publicHalf),
    text(Buffer.concat([both, padding])),
  ]);
  const lines = file.toString('base64').match(/.{1,70}/g) ?? [];
  const name = 'OPENSSH PRIVATE KEY';
  return {
    publicKey: `${KIND} ${publicHalf.toString('base64')}`,
    privateKey: [`-----BEGIN ${name}-----`, ...lines, `-----END ${name}-----`, ''].join('\n'),
  };
}

function number(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

/** With its length in front, as every text in this form has. */
function text(value: string | Buffer): Buffer {
  const bytes = Buffer.from(value as string);
  return Buffer.concat([number(bytes.length), bytes]);
}
