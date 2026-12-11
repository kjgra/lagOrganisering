"use client";

import { CircleAlert, CircleCheck, Eye, EyeOff, Lock, Mail, MessageSquare } from "lucide-react";
import { useActionState, useState } from "react";
import { cancelCode, login, resendCode, verifyCode, type LoginState } from "@/app/(auth)/logg-inn/actions";
import { Icon } from "@/components/ui/icon";

/** One action for both steps; the pressed button («op») or the hidden «step» picks the server action. */
async function step(prev: LoginState, form: FormData): Promise<LoginState> {
  switch (form.get("op") ?? form.get("step")) {
    case "code":
      return verifyCode(prev, form);
    case "resend":
      return resendCode();
    case "cancel":
      return cancelCode();
    default:
      return login(prev, form);
  }
}

/**
 * Login with the Spond account (e-mail or mobile number + password). If
 * Spond sends a one-time code by e-mail or SMS, the form asks for it.
 */
export function LoginForm({ notice, demoAccounts }: { notice?: string; demoAccounts?: { email: string; note: string }[] }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(step, { status: "idle" });
  const [show, setShow] = useState(false);

  if (state.status === "code") {
    const where = state.channel === "sms" ? "på SMS" : "til e-posten din";
    return (
      <form className="nm-login__card" action={action} noValidate>
        <input type="hidden" name="step" value="code" />
        <h2 style={{ margin: 0, fontSize: "var(--fs-title)", lineHeight: "var(--lh-title)" }}>Skriv inn koden</h2>
        <div className="nm-note">
          <Icon icon={state.channel === "sms" ? MessageSquare : Mail} />
          <span>
            Spond har sendt deg en kode {where}. Koden er gyldig i 15 minutter. Den kommer fra Spond, ikke fra denne appen.
          </span>
        </div>
        {state.message ? (
          <div className="nm-alert" role="alert">
            <Icon icon={CircleAlert} />
            <span>{state.message}</span>
          </div>
        ) : state.info ? (
          <div className="nm-note" role="status">
            <Icon icon={CircleCheck} />
            <span>{state.info}</span>
          </div>
        ) : null}
        <label className="nm-field">
          <span className="nm-field__label">Kode fra Spond</span>
          <input
            className="nm-input"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={8}
            placeholder="123456"
            autoFocus
            required
          />
        </label>
        <button className="nm-btn nm-btn--primary nm-btn--lg nm-btn--block" type="submit" aria-busy={pending} disabled={pending}>
          {pending ? "Sjekker …" : "Logg inn"}
        </button>
        <button className="nm-btn nm-btn--secondary nm-btn--block" type="submit" name="op" value="resend" disabled={pending}>
          Send ny kode
        </button>
        <button className="nm-btn nm-btn--ghost nm-btn--block" type="submit" name="op" value="cancel" disabled={pending}>
          Avbryt
        </button>
      </form>
    );
  }

  if (state.status === "no_role" || state.status === "no_app") {
    return (
      <div className="nm-login__card">
        <h2 style={{ margin: 0, fontSize: "var(--fs-title)", lineHeight: "var(--lh-title)" }}>Ingen tilgang</h2>
        {state.status === "no_role" ? (
          <>
            <p style={{ margin: 0, fontSize: "var(--fs-body-lg)", lineHeight: "var(--lh-heading)" }}>
              Du er logget inn som {state.firstName}, men har ingen rolle i Spond som gir tilgang til appen.
            </p>
            <p className="nm-muted" style={{ margin: 0 }}>
              Appen er for trenere og lagledere. Mener du at du burde hatt tilgang, be en administrator i klubben sjekke
              rollen din i Spond.
            </p>
          </>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: "var(--fs-body-lg)", lineHeight: "var(--lh-heading)" }}>
              Innloggingen i Spond var riktig, men du har ikke fått tilgang til denne appen.
            </p>
            <p className="nm-muted" style={{ margin: 0 }}>
              Appen er for trenere og lagledere i Nymark. Be en administrator i appen om å gi deg app-tilgang
              (Innstillinger → Trenere).
            </p>
            <p className="nm-hint" style={{ margin: 0 }}>
              Din Spond-profil-ID: <code>{state.profileId}</code>
            </p>
          </>
        )}
        <a href="/logg-inn" className="nm-btn nm-btn--secondary nm-btn--block">
          Tilbake
        </a>
      </div>
    );
  }

  const error = state.status === "error" ? state.message : notice;
  return (
    <form className="nm-login__card" action={action} noValidate>
      <h2 style={{ margin: 0, fontSize: "var(--fs-title)", lineHeight: "var(--lh-title)" }}>Logg inn med Spond</h2>
      <p style={{ margin: 0, fontSize: "var(--fs-body-lg)", lineHeight: "var(--lh-heading)" }}>Bruk samme e-post eller mobilnummer og passord som i Spond-appen.</p>
      {error ? (
        <div className="nm-alert" role="alert">
          <Icon icon={CircleAlert} />
          <span>{error}</span>
        </div>
      ) : null}
      <label className="nm-field">
        <span className="nm-field__label">E-post eller mobilnummer</span>
        <input
          className="nm-input"
          name="identifier"
          type="text"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="navn@eksempel.no"
          defaultValue={state.status === "error" ? state.identifier : ""}
          required
        />
      </label>
      <label className="nm-field">
        <span className="nm-field__label">Passord</span>
        <span className="nm-input-wrap">
          <input className="nm-input" name="password" type={show ? "text" : "password"} autoComplete="current-password" required />
          <button type="button" className="nm-iconbtn" aria-label={show ? "Skjul passord" : "Vis passord"} onClick={() => setShow(!show)}>
            <Icon icon={show ? EyeOff : Eye} />
          </button>
        </span>
      </label>
      <button className="nm-btn nm-btn--primary nm-btn--lg nm-btn--block" type="submit" aria-busy={pending} disabled={pending}>
        {pending ? "Logger inn …" : "Logg inn"}
      </button>
      <div className="nm-note">
        <Icon icon={Lock} />
        <span>Passordet ditt lagres ikke. Det sendes direkte til Spond én gang for å logge deg inn.</span>
      </div>
      {demoAccounts?.length ? (
        <div className="nm-note" style={{ flexDirection: "column", gap: "var(--space-1)" }}>
          <strong>Demo: passord «demo»</strong>
          {demoAccounts.map((a) => (
            <span key={a.email}>
              {a.email} – {a.note}
            </span>
          ))}
        </div>
      ) : null}
      <p className="nm-muted" style={{ margin: 0, fontSize: "var(--fs-caption)", lineHeight: "var(--lh-caption)" }}>
        Uoffisielt verktøy for trenere i Nymark. Ikke laget eller støttet av Spond AS.
        <br />
        <a className="nm-link" href="/personvern">
          Personvern
        </a>
        {" · "}
        <a className="nm-link" href="/bruksanvisning/index.html">
          Bruksanvisning
        </a>
      </p>
    </form>
  );
}
