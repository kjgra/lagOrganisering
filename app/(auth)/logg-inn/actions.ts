"use server";

import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { clearChallenge, readChallenge, writeChallenge } from "@/lib/auth/challenge";
import { cacheSessionData, loadSessionData, readRights } from "@/lib/auth/current";
import { loginIdentifier, Throttle, waitText } from "@/lib/auth/login-rules";
import { writeSession } from "@/lib/auth/session";
import { runMaintenanceIfDue } from "@/lib/maintenance";
import { syncDepartedAfterLogin } from "@/lib/store/departed";
import { spond, SpondError, type SpondChallenge, type SpondToken } from "@/lib/spond";
import { reportError } from "@/lib/errors";

export type LoginState =
  | { status: "idle" }
  | { status: "error"; message: string; identifier: string }
  /** Spond wants a one-time code. Only the channel goes back to the browser, never the challenge. */
  | { status: "code"; channel: "email" | "sms"; message?: string; info?: string }
  | { status: "no_role"; firstName: string }
  | { status: "no_app"; profileId: string };

const g = globalThis as unknown as { __nymarkThrottle?: Throttle };
const throttle = (g.__nymarkThrottle ??= new Throttle());

const input = z.object({
  identifier: z.string().max(200),
  password: z.string().max(200),
});

const codeInput = z.object({ code: z.string().regex(/^\d{4,8}$/) });

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function clientHash(): Promise<string> {
  const h = await headers();
  return sha((h.get("x-forwarded-for") ?? "").split(",")[0].trim() || "ukjent");
}

const channelOf = (c: SpondChallenge): "email" | "sms" => (c.channel.toLowerCase() === "sms" ? "sms" : "email");

const EXPIRED = "Koden er utløpt. Logg inn på nytt for å få en ny kode.";
const NO_CONTACT = "Fikk ikke kontakt med Spond akkurat nå. Prøv igjen om litt.";

/**
 * Logs in with Spond. The password goes to Spond once and is then dropped:
 * never stored, never logged, never sent back to the browser. If Spond asks
 * for a code (e-mail or SMS), its challenge is kept in an encrypted cookie
 * and the form asks for the code (`verifyCode`).
 */
export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = input.safeParse({ identifier: form.get("identifier") ?? "", password: form.get("password") ?? "" });
  const identifier = parsed.success ? parsed.data.identifier.trim() : "";
  const fail = (message: string): LoginState => ({ status: "error", message, identifier });
  if (!parsed.success || !identifier || !parsed.data.password) {
    return fail("Skriv inn både e-post eller mobilnummer og passord.");
  }
  const ident = loginIdentifier(identifier);
  if (!ident) return fail("Skriv e-postadressen eller mobilnummeret du bruker i Spond (mobilnummer med 8 siffer).");

  const keys = { client: await clientHash(), ident: sha(`${ident.kind}:${ident.value}`), all: "all" };
  const wait = throttle.wait(keys);
  if (wait > 0) return fail(`For mange mislykkede innlogginger. Prøv igjen om ${waitText(wait)}.`);

  let result;
  try {
    result = await spond().login(ident.value, parsed.data.password);
  } catch (err) {
    throttle.failed(keys);
    if (err instanceof SpondError) return fail(err.message);
    await reportError("Innlogging", err);
    return fail(NO_CONTACT);
  }
  if (result.kind === "code") {
    await writeChallenge({ challenge: result.challenge, identHash: keys.ident });
    return { status: "code", channel: channelOf(result.challenge) };
  }
  return finish(result.token, keys, fail);
}

/** Step two when Spond asks for a code: sends the code with the stored challenge. */
export async function verifyCode(_prev: LoginState, form: FormData): Promise<LoginState> {
  const pending = await readChallenge();
  const restart = (message: string): LoginState => ({ status: "error", message, identifier: "" });
  if (!pending) return restart(EXPIRED);
  const channel = channelOf(pending.challenge);
  const fail = (message: string): LoginState => ({ status: "code", channel, message });

  const parsed = codeInput.safeParse({ code: String(form.get("code") ?? "").replace(/\s/g, "") });
  if (!parsed.success) return fail("Skriv inn koden fra Spond (bare tall).");

  const keys = { client: await clientHash(), ident: pending.identHash, all: "all" };
  const wait = throttle.wait(keys);
  if (wait > 0) return fail(`For mange mislykkede forsøk. Prøv igjen om ${waitText(wait)}.`);

  let result;
  try {
    result = await spond().verifyCode(pending.challenge, parsed.data.code);
  } catch (err) {
    throttle.failed(keys);
    if (err instanceof SpondError) return fail(err.message);
    await reportError("Innlogging (kode)", err);
    return fail(NO_CONTACT);
  }
  if (result.kind === "code") {
    // Spond answered with a new challenge instead of a token.
    await writeChallenge({ challenge: result.challenge, identHash: pending.identHash });
    return { status: "code", channel: channelOf(result.challenge), info: "Spond sendte en ny kode. Bruk den nyeste." };
  }
  await clearChallenge();
  return finish(result.token, keys, restart);
}

/** «Send ny kode». */
export async function resendCode(): Promise<LoginState> {
  const pending = await readChallenge();
  if (!pending) return { status: "error", message: EXPIRED, identifier: "" };
  const channel = channelOf(pending.challenge);
  try {
    const challenge = await spond().resendCode(pending.challenge);
    await writeChallenge({ challenge, identHash: pending.identHash });
    return { status: "code", channel: channelOf(challenge), info: "Ny kode er sendt." };
  } catch (err) {
    if (err instanceof SpondError) return { status: "code", channel, message: err.message };
    await reportError("Innlogging (ny kode)", err);
    return { status: "code", channel, message: NO_CONTACT };
  }
}

/** «Avbryt»: forgets the challenge and goes back to the password step. */
export async function cancelCode(): Promise<LoginState> {
  await clearChallenge();
  return { status: "idle" };
}

/** Common end of both steps: reads profile and groups, checks access, writes the session. */
async function finish(
  { token, expiration }: SpondToken,
  keys: { client: string; ident: string; all: string },
  fail: (message: string) => LoginState,
): Promise<LoginState> {
  let data;
  try {
    data = await loadSessionData(token);
  } catch (err) {
    throttle.failed(keys);
    if (err instanceof SpondError) return fail(err.message);
    await reportError("Innlogging", err);
    return fail(NO_CONTACT);
  }
  throttle.succeeded(keys);

  // App access: only trainers given access in the app (and admins, and the superadmin).
  const rights = await readRights(data.profile.id);
  if (!rights.app) return { status: "no_app", profileId: data.profile.id };
  if (!data.groups.length) return { status: "no_role", firstName: data.profile.firstName };

  const sid = randomUUID();
  await writeSession({ token, profileId: data.profile.id, sid }, expiration);
  cacheSessionData(sid, data);
  // Clean-up at most once a day, after the answer has been sent.
  after(() => runMaintenanceIfDue(data.profile.id));
  // Levels, tags and pairs of players who have left the group are deleted after a while.
  after(() => syncDepartedAfterLogin(data.groups));
  redirect("/");
}
