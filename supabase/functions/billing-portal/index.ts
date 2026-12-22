// Opens the Stripe customer portal (change plan, update card, invoices, cancel).
// Body: { returnUrl?: string }
import { admin, json, preflight, requireUser, safeReturnUrl, stripe } from "../_shared/common.ts";

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;
  try {
    const user = await requireUser(req);
    if (!user) return json(req, { error: "Please log in again." }, 401);
    const body = await req.json().catch(() => ({}));
    const back = safeReturnUrl(req, body.returnUrl, "app.html#/billing");
    if (!back) return json(req, { error: "Requests from this site aren't allowed." }, 403);

    const { data } = await admin().from("billing_accounts").select("stripe_customer_id").eq("user_id", user.id).maybeSingle();
    if (!data?.stripe_customer_id) return json(req, { error: "You don't have a subscription yet." }, 400);

    const portal = await stripe().billingPortal.sessions.create({ customer: data.stripe_customer_id, return_url: back });
    return json(req, { url: portal.url });
  } catch (err) {
    console.error("billing-portal failed", err);
    return json(req, { error: "We couldn't open billing. Please try again." }, 500);
  }
});
