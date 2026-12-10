"use client";

import { useEffect, useRef, useState } from "react";
import { api, setToken, setUserEmail } from "../lib/api";

type Props = {
  circleAppId: string;
  defaultEmail?: string;
  onDone?: () => void;
};

type OtpTokens = {
  deviceToken: string;
  deviceEncryptionKey: string;
  otpToken: string;
};

type CircleSdk = {
  getDeviceId: () => Promise<string>;
  updateConfigs: (c: unknown, onLogin?: unknown) => void;
  verifyOtp: () => void;
  setAuthentication: (a: { userToken: string; encryptionKey: string }) => void;
  setOnResendOtpEmail?: (cb: () => void) => void;
  setLocalizations?: (loc: unknown) => void;
  setThemeColor?: (theme: unknown) => void;
};

type Step = "email" | "code" | "finishing";
type LoginResult = { userToken?: string; encryptionKey?: string };

function deviceIdStorageKey(appId: string) {
  return `sealedrun_circle_device_id:${appId}`;
}

async function resolveCircleDeviceId(sdk: CircleSdk, appId: string): Promise<string> {
  const id = String(await sdk.getDeviceId()).trim();
  if (!id || id.length < 8) {
    throw new Error("Could not identify this browser for Circle sign-in. Allow cookies and try again.");
  }
  try {
    window.localStorage.setItem(deviceIdStorageKey(appId), id);
  } catch {
    /* private mode */
  }
  return id;
}

function loginErrorMessage(err: unknown) {
  if (!err) return "Verification failed";
  if (typeof err === "string") return err;
  const e = err as { message?: string; code?: number | string };
  if (e.message) return e.message;
  if (e.code != null) return `Circle error ${e.code}`;
  return "Verification failed";
}

function styleOtpIframe(iframe: HTMLIFrameElement, host: HTMLElement) {
  iframe.removeAttribute("width");
  iframe.removeAttribute("height");
  iframe.style.cssText = [
    "position:absolute",
    "inset:0",
    "width:100%",
    "height:100%",
    "border:0",
    "border-radius:12px",
    "transform:none",
    "top:0",
    "left:0",
    "z-index:2",
    "display:block",
    "background:transparent",
  ].join(";");
  if (iframe.parentElement !== host) host.appendChild(iframe);
}

