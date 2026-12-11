import { afterEach, describe, expect, it, vi } from "vitest";
import { readAuthBody, realSpond, SpondError } from "@/lib/spond/client";
import { mockSpond, CODE_ACCOUNT, DEMO_PASSWORD } from "@/lib/spond/mock";

describe("Spond-innlogging: svar fra auth2", () => {
  it("gir tilgangstoken når Spond sender accessToken", () => {
    expect(readAuthBody({ accessToken: { token: "abc", expiration: "2027-01-01T00:00:00Z" } })).toEqual({
      kind: "token",
      token: { token: "abc", expiration: "2027-01-01T00:00:00Z" },
    });
  });

  it("ber om kode når Spond sender token, channel og email (e-postkode)", () => {
    expect(readAuthBody({ token: "ch", channel: "email", email: "a@b.no" })).toEqual({
      kind: "code",
      challenge: { token: "ch", channel: "email", email: "a@b.no", phoneNumber: undefined },
    });
  });

  it("ber om kode på SMS når Spond sender token og phoneNumber", () => {
    const r = readAuthBody({ token: "ch", phoneNumber: "+47*****123" });
    expect(r.kind === "code" && r.challenge.channel).toBe("sms");
  });

  it("beholder kontaktfeltet fra forrige utfordring når et nytt token kommer", () => {
    const r = readAuthBody({ token: "ny" }, { token: "gammel", channel: "email", email: "a@b.no" });
    expect(r).toEqual({ kind: "code", challenge: { token: "ny", channel: "email", email: "a@b.no", phoneNumber: undefined } });
  });

  it("melder sperre og ukjent svar uten å vise verdier", () => {
    expect(() => readAuthBody({ errorKey: "outOfLoginAttempts" })).toThrow(/sperret/);
    let msg = "";
    try {
      readAuthBody({ secret: "hemmelig" } as never);
    } catch (e) {
      msg = (e as SpondError).message;
    }
    expect(msg).toContain("secret");
    expect(msg).not.toContain("hemmelig");
  });
});

describe("Spond-innlogging: kodesteget mot Spond", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sender token, kode og e-post til auth2/2fa/verify og får tilgangstoken", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ accessToken: { token: "tok" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await realSpond.verifyCode({ token: "ch", channel: "email", email: "a@b.no" }, "123456");
    expect(r).toEqual({ kind: "token", token: { token: "tok", expiration: null } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://api.spond.com/core/v1/auth2/2fa/verify");
    expect(JSON.parse(String(init.body))).toEqual({ token: "ch", code: "123456", email: "a@b.no" });
  });

  it("gir forståelig feil ved feil kode", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
    await expect(realSpond.verifyCode({ token: "ch", channel: "email" }, "000000")).rejects.toThrow(/Koden stemmer ikke/);
  });
});

describe("Spond-innlogging: simulert konto med kode", () => {
  it("ber om kode etter passord og logger inn med riktig kode", async () => {
    const r = await mockSpond.login(CODE_ACCOUNT.email, DEMO_PASSWORD);
    expect(r.kind).toBe("code");
    if (r.kind !== "code") return;
    await expect(mockSpond.verifyCode(r.challenge, "000000")).rejects.toThrow(SpondError);
    expect((await mockSpond.verifyCode(r.challenge, CODE_ACCOUNT.code)).kind).toBe("token");
  });
});
