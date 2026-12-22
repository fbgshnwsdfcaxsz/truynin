// Starts a Stripe Checkout session for a paid plan and returns its URL.
// Body: { plan: "solo" | "pro", interval: "month" | "year", returnUrl?: string }
import { customerFor, json, preflight, priceFor, requireUser, safeReturnUrl, stripe } from "../_shared/common.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  try {
    const user = await requireUser(req);
    if (!user) return json(req, { error: "Please log in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const plan = body.plan === "pro" ? "pro" : body.plan === "solo" ? "solo" : null;
    const interval = body.interval === "year" ? "year" : "month";
    if (!plan) return json(req, { error: "Unknown plan." }, 400);
    const price = priceFor(plan, interval);
    if (!price) return json(req, { error: "Billing isn't set up for this plan yet." }, 503);

    const back = safeReturnUrl(req, body.returnUrl, "app.html#/billing");
    if (!back) return json(req, { error: "Requests from this site aren't allowed." }, 403);

    const customer = await customerFor(user);
    const s = stripe();

    // Already subscribed: send them to the portal to switch plans instead of
    // creating a second subscription.
    const existing = await s.subscriptions.list({ customer, status: "all", limit: 10 });
    if (existing.data.some((x) => ["active", "trialing", "past_due", "unpaid"].includes(x.status))) {
      const portal = await s.billingPortal.sessions.create({ customer, return_url: back });
      return json(req, { url: portal.url, portal: true });
    }

    const [path, hash] = back.split("#");
    const withParam = (p: string) => `${path}${path.includes("?") ? "&" : "?"}${p}${hash ? "#" + hash : ""}`;
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      billing_address_collection: "auto",
      automatic_tax: { enabled: Deno.env.get("STRIPE_AUTOMATIC_TAX") === "true" },
      customer_update: { address: "auto", name: "auto" },
      subscription_data: { metadata: { user_id: user.id, plan } },
      metadata: { user_id: user.id, plan },
      success_url: withParam("checkout=success"),
      cancel_url: withParam("checkout=cancelled"),
    });
    return json(req, { url: session.url });
  } catch (err) {
    console.error("billing-checkout failed", err);
    return json(req, { error: "We couldn't start checkout. Please try again." }, 500);
  }
});
