import { readFile } from 'node:fs/promises';

const ANSWER_MS = 10_000;
const UNKNOWN_MESSAGE = 10_008;
/** Discord shows no preview of a link. */
const SUPPRESS_EMBEDS = 1 << 2;

export type WayOut = 'Discord' | 'healthchecks.io';

/** Where to find them. A test and a trial have their own. */
export type Places = {
  /** The file with the addresses, as `{ "discord", "owner", "check" }`. */
  file: string;
  discord?: string;
  healthchecks?: string;
};

export type Discord = {
  /** Asks whether the address still exists. That sends nothing. */
  look: () => Promise<void>;
  /** Mentions the owner, and returns what Discord calls the message. */
  post: (text: string) => Promise<string>;
  /** Mentions nobody. Returns false when someone removed the message. */
  change: (id: string, text: string) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
};

const WEBHOOK =
  /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)$/;
const CHECK = /^https:\/\/hc-ping\.com\/([0-9a-f-]{36})$/;

/**
 * Reads the addresses each time, so that a new one needs no new container. Throws when
 * one is wrong, without what it is: who has it can write to the owner, or keep the mail away.
 */
export async function readWaysOut({
  file,
  discord: discordAt = 'https://discord.com',
  healthchecks = 'https://hc-ping.com',
}: Places): Promise<{ discord: Discord; ping: () => Promise<void> }> {
  const { discord, owner, check } = await readFile(file, 'utf8')
    .then((text) => JSON.parse(text) ?? {})
    .catch(() => {
      // The parser would quote a part of it.
      throw new Error(`${file} is not there, or is not valid JSON`);
    });
  const [, id, token] = WEBHOOK.exec(discord) ?? [];
  if (!id) throw new Error(`"discord" in ${file} is not the address of a webhook`);
  // As a number it would be rounded, to the id of someone else.
  if (typeof owner !== 'string' || !/^\d{17,20}$/.test(owner)) {
    throw new Error(`"owner" in ${file} is not the id of a user, between quotes`);
  }
  const [, uuid] = CHECK.exec(check) ?? [];
  if (!uuid) throw new Error(`"check" in ${file} is not a ping address of healthchecks.io`);
  return {
    discord: openDiscord(`${discordAt}/api/v10/webhooks/${id}/${token}`, owner),
    ping: () => ping(`${healthchecks}/${uuid}`),
  };
}

function openDiscord(address: string, owner: string): Discord {
  async function ask(method: string, path = '', body?: object) {
    const { status, text } = await request(`${address}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'user-agent': 'DiscordBot (https://github.com/sergeantjonas/platform, 1)',
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    const { id, code } = parse(text);
    if (status >= 200 && status < 300) return { id };
    if (code === UNKNOWN_MESSAGE) return { isMissing: true };
    throw new Error(`it answered ${status}, code ${code ?? 'none'}`);
  }
  const bodyOf = (content: string, users: string[]) => ({
    content,
    // Whatever the text holds, Discord notifies nobody else.
    allowed_mentions: { parse: [], users },
    flags: SUPPRESS_EMBEDS,
  });
  /** Something between here and Discord can answer in its name. */
  const idIn = ({ id }: { id?: unknown }): string => {
    if (typeof id !== 'string') throw new Error('it answered without an id');
    return id;
  };
  return {
    look: async () => void idIn(await ask('GET')),
    post: async (text) =>
      idIn(await ask('POST', '?wait=true', bodyOf(`<@${owner}> ${text}`, [owner]))),
    change: async (id, text) =>
      !(await ask('PATCH', `/messages/${id}`, bodyOf(text, []))).isMissing,
    remove: async (id) => void (await ask('DELETE', `/messages/${id}`)),
  };
}

async function ping(address: string): Promise<void> {
  const { status, text } = await request(address, { method: 'POST' });
  // It also says 200 when it does not know the check, with more behind the OK.
  if (status !== 200 || text.trim() !== 'OK') {
    throw new Error(`it answered ${status} ${text.trim().slice(0, 100)}`.trim());
  }
}

/** Throws without the address, which is a secret. */
async function request(address: string, init: RequestInit) {
  try {
    const signal = AbortSignal.timeout(ANSWER_MS);
    const response = await fetch(address, { ...init, redirect: 'error', signal });
    return { status: response.status, text: await response.text() };
  } catch (error) {
    const { name, cause } = error as Error;
    const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
    throw new Error(`it gave no answer (${typeof code === 'string' ? code : name})`);
  }
}

function parse(text: string): { id?: unknown; code?: unknown } {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}
