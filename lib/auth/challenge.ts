import "server-only";
import { EncryptJWT, jwtDecrypt } from "jose";
import { cookies } from "next/headers";
import type { SpondChallenge } from "@/lib/spond";
import { key } from "./session";

/**
 * Between the password step and the code step: Spond's challenge, encrypted
 * (JWE, A256GCM) in an httpOnly cookie that lives as long as the code (15
 * minutes). The password is not in it, and the browser cannot read it.
 */

export const CHALLENGE_COOKIE = "nymark_kode";
const MINUTES = 15;

export interface PendingCode {
  challenge: SpondChallenge;
  /** Hash of the identifier, for throttling the code step. Not secret. */
  identHash: string;
}

export async function sealChallenge(p: PendingCode): Promise<string> {
  const { token, channel, email, phoneNumber } = p.challenge;
  return new EncryptJWT({ t: token, c: channel, e: email, n: phoneNumber, i: p.identHash })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${MINUTES}m`)
    .encrypt(await key());
}

export async function unsealChallenge(value: string): Promise<PendingCode | null> {
  try {
    const { payload } = await jwtDecrypt(value, await key());
    const { t, c, e, n, i } = payload as Record<string, unknown>;
    if (typeof t !== "string" || typeof c !== "string" || typeof i !== "string") return null;
    const opt = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    return { challenge: { token: t, channel: c, email: opt(e), phoneNumber: opt(n) }, identHash: i };
  } catch {
    return null;
  }
}

export async function writeChallenge(p: PendingCode): Promise<void> {
  (await cookies()).set(CHALLENGE_COOKIE, await sealChallenge(p), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/logg-inn",
    maxAge: MINUTES * 60,
  });
}

export async function readChallenge(): Promise<PendingCode | null> {
  const value = (await cookies()).get(CHALLENGE_COOKIE)?.value;
  return value ? unsealChallenge(value) : null;
}

export async function clearChallenge(): Promise<void> {
  (await cookies()).delete({ name: CHALLENGE_COOKIE, path: "/logg-inn" });
}
