"use client";

import { useRef, useState } from "react";
import { api, setToken, setUserEmail } from "../lib/api";

type LoginFormProps = {
  onDone?: () => void;
  defaultEmail?: string;
};

/** Custara-adapted passwordless email OTP sign-in for SealedRun. */
export function LoginForm({ onDone, defaultEmail = "" }: LoginFormProps) {
  const [email, setEmail] = useState(defaultEmail);
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "otp">("email");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingEmail = useRef(email);

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault();
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    setBusy(true);
    setError("");
    setStatus("Sending one-time code…");
    pendingEmail.current = normalized;
    try {
      await api("/v1/auth/otp/start", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ email: normalized }),
      });
      setStep("otp");
      setStatus(
        `One-time code sent to ${normalized}. In local dev, use code 123456.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send code");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setStatus("Verifying code…");
    try {
      const out = await api<{ token: string; email: string }>("/v1/auth/otp/finish", {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          email: pendingEmail.current || email.trim().toLowerCase(),
          code: code.trim(),
        }),
      });
      setToken(out.token);
      setUserEmail(out.email);
      if (onDone) {
        onDone();
      } else {
        window.location.href = "/app";
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid or expired code");
      setStatus("");
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="login-steps" aria-hidden>
        <span className={step === "email" ? "on" : "done"} />
        <span className={step === "otp" ? "on" : ""} />
      </div>

      {step === "email" ? (
        <form onSubmit={requestOtp} className="login-form">
          <div className="field">
            <label htmlFor="sr-email">Work email</label>
            <input
              id="sr-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="name@company.com"
              className="input"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-black w-full" disabled={busy || !email.trim()}>
            {busy ? "Sending code…" : "Send email code"}
          </button>
        </form>
      ) : (
        <form onSubmit={verifyOtp} className="login-form">
          <div className="field">
            <label htmlFor="sr-email-ro">Work email</label>
            <input
              id="sr-email-ro"
              type="email"
              value={pendingEmail.current}
              disabled
              className="input"
              style={{ background: "#f5f5f5", color: "#525252" }}
            />
          </div>

          <div className="field">
            <label htmlFor="sr-otp">One-time code</label>
            <input
              id="sr-otp"
              name="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              maxLength={6}
              placeholder="123456"
              className="input mono"
              value={code}
              onChange={(ev) => setCode(ev.target.value)}
              autoFocus
            />
          </div>

          <button type="submit" className="btn btn-black w-full" disabled={busy || !code.trim()}>
            {busy ? "Verifying…" : "Continue to console"}
          </button>

          <button
            type="button"
            className="btn btn-ghost w-full btn-sm"
            disabled={busy}
            onClick={() => {
              setStep("email");
              setCode("");
              setError("");
              setStatus("");
            }}
          >
            Use a different email
          </button>
        </form>
      )}

      {status ? (
        <div className="login-hint" style={{ marginTop: "1rem" }}>
          {status}
        </div>
      ) : null}

      {error ? (
        <p className="login-error" style={{ marginTop: "0.85rem" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
