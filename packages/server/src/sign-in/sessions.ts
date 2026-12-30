import { randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { removeCookie, SESSION, setCookie } from './cookies.ts';
import type { Confirmed, Keycloak } from './keycloak.ts';
import type { Seal } from './seal.ts';
import type { User } from './user.ts';

const SECOND = 1_000;
const HOUR = 3_600 * SECOND;
const DAY = 24 * HOUR;

/** How long a session goes on without a question to Keycloak. */
const CHECK_EVERY = HOUR;
/** After this, only a new answer counts. Otherwise who was removed goes on for as long as it is away. */
const AT_MOST = DAY;
// How long a page waits for that answer.
const WAIT_S = 1;
const WAIT_WHEN_OLD_S = 3;
/** After no answer, so that not every page waits. */
const ASK_NOBODY = 10 * SECOND;
/** Without a visit. Keycloak keeps the same limit, and one of 90 days in all. */
const LASTS = 30 * DAY;
const DEMO_LASTS = HOUR;

type OfPerson = Confirmed & {
  /** The same through every check, so that a session can be known by it. */
  nr: string;
  checked: number;
};
type OfDemo = { user: User & { role: 'demo' }; until: number };
export type Session = OfPerson | OfDemo;

/** What Keycloak confirmed during a request, for the cookie of its answer. */
export type Renewed = OfPerson;

/** `away`: there is a session, and only Keycloak can say whether it still counts. */
export type Found = User | null | 'away';
type Look = { found: Found; renewed?: Renewed };

const DEMO: OfDemo['user'] = { id: 'demo', name: 'Demo', role: 'demo' };

/** The project's own sessions. Each is in the cookie of its visitor, and nowhere else. */
export class Sessions {
  readonly #seal: Seal;
  readonly #keycloak: () => Keycloak | undefined;
  readonly #hasDemo: boolean;
  #askNobodyUntil = 0;
  /** Of the pages that ask at the same moment, one does it for all. */
  readonly #asking = new Map<string, ReturnType<Keycloak['askAgain']>>();
  /** Those that signed out, by their number, with the time after which Keycloak says it. */
  readonly #ended = new Map<string, number>();

  constructor(seal: Seal, keycloak: () => Keycloak | undefined, hasDemo: boolean) {
    this.#seal = seal;
    this.#keycloak = keycloak;
    this.#hasDemo = hasDemo;
  }

  open(sealed: string): Session | undefined {
    return this.#seal.open<Session>(SESSION, sealed);
  }

  /** Whose session this is. Once an hour that takes a question to Keycloak. */
  async find(sealed: string, reply: FastifyReply): Promise<Look> {
    const session = this.open(sealed);
    if (session && 'until' in session) {
      if (this.#hasDemo && Date.now() < session.until) return { found: session.user };
    } else if (session && !this.#ended.has(session.nr)) {
      return this.#check(session, reply);
    }
    removeCookie(reply, SESSION);
    return { found: null };
  }

  async #check(session: OfPerson, reply: FastifyReply): Promise<Look> {
    const age = Date.now() - session.checked;
    if (age < CHECK_EVERY) return { found: session.user };
    const isOld = age > AT_MOST;
    const answer = await this.#ask(session.refresh, isOld ? WAIT_WHEN_OLD_S : WAIT_S);
    // The cookie stays, so they are in again once Keycloak answers.
    if (answer === 'away' || answer === 'unclear') return { found: isOld ? 'away' : session.user };
    if (answer === 'no') {
      removeCookie(reply, SESSION);
      return { found: null };
    }
    return { found: answer.user, renewed: { ...answer, nr: session.nr, checked: Date.now() } };
  }

  async #ask(refresh: string, seconds: number): ReturnType<Keycloak['askAgain']> {
    const keycloak = this.#keycloak();
    if (!keycloak || Date.now() < this.#askNobodyUntil) return 'away';
    let asking = this.#asking.get(refresh);
    if (!asking) {
      asking = keycloak.askAgain(refresh, seconds).finally(() => this.#asking.delete(refresh));
      this.#asking.set(refresh, asking);
    }
    const answer = await asking;
    if (answer === 'away') this.#askNobodyUntil = Date.now() + ASK_NOBODY;
    return answer;
  }

  start(confirmed: Confirmed, reply: FastifyReply): void {
    this.renew({ ...confirmed, nr: randomUUID(), checked: Date.now() }, reply);
  }

  /** Right before the answer leaves. This also moves the end of the cookie. */
  renew(session: Renewed, reply: FastifyReply): void {
    // They signed out while the answer was made, and would be in again with it.
    if (this.#ended.has(session.nr)) return;
    setCookie(reply, SESSION, this.#seal.close(SESSION, session), LASTS);
  }

  /** Until then nothing of it counts any more, also not a copy of the cookie. */
  end({ nr }: OfPerson): void {
    const now = Date.now();
    for (const [old, until] of this.#ended) if (until < now) this.#ended.delete(old);
    this.#ended.set(nr, now + AT_MOST);
  }

  startDemo(reply: FastifyReply): void {
    const session: OfDemo = { user: DEMO, until: Date.now() + DEMO_LASTS };
    setCookie(reply, SESSION, this.#seal.close(SESSION, session), DEMO_LASTS);
  }
}
