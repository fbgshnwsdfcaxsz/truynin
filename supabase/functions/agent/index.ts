// Runs one of Truynin's AI agents on Claude, inside the user's plan quota.
// Body: { agent: string, message: string, case?: object | null, history?: {role, text}[] }
// Returns the same shape the in-browser agents return: { text, actions, usage }.
import Anthropic from "npm:@anthropic-ai/sdk";
import { admin, json, preflight, requireUser } from "../_shared/common.ts";

const MODEL = Deno.env.get("TRUYNIN_MODEL") ?? "claude-opus-5-6";
const DOC_BUDGET = 200_000; // characters of case documents sent per request

const AREAS = ["Litigation", "Employment", "Family", "Criminal Defense", "Corporate", "Real Estate",
  "Intellectual Property", "Immigration", "Estate Planning", "Personal Injury"];

const BASE = `You are an AI assistant inside Truynin, a case-management workspace used by attorneys at small US law firms.
Your user is a licensed attorney. Write for a lawyer: precise, practical, no filler.
- You are drafting work product for attorney review, not giving legal advice to a layperson. Never claim certainty about the law of a specific jurisdiction; say what the attorney must verify.
- Never invent case citations, statutes, docket numbers or quotations. When authority is needed, describe what to look for and give search queries instead.
- Use the case file you are given. If a fact you need is missing, say so and use a bracketed placeholder like [DATE] in drafts.
- Format "reply" in light Markdown: **bold**, bullet lines starting with "• ", short headings in bold. No tables.
- Leave "deadlines" empty, and "time_entry" and "new_case" null, unless your role below says to fill them.`;

const ROLES: Record<string, string> = {
  research: `Role: Research Agent. Produce an issue memo: the legal issues, the elements of each claim or defense, likely counter-arguments, the facts that help and hurt, open factual questions, and 4-8 targeted case-law search queries.`,
  drafting: `Role: Drafting Agent. Draft the document the attorney asks for (demand letter, meet-and-confer letter, motion outline, engagement letter, client update, etc.) using the case facts. Return the full draft in "reply", ready to edit.`,
  review: `Role: Document Review Agent. Review the document the attorney pastes, or the case's most recent document if they refer to it. Give a short summary, parties, key dates, amounts, obligations, and flag risky or unusual clauses with why they matter. Put every dated obligation or event in "deadlines".`,
  deadline: `Role: Deadline Agent. Find every date-bound obligation, hearing, filing or meeting in the text and put each one in "deadlines" (ISO date, short title, type). Resolve relative dates ("within 14 days of the order dated...") against the dates given and show your arithmetic in "reply". If a date can't be determined, list it in "reply" instead. If asked about upcoming deadlines, answer from the case file.`,
  intake: `Role: Intake Agent. Turn the attorney's raw client notes into a structured new matter in "new_case": a short case title ("Client v. Opposing" style where it fits), client, opposing party, practice area, priority and a neutral factual description. In "reply", summarize the matter, list conflicts to check, missing information, and immediate next steps (including any limitation periods to verify).`,
  billing: `Role: Billing Agent. When the attorney describes work done, put one entry in "time_entry": hours rounded up to the nearest 0.1 and a professional billing narrative (specific, no block billing). Otherwise answer billing questions about the case's time entries: totals, fees, and a pre-bill review flagging vague, block-billed or excessive entries.`,
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "deadlines", "time_entry", "new_case"],
  properties: {
    reply: { type: "string" },
    deadlines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "date", "type"],
        properties: {
          title: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD" },
          type: { type: "string", enum: ["hearing", "filing", "meeting", "other"] },
        },
      },
    },
    time_entry: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["hours", "description"],
          properties: { hours: { type: "number" }, description: { type: "string" } },
        },
      ],
    },
    new_case: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["title", "client", "opposing", "area", "priority", "description"],
          properties: {
            title: { type: "string" },
            client: { type: "string" },
            opposing: { type: "string" },
            area: { type: "string", enum: AREAS },
            priority: { type: "string", enum: ["high", "medium", "low"] },
            description: { type: "string" },
          },
        },
      ],
    },
  },
};

type Case = Record<string, unknown> & {
  title?: string; documents?: { name?: string; text?: string; createdAt?: string }[];
  timeEntries?: { rate?: number }[];
};

const s = (v: unknown, max: number) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, max);

// The case file as plain text for the prompt. Documents beyond the budget are
// left out, and the model is told which ones, so it can say so to the user.
function caseFile(c: Case | null): { text: string; omitted: string[] } {
  if (!c) return { text: "No case selected (firm-wide question).", omitted: [] };
  const docs = Array.isArray(c.documents) ? [...c.documents] : [];
  docs.sort((a, b) => s(b.createdAt, 40).localeCompare(s(a.createdAt, 40))); // newest first
  let budget = DOC_BUDGET;
  const included: string[] = [], omitted: string[] = [];
  for (const d of docs) {
    const body = s(d.text, 500_000);
    if (body.length <= budget) {
      included.push(`<document name="${s(d.name, 200)}" added="${s(d.createdAt, 10)}">\n${body}\n</document>`);
      budget -= body.length;
    } else omitted.push(s(d.name, 200));
  }
  const pick = (k: string) => JSON.stringify((c as Record<string, unknown>)[k] ?? [], null, 0).slice(0, 40_000);
  const text = [
    `Title: ${s(c.title, 200)}`, `Client: ${s(c.client, 200)}`, `Case number: ${s(c.caseNumber, 100)}`,
    `Practice area: ${s(c.area, 60)}`, `Court: ${s(c.court, 200)}`, `Opposing party: ${s(c.opposing, 200)}`,
    `Priority: ${s(c.priority, 10)}`, `Status: ${s(c.status, 30)}`,
    `Description:\n${s(c.description, 20_000)}`,
    `Deadlines: ${pick("deadlines")}`, `Tasks: ${pick("tasks")}`, `Notes: ${pick("notes")}`,
    `Time entries: ${pick("timeEntries")}`,
    included.length ? `Documents (newest first):\n${included.join("\n")}` : "Documents: none",
    omitted.length ? `Documents too large to include in this request: ${omitted.join(", ")}` : "",
  ].filter(Boolean).join("\n");
  return { text, omitted };
}

