// Receives Stripe events and keeps `billing_accounts` in step with each
// customer's subscription. Deploy with JWT verification OFF: Stripe signs the
// request instead, and the signature is checked below.
import Stripe from "npm:stripe@17";
import { admin, PRICES, stripe } from "../_shared/common.ts";

const SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
const crypto = Stripe.createSubtleCryptoProvider();

async function syncSubscription(subId: string) {
  // Always re-read from Stripe so events that arrive out of order can't leave
  // stale data behind.
  const sub = await stripe().subscriptions.retrieve(subId);
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const db = admin();

  let userId = sub.metadata?.user_id as string | undefined;
  if (!userId) {
    const { data } = await db.from("billing_accounts").select("user_id").eq("stripe_customer_id", customer).maybeSingle();
    userId = data?.user_id;
  }
  if (!userId) {
    console.warn("No user for subscription", subId);
    return;
  }

  const item = sub.items.data[0];
  const plan = (item && PRICES[item.price.id]?.plan) || (sub.metadata?.plan as string) || "solo";
  // deno-lint-ignore no-explicit-any
  const periodEnd = (sub as any).current_period_end ?? (item as any)?.current_period_end ?? null;

  const { error } = await db.from("billing_accounts").upsert({
    user_id: userId,
    stripe_customer_id: customer,
    stripe_subscription_id: sub.id,
    plan: sub.status === "canceled" || sub.status === "incomplete_expired" ? "free" : plan,
    status: sub.status,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: sub.cancel_at_period_end,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw error;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const signature = req.headers.get("Stripe-Signature");
  if (!signature || !SECRET) return new Response("Missing signature", { status: 400 });

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe().webhooks.constructEventAsync(body, signature, SECRET, undefined, crypto);
  } catch (err) {
    console.error("Bad webhook signature", err);
    return new Response("Bad signature", { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.mode === "subscription" && s.subscription) {
          await syncSubscription(typeof s.subscription === "string" ? s.subscription : s.subscription.id);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed":
        await syncSubscription((event.data.object as Stripe.Subscription).id);
        break;
      case "invoice.paid":
      case "invoice.payment_failed": {
        // deno-lint-ignore no-explicit-any
        const inv = event.data.object as any;
        const subId = inv.subscription ?? inv.parent?.subscription_details?.subscription;
        if (subId) await syncSubscription(typeof subId === "string" ? subId : subId.id);
        break;
      }
    }
    return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    // A 500 makes Stripe retry the event later.
    console.error("Webhook handling failed", event.type, err);
    return new Response("Handler error", { status: 500 });
  }
});
