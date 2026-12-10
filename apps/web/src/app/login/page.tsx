"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "../../components/BrandMark";
import { api, getToken } from "../../lib/api";

const CircleEmailOtpLogin = dynamic(() => import("../../components/CircleEmailOtpLogin"), {
  ssr: false,
  loading: () => (
    <div className="login-form">
      <div className="login-skeleton" style={{ height: "2.55rem" }} />
      <div className="login-skeleton" style={{ height: "2.55rem" }} />
      <p className="muted" style={{ fontSize: "0.78rem", margin: 0 }}>
        Loading secure sign-in…
      </p>
    </div>
  ),
});

type AuthConfig = {
  circle: boolean;
  app_id: string | null;
  mode: "circle" | "sandbox";
};

export default function LoginPage() {
  const router = useRouter();
  const [cfg, setCfg] = useState<AuthConfig | null>(null);

  useEffect(() => {
    if (getToken()) {
      router.replace("/app");
      return;
    }
    void api<AuthConfig>("/v1/auth/config", { auth: false })
      .then(setCfg)
      .catch(() => setCfg({ circle: false, app_id: null, mode: "sandbox" }));
  }, [router]);

  const circleReady = Boolean(cfg?.circle && cfg.app_id);

  return (
    <div className="page-grid">
      <div className="login-stage">
        <div className="login-panel">
          <BrandMark tone="dark" size={28} href="/" />
          <h1 className="login-title" style={{ marginTop: "1.35rem" }}>
            Sign in
          </h1>
          <p className="login-subtitle">
            {circleReady ? "Work email · Circle one-time code" : "Work email · one-time code"}
          </p>

          {!cfg ? (
            <div className="login-form">
              <div className="login-skeleton" style={{ height: "2.55rem" }} />
              <div className="login-skeleton" style={{ height: "2.55rem" }} />
            </div>
          ) : circleReady && cfg.app_id ? (
            <CircleEmailOtpLogin
              circleAppId={cfg.app_id}
              onDone={() => router.replace("/app")}
            />
          ) : (
            <div className="login-hint" style={{ marginTop: "1.25rem" }}>
              Circle Email OTP is not configured on the API server. Set{" "}
              <span className="mono">CIRCLE_API_KEY</span> and{" "}
              <span className="mono">CIRCLE_APP_ID</span> to enable sign-in.
            </div>
          )}
        </div>
      </div>

      <footer className="login-footer">
        <span>SealedRun · Enterprise TEE Agents on Arc</span>
        <div className="login-footer-links">
          <Link href="/agents">Agent Store</Link>
          <Link href="/docs">Verify</Link>
          <Link href="/privacy">Privacy</Link>
        </div>
      </footer>
    </div>
  );
}
