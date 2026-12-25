/** What an address can answer besides a version. The first two come from nginx. */
export type Answer = Live | 'nothing here' | 'not running' | 'something else' | 'no answer';
export type Live = { deployNumber: number; commit: string };

/** Asks `/health`, because that is the one page that never asks for a password. */
export async function visit(address: string): Promise<Answer> {
  try {
    const response = await fetch(`https://${address}/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    return readAnswer(response.status, await response.text());
  } catch {
    return 'no answer';
  }
}

export function readAnswer(status: number, text: string): Answer {
  if (status === 404 && text.includes('Nothing here')) return 'nothing here';
  if (status === 503 && text.includes('Not running')) return 'not running';
  if (status !== 200) return 'something else';
  try {
    const { deployNumber, commit } = JSON.parse(text);
    if (typeof deployNumber === 'number') return { deployNumber, commit: String(commit) };
  } catch {
    // Another site has this address.
  }
  return 'something else';
}
