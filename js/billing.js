// Plans, limits and payments. Talks to Supabase (entitlements) and to the
// billing edge functions, which talk to Stripe. Nothing here can grant a plan:
// limits are enforced in the database and in the `agent` function.
const Billing = (function () {
  let sb = null;
  let ent = null;
  const listeners = [];

  const PLANS = {
    free: { name: 'Free', month: 0, year: 0, cases: '3 open cases', ai: '10 AI agent runs / month' },
    solo: { name: 'Solo', month: 49, year: 490, cases: '50 open cases', ai: '300 AI agent runs / month' },
    pro: { name: 'Pro', month: 99, year: 990, cases: 'Unlimited cases', ai: '1,000 AI agent runs / month' }
  };

  async function call(fn, body) {
    const { data, error } = await sb.functions.invoke(fn, { body });
    if (error) {
      let msg = error.message, code;
      try { const j = await error.context.json(); msg = j.error || msg; code = j.code; } catch (_) { /* not JSON */ }
      const e = new Error(msg); e.code = code; e.status = error.context && error.context.status;
      throw e;
    }
    return data;
  }

  async function refresh() {
    const { data, error } = await sb.rpc('my_entitlements');
    if (error) throw error;
    ent = data;
    listeners.forEach(fn => fn(ent));
    return ent;
  }

  return {
    PLANS,
    async init(client) { sb = client; try { await refresh(); } catch (e) { console.warn('Entitlements unavailable', e); } return ent; },
    refresh,
    get: () => ent,
    onChange(fn) { listeners.push(fn); if (ent) fn(ent); },

    // Can the user have one more open case?
    canOpenCase() {
      if (!ent || ent.max_open_cases == null) return true;
      const open = Store.cases().filter(c => c.status !== 'Closed').length;
      return open < ent.max_open_cases;
    },
    aiLeft() { return ent ? Math.max(0, ent.ai_runs_month - ent.ai_runs_used) : null; },
    trialDaysLeft() {
      if (!ent || !ent.on_trial) return 0;
      return Math.max(0, Math.ceil((new Date(ent.trial_ends_at) - Date.now()) / 86400000));
    },

    async checkout(plan, interval) {
      const back = new URL('app.html#/billing', location.href).href;
      const r = await call('billing-checkout', { plan, interval, returnUrl: back });
      location.assign(r.url);
    },
    async portal() {
      const back = new URL('app.html#/billing', location.href).href;
      const r = await call('billing-portal', { returnUrl: back });
      location.assign(r.url);
    },

    // Runs an agent on Claude. Throws an Error with .code 'not_configured',
    // 'quota_exceeded', or another code on failure.
    async runAgent(agent, message, caseObj, history) {
      const r = await call('agent', { agent, message, case: caseObj || null, history: history || [] });
      if (ent && r.usage) { ent.ai_runs_used = r.usage.runs_used; listeners.forEach(fn => fn(ent)); }
      return r;
    }
  };
})();