Deno.serve(async (req) => {
  const early = preflight(req);
  if (early) return early;

  const user = await requireUser(req);
  if (!user) return json(req, { error: "Please log in again." }, 401);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json(req, { error: "AI is not configured.", code: "not_configured" }, 503);

  const body = await req.json().catch(() => ({}));
  const agent = typeof body.agent === "string" && ROLES[body.agent] ? body.agent : null;
  const message = s(body.message, 100_000).trim();
  if (!agent || !message) return json(req, { error: "Missing agent or message." }, 400);
  const c: Case | null = agent === "intake" || !body.case || typeof body.case !== "object" ? null : body.case;
  const history = (Array.isArray(body.history) ? body.history : []).slice(-10)
    .filter((m: { role?: string; text?: string }) => (m.role === "user" || m.role === "agent") && typeof m.text === "string");

  const db = admin();
  const { data: used, error: quotaErr } = await db.rpc("consume_ai_run", { uid: user.id });
  if (quotaErr) {
    console.error("consume_ai_run failed", quotaErr);
    return json(req, { error: "We couldn't check your plan. Please try again." }, 500);
  }
  if (used === null) {
    return json(req, { error: "You've used all AI runs included in your plan this month.", code: "quota_exceeded" }, 402);
  }

  const file = caseFile(c);
  const today = new Date().toISOString().slice(0, 10);
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of history) {
    const role = m.role === "user" ? "user" : "assistant";
    const text = s(m.text, 20_000);
    if (messages.length && messages[messages.length - 1].role === role) {
      messages[messages.length - 1].content += "\n\n" + text;
    } else if (messages.length || role === "user") messages.push({ role, content: text });
  }
  if (messages.length && messages[messages.length - 1].role === "user") messages.pop();
  messages.push({ role: "user", content: `Today is ${today}.\n\n<case_file>\n${file.text}\n</case_file>\n\n${message}` });

  try {
    const client = new Anthropic();
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: `${BASE}\n\n${ROLES[agent]}`, cache_control: { type: "ephemeral" } }],
      messages,
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    // deno-lint-ignore no-explicit-any
    } as any);

    if (res.stop_reason !== "end_turn") {
      await db.rpc("refund_ai_run", { uid: user.id });
      const why = res.stop_reason === "refusal"
        ? "The AI declined this request. Try rephrasing it."
        : "The AI couldn't finish this answer. Please try again.";
      return json(req, { error: why, code: res.stop_reason }, 502);
    }
    const last = [...res.content].reverse().find((b) => b.type === "text");
    // deno-lint-ignore no-explicit-any
    const out = JSON.parse(last && "text" in last ? last.text : "{}") as any;

    const actions: unknown[] = [];
    const reply = s(out.reply, 200_000) || "(No answer.)";
    const deadlines = (Array.isArray(out.deadlines) ? out.deadlines : [])
      .filter((d: { date?: string }) => /^\d{4}-\d{2}-\d{2}$/.test(d.date ?? ""))
      .map((d: { title?: string; date: string; type?: string }) => ({
        title: s(d.title, 300) || "Deadline", date: d.date,
        type: ["hearing", "filing", "meeting", "other"].includes(d.type ?? "") ? d.type : "other",
      }));
    if (c) {
      if (agent !== "billing") actions.push({ label: "Save to case notes", type: "saveNote" });
      if (deadlines.length) actions.push({ label: `Add ${deadlines.length} deadline(s)`, type: "addDeadlines", payload: deadlines });
      if (out.time_entry && +out.time_entry.hours > 0) {
        const rate = Math.max(0, ...((c.timeEntries ?? []).map((e) => +(e.rate ?? 0) || 0)));
        actions.push({
          label: "Log this time entry", type: "logTime",
          payload: { date: today, hours: Math.min(24, Math.ceil(+out.time_entry.hours * 10) / 10), desc: s(out.time_entry.description, 1000), rate },
        });
      }
    }
    if (agent === "intake" && out.new_case) {
      const n = out.new_case;
      actions.push({
        label: "Create this case", type: "createCase",
        payload: {
          title: s(n.title, 200), client: s(n.client, 200), opposing: s(n.opposing, 200),
          area: AREAS.includes(n.area) ? n.area : "Litigation",
          priority: ["high", "medium", "low"].includes(n.priority) ? n.priority : "medium",
          status: "Intake", description: s(n.description, 20_000),
        },
      });
    }
    return json(req, { text: reply, actions, usage: { runs_used: used }, omitted_documents: file.omitted });
  } catch (err) {
    await db.rpc("refund_ai_run", { uid: user.id });
    console.error("Claude request failed", err);
    const status = err instanceof Anthropic.RateLimitError ? 429 : 502;
    return json(req, { error: "The AI service is busy or unavailable. Please try again in a moment." }, status);
  }
});
