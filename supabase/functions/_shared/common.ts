// Helpers shared by Truynin's edge functions.
import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17";

// Browsers call these functions from the site's own origin. APP_ORIGINS is a
// comma-separated allowlist (e.g. "https://truynin.com,http://localhost:8000").
// When it is not set every origin is allowed, which is fine for local testing.
const ORIGINS = (Deno.env.get("APP_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function originAllowed(origin: string | null): boolean {
  if (!origin) return false;
  return ORIGINS.length === 0 || ORIGINS.includes(origin);
}

export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origin && originAllowed(origin) ? origin : ORIGINS[0] ?? "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json" },
  });
}

export function preflight(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  return null;
}

// Service-role client: bypasses row-level security. Only ever used server-side.
export function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// The signed-in user making the request, from their access token.
export async function requireUser(req: Request): Promise<User | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin().auth.getUser(token);
  return error ? null : data.user;
}

export function stripe(): Stripe {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
}

// Stripe Price IDs for each plan and billing interval, from the environment.
export const PRICES: Record<string, { plan: "solo" | "pro"; interval: "month" | "year" }> = {};
for (const [plan, interval, env] of [
  ["solo", "month", "STRIPE_PRICE_SOLO_MONTHLY"],
  ["solo", "year", "STRIPE_PRICE_SOLO_YEARLY"],
  ["pro", "month", "STRIPE_PRICE_PRO_MONTHLY"],
  ["pro", "year", "STRIPE_PRICE_PRO_YEARLY"],
] as const) {
  const id = Deno.env.get(env);
  if (id) PRICES[id] = { plan, interval };
}

export function priceFor(plan: string, interval: string): string | null {
  for (const [id, p] of Object.entries(PRICES)) if (p.plan === plan && p.interval === interval) return id;
  return null;
}

// A return URL on one of our own pages, never another site.
export function safeReturnUrl(req: Request, raw: unknown, fallbackPath: string): string | null {
  const origin = req.headers.get("Origin");
  if (!originAllowed(origin)) return null;
  try {
    const u = new URL(typeof raw === "string" && raw ? raw : fallbackPath, origin!);
    return u.origin === origin ? u.href : null;
  } catch {
    return null;
  }
}

// Find or create the Stripe customer for a user, and remember it.
export async function customerFor(user: User): Promise<string> {
  const db = admin();
  const { data: row } = await db.from("billing_accounts").select("stripe_customer_id").eq("user_id", user.id).maybeSingle();
  if (row?.stripe_customer_id) return row.stripe_customer_id;
  const customer = await stripe().customers.create({
    email: user.email,
    name: (user.user_metadata?.full_name as string | undefined) || undefined,
    metadata: { user_id: user.id },
  }, { idempotencyKey: `customer-${user.id}` });
  const { error } = await db.from("billing_accounts").upsert(
    { user_id: user.id, stripe_customer_id: customer.id, updated_at: new Date().toISOString() },
    { onConflict: "user_id" },
  );
  if (error) throw error;
  return customer.id;
}
