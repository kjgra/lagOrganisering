import "server-only";
import type { EventsQuery, RawEvent, RawGroup, RawProfile } from "./types";

/**
 * Spond's unofficial API, modelled on the Python library Olen/Spond. It may
 * change without notice, so all calls go through here. The password is only
 * sent in `login()` and is never stored or logged; nor is the token.
 */

/** Errors meant for the user (Norwegian, no secrets). */
export class SpondError extends Error {
  constructor(
    message: string,
    readonly code: "login" | "code" | "expired" | "http" | "network" = "http",
  ) {
    super(message);
    this.name = "SpondError";
  }
}

export interface SpondToken {
  token: string;
  /** ISO time the token expires, if Spond says. */
  expiration: string | null;
}

/**
 * Spond asks for a one-time code (sent by e-mail or SMS) after the password.
 * `token` is Spond's short-lived challenge token, not an access token. It is
 * kept only server-side (encrypted cookie, 15 minutes).
 */
export interface SpondChallenge {
  token: string;
  /** "email" or "sms" as Spond says; anything else is kept as-is. */
  channel: string;
  /** Echoed back to Spond with the code; never shown or logged. */
  email?: string;
  phoneNumber?: string;
}

export type SpondLogin = { kind: "token"; token: SpondToken } | { kind: "code"; challenge: SpondChallenge };

export interface SpondApi {
  /** Password step. Returns a token, or a challenge when Spond wants a code. */
  login(identifier: string, password: string): Promise<SpondLogin>;
  /** Code step: exchanges the challenge and the code for an access token. */
  verifyCode(challenge: SpondChallenge, code: string): Promise<SpondLogin>;
  /** Asks Spond to send a new code; returns the (possibly renewed) challenge. */
  resendCode(challenge: SpondChallenge): Promise<SpondChallenge>;
  profile(token: string): Promise<RawProfile>;
  groups(token: string): Promise<RawGroup[]>;
  events(token: string, query: EventsQuery): Promise<RawEvent[]>;
}

const BASE = "https://api.spond.com/core/v1/";
const USER_AGENT = "NymarkGruppeorganisering";

function formatTime(d?: Date): string | undefined {
  return d ? d.toISOString().replace(/\.\d{3}Z$/, ".000Z") : undefined;
}

export function eventsSearchParams(q: EventsQuery): URLSearchParams {
  const p = new URLSearchParams();
  p.set("max", String(q.max ?? 100));
  p.set("scheduled", q.includeScheduled ? "true" : "false");
  const add = (k: string, v?: string) => v && p.set(k, v);
  add("groupId", q.groupId);
  add("subGroupId", q.subgroupId);
  add("minStartTimestamp", formatTime(q.minStart));
  add("maxStartTimestamp", formatTime(q.maxStart));
  add("minEndTimestamp", formatTime(q.minEnd));
  add("maxEndTimestamp", formatTime(q.maxEnd));
  return p;
}

async function send(path: string, init: RequestInit & { token?: string }): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("User-Agent", USER_AGENT);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  try {
    return await fetch(new URL(path, BASE), { ...init, headers, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  } catch {
    throw new SpondError("Fikk ikke kontakt med Spond. Prøv igjen om litt.", "network");
  }
}

async function getJson<T>(path: string, token: string): Promise<T> {
  const res = await send(path, { method: "GET", token });
  if (res.status === 401) throw new SpondError("Økten i Spond er utløpt. Logg inn på nytt.", "expired");
  if (!res.ok) throw new SpondError(`Kall mot Spond feilet (HTTP ${res.status}). Prøv igjen om litt.`);
  return (await res.json()) as T;
}

type AuthBody = {
  accessToken?: { token?: string; expiration?: string };
  token?: unknown;
  channel?: unknown;
  email?: unknown;
  phoneNumber?: unknown;
  errorKey?: unknown;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Reads an auth2 answer: an access token, a code challenge, or an error. Exported for tests. */
export function readAuthBody(body: AuthBody, prev?: SpondChallenge): SpondLogin {
  if (body.errorKey === "outOfLoginAttempts") {
    throw new SpondError("Spond har sperret innlogging midlertidig etter for mange forsøk. Vent litt og prøv igjen.", "login");
  }
  const access = str(body.accessToken?.token);
  if (access) return { kind: "token", token: { token: access, expiration: body.accessToken?.expiration ?? null } };
  const challenge = str(body.token);
  if (challenge) {
    return {
      kind: "code",
      challenge: {
        token: challenge,
        channel: str(body.channel) ?? prev?.channel ?? (str(body.phoneNumber) ? "sms" : "email"),
        email: str(body.email) ?? prev?.email,
        phoneNumber: str(body.phoneNumber) ?? prev?.phoneNumber,
      },
    };
  }
  // Unknown shape. Only field names are reported, never values.
  throw new SpondError(
    `Spond svarte på en måte appen ikke kjenner (feltene var: ${Object.keys(body).join(", ") || "ingen"}). Prøv igjen om litt.`,
    "login",
  );
}

async function postAuth(path: string, payload: object): Promise<Response> {
  return send(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
}

async function bodyOf(res: Response): Promise<AuthBody> {
  try {
    return (await res.json()) as AuthBody;
  } catch {
    return {};
  }
}

export const realSpond: SpondApi = {
  async login(identifier, password) {
    // Spond takes an e-mail address or a mobile number (+4799999999) in `email`.
    const res = await postAuth("auth2/login", { email: identifier, password });
    if ([400, 401, 403].includes(res.status)) {
      const body = await bodyOf(res);
      if (body.errorKey === "outOfLoginAttempts") readAuthBody(body);
      throw new SpondError("Feil e-post, mobilnummer eller passord. Sjekk og prøv igjen.", "login");
    }
    if (!res.ok) throw new SpondError(`Innlogging mot Spond feilet (HTTP ${res.status}). Prøv igjen om litt.`);
    return readAuthBody(await bodyOf(res));
  },
  async verifyCode(challenge, code) {
    // As Olen/Spond (PR #291): the challenge token, the code, and the contact field from the challenge.
    const payload: Record<string, string> = { token: challenge.token, code };
    if (challenge.email) payload.email = challenge.email;
    if (challenge.phoneNumber) payload.phoneNumber = challenge.phoneNumber;
    const res = await postAuth("auth2/2fa/verify", payload);
    if ([400, 401, 403, 404].includes(res.status)) {
      const body = await bodyOf(res);
      if (body.errorKey === "outOfLoginAttempts") readAuthBody(body);
      throw new SpondError("Koden stemmer ikke, eller den er utløpt. Sjekk koden eller be om en ny.", "code");
    }
    if (!res.ok) throw new SpondError(`Kontroll av koden feilet hos Spond (HTTP ${res.status}). Prøv igjen om litt.`);
    return readAuthBody(await bodyOf(res), challenge);
  },
  async resendCode(challenge) {
    const res = await postAuth("auth2/2fa/resend", { token: challenge.token });
    if (!res.ok) throw new SpondError("Spond sendte ikke ny kode. Start innloggingen på nytt.", "code");
    const body = await bodyOf(res);
    if (!str(body.token)) return challenge;
    const next = readAuthBody(body, challenge);
    return next.kind === "code" ? next.challenge : challenge;
  },
  profile: (token) => getJson<RawProfile>("profile", token),
  groups: (token) => getJson<RawGroup[]>("groups/", token),
  events: (token, q) => getJson<RawEvent[]>(`sponds/?${eventsSearchParams(q)}`, token),
};
