const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("sealedrun_token");
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem("sealedrun_token", token);
  else localStorage.removeItem("sealedrun_token");
}

export function getUserEmail(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("sealedrun_email");
}

export function setUserEmail(email: string | null) {
  if (typeof window === "undefined") return;
  if (email) localStorage.setItem("sealedrun_email", email);
  else localStorage.removeItem("sealedrun_email");
}

export function clearSession() {
  setToken(null);
  setUserEmail(null);
}

export async function api<T>(
  path: string,
  init?: RequestInit & { auth?: boolean },
): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if (init?.auth !== false) {
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export type Agent = {
  id: string;
  template: string;
  compose_hash: string;
  name: string;
  visibility: string;
  publisher_address: string | null;
  price_usdc: number;
  price_usdc_display: string;
  on_chain_agent_id: number | null;
  category?: string;
  tagline?: string;
  description?: string;
  benchmark?: string;
  capabilities?: string[];
  required_secrets?: string[];
  allowed_hosts?: string[];
  sla_summary?: string;
  input_schema_hint?: string;
};

export type ActionLogEntry = {
  seq: number;
  tool: string;
  input_hash: string;
  output_hash: string;
  at: string;
};

export type Run = {
  id: string;
  status: string;
  payment_status: string;
  price_usdc: number;
  price_usdc_display: string;
  task: string;
  summary: string | null;
  compose_hash: string;
  agent_name: string;
  agent_template: string;
  on_chain_agent_id: number | null;
  on_chain_run_id: string;
  morse_url: string | null;
  morse_entry: string | null;
  report_morse_url?: string | null;
  report_morse_entry?: string | null;
  arc_tx_hash: string | null;
  escrow_tx_hash: string | null;
  settle_tx_hash: string | null;
  attestation: unknown;
  action_log: ActionLogEntry[] | null;
  created_at: string;
  completed_at: string | null;
};

export type PaymentConfig = {
  chain_id: number;
  rpc_url: string;
  usdc: string;
  run_escrow: string | null;
  room_escrow?: string | null;
  agent_registry: string | null;
  mode: "live" | "unconfigured";
  explorer: string;
};

export type CircleWalletMe = {
  email: string;
  wallet_address: string | null;
  wallet_id: string | null;
  usdc_balance_micro: string;
  usdc_balance_display: string;
  circle_connected: boolean;
  has_circle_session: boolean;
  app_id: string | null;
  blockchain: string;
};