/** Circle email OTP — Custara-adapted for SealedRun. */
export default function CircleEmailOtpLogin({
  circleAppId,
  defaultEmail = "",
  onDone,
}: Props) {
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>("email");
  const [sdkReady, setSdkReady] = useState(false);
  const [otpTokens, setOtpTokens] = useState<OtpTokens | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const sdkRef = useRef<CircleSdk | null>(null);
  const pendingEmail = useRef(email);
  const aliveRef = useRef(true);
  const otpHostRef = useRef<HTMLDivElement | null>(null);
  const embedObserverRef = useRef<MutationObserver | null>(null);
  const requestOtpRef = useRef<(e?: React.FormEvent) => Promise<void>>(async () => undefined);
  const finishRef = useRef<(userToken: string, encryptionKey: string) => Promise<void>>(
    async () => undefined,
  );

  function stopEmbedding() {
    embedObserverRef.current?.disconnect();
    embedObserverRef.current = null;
  }

  function startEmbedding() {
    stopEmbedding();
    const sync = () => {
      const host = otpHostRef.current;
      const iframe = document.getElementById("sdkIframe") as HTMLIFrameElement | null;
      if (!host || !iframe) return;
      const fixed = iframe.style.position === "fixed" || iframe.parentElement === document.body;
      if (fixed || iframe.parentElement !== host) styleOtpIframe(iframe, host);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "width", "height"],
    });
    embedObserverRef.current = observer;
    [50, 150, 400, 800, 1600].forEach((ms) => window.setTimeout(sync, ms));
  }

  async function finishCircleLogin(userToken: string, encryptionKey: string) {
    setBusy(true);
    setError("");
    setStep("finishing");
    stopEmbedding();
    try {
      sdkRef.current?.setAuthentication?.({ userToken, encryptionKey });
      const data = await api<{
        token: string;
        email: string;
        redirect?: string;
        error?: string;
      }>("/v1/auth/circle/complete", {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          email: pendingEmail.current,
          userToken,
          encryptionKey,
        }),
      });
      setToken(data.token);
      setUserEmail(data.email);
      if (onDone) onDone();
      else window.location.href = data.redirect || "/app";
    } catch (e) {
      setError(e instanceof Error ? e.message : "Login failed");
      setBusy(false);
      setStep("code");
    }
  }

  finishRef.current = finishCircleLogin;

  function bindLoginCallback(sdk: CircleSdk, configs?: Record<string, unknown>) {
    const onLoginComplete = (err: unknown, result: LoginResult | null | undefined) => {
      if (!aliveRef.current) return;
      if (err) {
        const msg = loginErrorMessage(err);
        if (/device.?id/i.test(msg)) {
          try {
            window.localStorage.removeItem(deviceIdStorageKey(circleAppId));
          } catch {
            /* ignore */
          }
          setError(`${msg} Clear site cookies, refresh, and request a new code.`);
        } else {
          setError(msg);
        }
        setBusy(false);
        setStep("code");
        return;
      }
      const userToken = result?.userToken;
      const encryptionKey = result?.encryptionKey;
      if (!userToken || !encryptionKey) {
        setError("Verification succeeded but no session tokens were returned");
        setBusy(false);
        setStep("code");
        return;
      }
      void finishRef.current(userToken, encryptionKey);
    };

    sdk.updateConfigs(configs ?? { appSettings: { appId: circleAppId } }, onLoginComplete);
  }

  function openCodePanel(tokens: OtpTokens) {
    const sdk = sdkRef.current;
    if (!sdk?.verifyOtp) {
      setError("Sign-in is still loading — wait a moment");
      return;
    }

    bindLoginCallback(sdk, {
      appSettings: { appId: circleAppId },
      loginConfigs: {
        deviceToken: tokens.deviceToken,
        deviceEncryptionKey: tokens.deviceEncryptionKey,
        otpToken: tokens.otpToken,
        email: { email: pendingEmail.current },
      },
    });

    sdk.setLocalizations?.({
      emailOtp: {
        title: "Enter your code",
        subtitle: "Enter the code from your email",
        resendHint: "Didn’t get it?",
        resend: "Resend",
      },
    });

    sdk.setThemeColor?.({
      backdrop: "#ffffff",
      backdropOpacity: 0,
      bg: "#ffffff",
      textMain: "#111111",
      textMain2: "#111111",
      textAuxiliary: "#667085",
      textAuxiliary2: "#667085",
      textPlaceholder: "#98a2b3",
      inputText: "#111111",
      inputBorderFocused: "#111111",
      mainBtnBg: "#111111",
      mainBtnText: "#ffffff",
    });

    setStep("code");
    setBusy(true);
    setError("");

    window.setTimeout(() => {
      try {
        startEmbedding();
        sdk.verifyOtp();
        startEmbedding();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not open code entry");
        setBusy(false);
        stopEmbedding();
      }
    }, 80);
  }

  useEffect(() => {
    aliveRef.current = true;
    let cancelled = false;

    (async () => {
      try {
        const mod = await import("@circle-fin/w3s-pw-web-sdk");
        const W3SSdk = (mod as { W3SSdk: new (cfg: unknown, onLogin?: unknown) => CircleSdk }).W3SSdk;
        const sdk = new W3SSdk({ appSettings: { appId: circleAppId } });
        if (cancelled) return;
        sdkRef.current = sdk;
        bindLoginCallback(sdk, { appSettings: { appId: circleAppId } });
        sdk.setOnResendOtpEmail?.(() => {
          if (!aliveRef.current) return;
          void requestOtpRef.current();
        });
        try {
          await resolveCircleDeviceId(sdk, circleAppId);
        } catch (e) {
          if (!cancelled) {
            setError(
              e instanceof Error
                ? e.message
                : "Could not prepare this browser for sign-in. Allow third-party cookies and retry.",
            );
          }
        }
        if (!cancelled) setSdkReady(true);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? `Sign-in unavailable (${e.message})` : "Sign-in unavailable");
        }
      }
    })();

    return () => {
      cancelled = true;
      aliveRef.current = false;
      stopEmbedding();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleAppId]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => window.clearTimeout(t);
  }, [resendIn]);

  async function requestOtp(e?: React.FormEvent) {
    e?.preventDefault();
    const nextEmail = email.trim().toLowerCase();
    if (!nextEmail.includes("@")) {
      setError("Enter a valid work email");
      return;
    }
    if (!sdkReady || !sdkRef.current) {
      setError("Preparing secure sign-in… try again in a second");
      return;
    }

    setBusy(true);
    setError("");
    pendingEmail.current = nextEmail;

    try {
      const sdk = sdkRef.current;
      const useDeviceId = await resolveCircleDeviceId(sdk, circleAppId);
      const data = await api<{
        deviceToken: string;
        deviceEncryptionKey: string;
        otpToken: string;
      }>("/v1/auth/circle/email-token", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ email: nextEmail, deviceId: useDeviceId }),
      });
      const tokens = {
        deviceToken: data.deviceToken,
        deviceEncryptionKey: data.deviceEncryptionKey,
        otpToken: data.otpToken,
      };
      setOtpTokens(tokens);
      setResendIn(30);
      openCodePanel(tokens);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Request failed";
      if (/device.?id/i.test(msg)) {
        try {
          window.localStorage.removeItem(deviceIdStorageKey(circleAppId));
        } catch {
          /* ignore */
        }
      }
      setError(msg);
      setBusy(false);
      setStep("email");
      stopEmbedding();
    }
  }

  requestOtpRef.current = requestOtp;

  function resetEmail() {
    stopEmbedding();
    document.getElementById("sdkIframe")?.parentNode?.removeChild(
      document.getElementById("sdkIframe") as Node,
    );
    setOtpTokens(null);
    setStep("email");
    setError("");
    setBusy(false);
    setResendIn(0);
  }

  return (
    <div className="login-circle">
      <div className="login-steps" aria-hidden>
        <span className={step === "email" ? "on" : "done"} />
        <span className={step === "code" ? "on" : step === "finishing" ? "done" : ""} />
        <span className={step === "finishing" ? "on" : ""} />
      </div>

      {step === "email" ? (
        <form onSubmit={requestOtp} className="login-form">
          <div className="field">
            <label htmlFor="circle-email">Work email</label>
            <input
              id="circle-email"
              name="email"
              type="email"
              required
              autoFocus
              className="input"
              placeholder="you@company.com"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              autoComplete="email"
              disabled={busy}
            />
          </div>
          <button type="submit" className="btn btn-black w-full" disabled={busy || !sdkReady}>
            {busy ? "Sending…" : !sdkReady ? "Preparing…" : "Continue"}
          </button>
          <p className="muted" style={{ margin: 0, fontSize: "0.78rem" }}>
            A one-time code will be emailed by Circle.
          </p>
        </form>
      ) : step === "finishing" ? (
        <div className="login-form">
          <div className="login-sent-card">
            <p style={{ margin: 0, fontWeight: 600 }}>You’re in</p>
            <p className="muted" style={{ margin: "0.4rem 0 0", fontSize: "0.82rem" }}>
              Opening your SealedRun console…
            </p>
          </div>
          <button type="button" className="btn btn-black w-full" disabled>
            Signing you in…
          </button>
        </div>
      ) : (
        <div className="login-form">
          <div>
            <p style={{ margin: 0, fontWeight: 600, fontSize: "0.9rem" }}>Enter your code</p>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.82rem", wordBreak: "break-all" }}>
              Sent to {pendingEmail.current}
            </p>
          </div>

          <div ref={otpHostRef} className="login-otp-host" aria-label="One-time code entry" />

          <div className="login-circle-actions">
            <button
              type="button"
              className="btn-link"
              disabled={resendIn > 0}
              onClick={() => void requestOtp()}
            >
              {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </button>
            <button type="button" className="btn-link" onClick={resetEmail}>
              Different email
            </button>
            {otpTokens ? (
              <button type="button" className="btn-link" onClick={() => openCodePanel(otpTokens)}>
                Reload code entry
              </button>
            ) : null}
          </div>
        </div>
      )}

      {error ? <p className="login-error" style={{ marginTop: "0.85rem" }}>{error}</p> : null}
    </div>
  );
}
