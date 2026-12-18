// Truynin AI agents — demo engine.
// Every agent runs locally with rules and templates so the demo works offline
// with no API key. To use a real LLM, replace `Agents.run()` with a call to
// your model provider and keep the same { text, actions } return shape.
const Agents = (function () {
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
  const STOP = new Set('a an the and or of to in on for with by at from is are was were be been this that these those it its as not no but if then than so such shall will may can our your their his her they we you he she i any all each other into upon under over per which who whom whose there here also has have had do does did'.split(' '));

  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const fmtDate = s => new Date(s + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const longToday = () => new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  const money = n => '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sentences = text => (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).map(s => s.trim()).filter(Boolean);
  const daysUntil = s => Math.round((new Date(s + 'T00:00:00') - today()) / 86400000);
  const rel = n => n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days overdue` : `in ${n} days`;

  // ---------- Date extraction (used by Deadline + Document agents) ----------
  function extractDates(text, preferPast) {
    const found = [];
    const base = today();
    const push = (date, index, raw) => {
      if (isNaN(date)) return;
      found.push({ date: Store.iso(date), index, raw });
    };
    let m;
    // "March 3, 2027" / "Mar. 3" / "3 March 2027"
    const re1 = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, 'gi');
    while ((m = re1.exec(text))) {
      const mi = MONTHS.findIndex(x => x.startsWith(m[1].toLowerCase().slice(0, 3)));
      let y = m[3] ? +m[3] : base.getFullYear();
      let d = new Date(y, mi, +m[2]);
      if (!m[3] && !preferPast && d < base) d = new Date(y + 1, mi, +m[2]);
      if (!m[3] && preferPast && d > base) d = new Date(y - 1, mi, +m[2]);
      push(d, m.index, m[0]);
    }
    const re2 = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\s+(\\d{4})`, 'gi');
    while ((m = re2.exec(text))) {
      const mi = MONTHS.findIndex(x => x.startsWith(m[2].toLowerCase().slice(0, 3)));
      push(new Date(+m[3], mi, +m[1]), m.index, m[0]);
    }
    // 3/14/2027 or 03-14-27
    const re3 = /\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/g;
    while ((m = re3.exec(text))) {
      let y = +m[3]; if (y < 100) y += 2000;
      push(new Date(y, +m[1] - 1, +m[2]), m.index, m[0]);
    }
    // 2027-03-14
    const re4 = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
    while ((m = re4.exec(text))) push(new Date(+m[1], +m[2] - 1, +m[3]), m.index, m[0]);
    // "within 30 days" / "in 14 days"
    const re5 = /\b(?:within|in)\s+(\d{1,3})\s+(calendar\s+|business\s+)?days\b/gi;
    while ((m = re5.exec(text))) {
      const d = new Date(base); d.setDate(d.getDate() + +m[1]);
      push(d, m.index, m[0]);
    }
    // de-dup by overlapping index
    found.sort((a, b) => a.index - b.index);
    return found.filter((f, i) => i === 0 || f.index >= found[i - 1].index + found[i - 1].raw.length);
  }

  function guessType(label) {
    const l = label.toLowerCase();
    if (/hearing|trial|conference|arraign|oral argument|sentenc|calendar call/.test(l)) return 'hearing';
    if (/meet|call|deposition|consult|mediation|signing|interview/.test(l)) return 'meeting';
    if (/file|filing|motion|brief|response|answer|disclos|cutoff|cut-off|due|serve|submit|reply|opposition|discovery/.test(l)) return 'filing';
    return 'other';
  }

  function labelFor(text, hit) {
    // Use the clause around the date as the deadline's title.
    const start = Math.max(text.lastIndexOf('.', hit.index), text.lastIndexOf('\n', hit.index), text.lastIndexOf(';', hit.index), -1) + 1;
    let end = text.slice(hit.index + hit.raw.length).search(/[.;\n]/);
    end = end === -1 ? text.length : hit.index + hit.raw.length + end;
    let label = text.slice(start, hit.index) + ' ' + text.slice(hit.index + hit.raw.length, end);
    for (let k = 0; k < 3; k++) label = label.trim().replace(/\b(on|by|no later than|before|is|are|due|shall be|must be|will be|set for|scheduled for)$/i, '');
    label = label
      .replace(/^\s*[-•*\d.)]+\s*/, '')
      .replace(/\s+/g, ' ').replace(/[,:\-–]\s*$/, '').trim();
    if (/\bdue\b/i.test(text.slice(start, end)) && !/\b(due|deadline)\b/i.test(label)) label += ' due';
    if (!label || label.length < 3) label = 'Deadline';
    label = label.charAt(0).toUpperCase() + label.slice(1);
    return label.length > 70 ? label.slice(0, 67) + '…' : label;
  }

  // ---------- Summarizer ----------
  function summarize(text, n) {
    const sents = sentences(text);
    if (sents.length <= n) return sents;
    const freq = {};
    text.toLowerCase().match(/[a-z']+/g).forEach(w => { if (!STOP.has(w) && w.length > 2) freq[w] = (freq[w] || 0) + 1; });
    const boost = /shall|must|terminat|liab|indemn|payment|\$|breach|warrant|deadline|agree|damages|notice|confidential/i;
    const scored = sents.map((s, i) => {
      const words = s.toLowerCase().match(/[a-z']+/g) || [];
      let score = words.reduce((a, w) => a + (freq[w] || 0), 0) / Math.max(words.length, 1);
      if (boost.test(s)) score *= 1.6;
      if (i === 0) score *= 1.3;
      return { s, i, score };
    });
    return scored.sort((a, b) => b.score - a.score).slice(0, n).sort((a, b) => a.i - b.i).map(x => x.s);
  }

  const RISKS = [
    [/indemnif/i, 'Indemnification obligation'],
    [/non-?compet/i, 'Non-compete restriction'],
    [/non-?solicit/i, 'Non-solicitation clause'],
    [/arbitrat/i, 'Mandatory arbitration'],
    [/waive|waiver/i, 'Waiver of rights'],
    [/auto(matic(ally)?)?[- ]?renew/i, 'Automatic renewal'],
    [/liquidated damages/i, 'Liquidated damages'],
    [/at[- ]will/i, 'At-will termination'],
    [/exclusiv/i, 'Exclusivity'],
    [/limitation of liability|shall not be liable|in no event/i, 'Limitation of liability'],
    [/governing law|venue|jurisdiction/i, 'Governing law / venue'],
    [/confidential/i, 'Confidentiality obligation'],
    [/penalt|late fee|interest at/i, 'Penalties / late fees']
  ];

  // ---------- Research knowledge ----------
  const RESEARCH = {
    retaliat: { issue: 'Retaliatory discharge', elements: ['Protected activity (e.g., safety complaint, leave request)', 'Adverse employment action', 'Causal connection — timing, comments, comparators'], defenses: ['Legitimate non-retaliatory reason (performance, attendance)', 'Decision-maker lacked knowledge of protected activity', 'Same-actor inference'], query: '"retaliatory discharge" AND (OSHA OR "safety complaint") AND "temporal proximity"' },
    overtime: { issue: 'Unpaid overtime (FLSA / state wage law)', elements: ['Non-exempt employee status', 'Hours worked over 40 in a workweek', 'Employer knew or should have known'], defenses: ['Exemption classification', 'De minimis time', 'Statute of limitations (2 yrs / 3 yrs willful)'], query: '"FLSA" AND overtime AND (misclassif! OR "off the clock")' },
    terminat: { issue: 'Wrongful termination', elements: ['Employment relationship and its terms', 'Termination in violation of contract, statute or public policy', 'Damages'], defenses: ['At-will employment', 'Documented performance issues', 'Failure to mitigate'], query: '"wrongful termination" AND "public policy" AND (leave OR complaint)' },
    leave: { issue: 'FMLA interference / retaliation', elements: ['Eligible employee and covered employer', 'Entitlement to leave and notice given', 'Denial, interference, or adverse action'], defenses: ['Employee not eligible (12 months / 1,250 hours)', 'Insufficient notice', 'Termination would have occurred anyway'], query: 'FMLA AND (interference OR retaliation) AND termination' },
    search: { issue: 'Fourth Amendment — warrantless search', elements: ['Reasonable expectation of privacy in the vehicle', 'No warrant and no applicable exception', 'Evidence derived from the search (fruit of the poisonous tree)'], defenses: ['Consent', 'Automobile exception / probable cause', 'Inventory search, plain view, inevitable discovery'], query: '"motion to suppress" AND "traffic stop" AND ("automobile exception" OR "Rodriguez v. United States")' },
    possess: { issue: 'Possession with intent to distribute', elements: ['Knowing possession', 'Controlled substance', 'Intent to distribute (quantity, packaging, scales, cash)'], defenses: ['Lack of knowledge / constructive possession', 'Personal-use quantity', 'Suppression of evidence'], query: '"intent to distribute" AND "constructive possession" AND vehicle' },
    trademark: { issue: 'Trademark infringement (Lanham Act § 32 / § 43(a))', elements: ['Valid, protectable mark', 'Defendant\'s use in commerce', 'Likelihood of confusion (Sleekcraft / Polaroid factors)'], defenses: ['No likelihood of confusion', 'Fair use / descriptive use', 'Laches, abandonment'], query: '"likelihood of confusion" AND (Sleekcraft OR Polaroid) AND beverage' },
    injunct: { issue: 'Preliminary injunction', elements: ['Likelihood of success on the merits', 'Irreparable harm', 'Balance of hardships', 'Public interest'], defenses: ['Delay undermines irreparable harm', 'Adequate remedy at law'], query: '"preliminary injunction" AND "irreparable harm" AND trademark' },
    lease: { issue: 'Commercial lease default', elements: ['Valid lease', 'Tenant breach (rent, covenants)', 'Notice and cure per lease', 'Damages / mitigation'], defenses: ['Landlord\'s prior breach', 'Constructive eviction', 'Failure to mitigate'], query: '"commercial lease" AND default AND mitigat!' },
    negligen: { issue: 'Negligence', elements: ['Duty', 'Breach', 'Causation (actual and proximate)', 'Damages'], defenses: ['Comparative fault', 'Assumption of risk', 'Statute of limitations'], query: 'negligence AND "comparative fault" AND (premises OR vehicle)' },
    custody: { issue: 'Child custody', elements: ['Best interests of the child factors', 'Parenting history and stability', 'Child\'s preference (age-dependent)'], defenses: ['Relocation considerations', 'Evidence of parental unfitness'], query: '"best interests of the child" AND custody AND relocation' },
    trust: { issue: 'Estate & trust planning', elements: ['Capacity and intent', 'Proper execution formalities', 'Funding of the trust', 'Multi-state property (ancillary probate)'], defenses: ['Undue influence challenges', 'Lack of capacity'], query: '"revocable trust" AND "ancillary probate" AND "pour-over will"' },
    visa: { issue: 'Immigration status / visa', elements: ['Eligibility category', 'Admissibility', 'Filing timelines and status maintenance'], defenses: ['Waivers of inadmissibility', 'Adjustment of status options'], query: '"adjustment of status" AND (waiver OR inadmissib!)' },
    contract: { issue: 'Breach of contract', elements: ['Valid contract', 'Plaintiff\'s performance', 'Defendant\'s breach', 'Damages'], defenses: ['Ambiguity / parol evidence', 'Impossibility / frustration', 'Waiver, estoppel'], query: '"breach of contract" AND damages AND (material OR anticipatory)' }
  };
  const AREA_DEFAULT = {
    'Employment': ['terminat'], 'Criminal Defense': ['search'], 'Intellectual Property': ['trademark'], 'Real Estate': ['lease'],
    'Personal Injury': ['negligen'], 'Family': ['custody'], 'Estate Planning': ['trust'], 'Immigration': ['visa'],
    'Corporate': ['contract'], 'Litigation': ['contract']
  };

  // ---------- Agents ----------
  const list = [
    {
      id: 'research', name: 'Research Agent', icon: '🔎', color: '#e6eefc',
      desc: 'Issue outlines, elements, defenses and search strategies.',
      suggestions: ['Outline the key legal issues in this case', 'What defenses should we anticipate?', 'Give me search queries for case law'],
      run(input, c) {
        const hay = ((c ? c.description + ' ' + c.title + ' ' : '') + input).toLowerCase();
        let keys = Object.keys(RESEARCH).filter(k => hay.includes(k));
        if (!keys.length && c) keys = AREA_DEFAULT[c.area] || ['contract'];
        if (!keys.length) keys = ['contract'];
        keys = keys.slice(0, 3);
        let t = `**Research memo${c ? ' — ' + c.title : ''}**\n`;
        if (c && c.court) t += `Forum: ${c.court}\n`;
        t += '\n';
        keys.forEach((k, i) => {
          const r = RESEARCH[k];
          t += `**${i + 1}. ${r.issue}**\nElements to prove:\n${r.elements.map(e => '• ' + e).join('\n')}\nAnticipated defenses:\n${r.defenses.map(e => '• ' + e).join('\n')}\nSuggested search: ${r.query}\n\n`;
        });
        t += `**Next steps**\n• Confirm the controlling jurisdiction's standard for each element\n• Pull the 3–5 most recent appellate decisions for each search\n• Map each element to evidence already in the file${c && c.documents.length ? ` (${c.documents.length} document(s) on file)` : ''}\n\nVerify all authority independently before relying on it.`;
        return { text: t, actions: c ? [{ label: 'Save memo to case notes', type: 'saveNote' }] : [] };
      }
    },
    {
      id: 'drafting', name: 'Drafting Agent', icon: '✍️', color: '#f7efd6',
      desc: 'Demand letters, meet-and-confer letters, motion outlines, client updates.',
      suggestions: ['Draft a demand letter', 'Draft a meet-and-confer letter about late discovery', 'Outline a motion', 'Write a client status update'],
      run(input, c) {
        const i = input.toLowerCase();
        const cl = c ? c.client : '[Client]';
        const opp = c && c.opposing ? c.opposing : '[Opposing Party]';
        const title = c ? c.title : '[Matter]';
        const num = c && c.caseNumber ? ` (Case No. ${c.caseNumber})` : '';
        const facts = c && c.description ? sentences(c.description).slice(0, 2).join(' ') : '[Summarize key facts here.]';
        let t;
        if (/demand/.test(i)) {
          const amt = (c && c.description.match(/\$[\d,]+(?:\.\d{2})?/)) || (input.match(/\$[\d,]+(?:\.\d{2})?/));
          t = `**DEMAND LETTER — DRAFT**\n\n${longToday()}\n\nVIA EMAIL AND CERTIFIED MAIL\n\n${opp}\n\nRe: ${title}${num}\n\nTo Whom It May Concern:\n\nThis firm represents ${cl} in connection with the above matter. ${facts}\n\nBased on these facts, our client has viable claims and is entitled to compensation${amt ? ' of not less than ' + amt[0] : ''}, together with applicable interest, fees and costs.\n\nWe demand that you respond within fourteen (14) days of the date of this letter. If we do not receive a satisfactory response, we are prepared to pursue all available remedies without further notice.\n\nThis letter is written for settlement purposes and is not a complete statement of our client's rights or claims, all of which are expressly reserved.\n\nSincerely,\n\n[Attorney Name]\nCounsel for ${cl}`;
        } else if (/meet|confer|discovery|production/.test(i)) {
          t = `**MEET-AND-CONFER LETTER — DRAFT**\n\n${longToday()}\n\nCounsel for ${opp}\n\nRe: ${title}${num} — Deficient Discovery Responses\n\nCounsel:\n\nI write in a good-faith effort to resolve outstanding discovery issues without court intervention.\n\nOur requests were served on [date]. To date, your client's production remains incomplete, including:\n• [Request No. __] — documents withheld without a privilege log\n• [Request No. __] — boilerplate objections without specificity\n• [Request No. __] — no responsive documents produced\n\nPlease provide complete responses and production within seven (7) days, or let me know your availability to confer by phone this week. If we cannot resolve these issues, we will move to compel and seek fees as permitted by the applicable rules.\n\nRegards,\n\n[Attorney Name]\nCounsel for ${cl}`;
        } else if (/motion|suppress|dismiss|summary judgment|compel/.test(i)) {
          const kind = /suppress/.test(i) ? 'Suppress Evidence' : /dismiss/.test(i) ? 'Dismiss' : /summary/.test(i) ? 'Summary Judgment' : /compel/.test(i) ? 'Compel Discovery' : (c && c.area === 'Criminal Defense' ? 'Suppress Evidence' : 'Summary Judgment');
          t = `**MOTION OUTLINE — Motion to ${kind}**\n${c && c.court ? c.court + '\n' : ''}${title}${num}\n\n**I. Introduction**\n• One-paragraph statement of relief sought and why it should be granted\n\n**II. Statement of Facts**\n• ${facts}\n• Cite record evidence for each fact (declarations, exhibits)\n\n**III. Legal Standard**\n• Governing rule and burden for a motion to ${kind.toLowerCase()}\n\n**IV. Argument**\n• A. Strongest ground — apply law to facts\n• B. Alternative ground\n• C. Anticipate and rebut ${opp}'s likely arguments\n\n**V. Conclusion**\n• Precise relief requested; proposed order attached\n\nChecklist: notice of motion • memorandum • declarations • proposed order • proof of service`;
        } else if (/engage|retain/.test(i)) {
          t = `**ENGAGEMENT LETTER — DRAFT**\n\n${longToday()}\n\nDear ${cl},\n\nThank you for selecting our firm to represent you regarding ${title}. This letter confirms the scope and terms of our engagement.\n\nScope: Representation in ${title}${c ? ' (' + c.area + ')' : ''}. Matters outside this scope require a separate agreement.\n\nFees: Services will be billed at [rate] per hour in 0.1-hour increments. A retainer of [amount] is due upon signing.\n\nResponsibilities: You agree to provide complete and truthful information and to cooperate in the matter.\n\nPlease sign and return a copy of this letter to confirm.\n\nSincerely,\n[Attorney Name]`;
        } else {
          const upcoming = c ? c.deadlines.filter(d => !d.done && daysUntil(d.date) >= 0).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3) : [];
          const open = c ? c.tasks.filter(x => !x.done) : [];
          t = `**CLIENT STATUS UPDATE — DRAFT**\n\nDear ${cl.split(' ')[0]},\n\nI wanted to give you an update on ${title}. The matter is currently in the **${c ? c.status : '[stage]'}** stage.\n\n${upcoming.length ? 'Upcoming dates:\n' + upcoming.map(d => `• ${d.title} — ${fmtDate(d.date)}`).join('\n') + '\n\n' : ''}${open.length ? 'What we are working on:\n' + open.slice(0, 3).map(x => '• ' + x.text).join('\n') + '\n\n' : ''}Please let me know if anything has changed on your end or if you have any questions. I'm happy to schedule a call.\n\nBest regards,\n[Attorney Name]`;
        }
        t += '\n\n— Draft generated by Truynin. Review and edit before sending.';
        return { text: t, actions: c ? [{ label: 'Save draft to case notes', type: 'saveNote' }] : [] };
      }
    },
    {
      id: 'review', name: 'Document Review Agent', icon: '📄', color: '#e3f6ee',
      desc: 'Paste a contract, order or letter — get a summary, key terms and risk flags.',
      suggestions: ['Summarize the latest document in this case', 'Paste a contract clause to review…'],
      run(input, c) {
        let text = input, source = 'your pasted text';
        if (input.length < 160 && c && c.documents.length) { text = c.documents[0].text; source = `“${c.documents[0].name}”`; }
        else if (input.length < 160 && c && c.description) { text = c.description + ' ' + c.notes.map(n => n.text).join(' '); source = 'the case description and notes'; }
        if (text.length < 40) return { text: 'Paste the document text (a contract, court order, letter or email) and I\'ll summarize it, pull out parties, dates and amounts, and flag risky clauses. Or add a document on the case\'s Documents tab and ask me to "summarize the latest document".', actions: [] };
        const sum = summarize(text, Math.min(5, Math.max(2, Math.round(sentences(text).length / 4))));
        const dates = extractDates(text).map(d => fmtDate(d.date));
        const amounts = [...new Set(text.match(/\$\s?[\d,]+(?:\.\d{2})?(?:\s?(?:million|thousand|k))?/gi) || [])];
        const parties = [...new Set(text.match(/\b(?:[A-Z][a-zA-Z&.'-]+\s){0,3}[A-Z][a-zA-Z&.'-]+,?\s(?:Inc|LLC|LLP|Ltd|Corp|Corporation|Company|Co|L\.P|P\.C)\.?/g) || [])].map(p => p.trim());
        const risks = RISKS.filter(([re]) => re.test(text)).map(([re, name]) => {
          const s = sentences(text).find(x => re.test(x));
          return `• **${name}** — “${s.length > 140 ? s.slice(0, 137) + '…' : s}”`;
        });
        const words = text.split(/\s+/).length;
        let t = `**Document review** of ${source} (${words} words)\n\n**Summary**\n${sum.map(s => '• ' + s).join('\n')}\n\n`;
        t += `**Key facts extracted**\n• Parties: ${parties.length ? parties.join('; ') : 'none detected'}\n• Dates: ${dates.length ? dates.join(', ') : 'none detected'}\n• Amounts: ${amounts.length ? amounts.join(', ') : 'none detected'}\n\n`;
        t += `**Risk flags (${risks.length})**\n${risks.length ? risks.join('\n') : '• No common risk clauses detected'}`;
        const actions = c ? [{ label: 'Save review to case notes', type: 'saveNote' }] : [];
        const hits = extractDates(text);
        if (c && hits.length) actions.push({ label: `Add ${hits.length} date(s) as deadlines`, type: 'addDeadlines', payload: hits.map(h => ({ title: labelFor(text, h), date: h.date, type: guessType(labelFor(text, h)) })) });
        return { text: t, actions };
      }
    },
    {
      id: 'deadline', name: 'Deadline Agent', icon: '📅', color: '#fde8e8',
      desc: 'Extracts dates from orders & emails and dockets them to the case.',
      suggestions: ['What\'s due this week?', 'Paste a scheduling order…', 'Show overdue deadlines'],
      run(input, c) {
        const hits = extractDates(input);
        if (hits.length) {
          const items = hits.map(h => { const title = labelFor(input, h); return { title, date: h.date, type: guessType(title) }; });
          let t = `I found **${items.length} date${items.length > 1 ? 's' : ''}** in your text:\n\n${items.map(x => `• **${fmtDate(x.date)}** — ${x.title} _(${x.type}, ${rel(daysUntil(x.date))})_`).join('\n')}`;
          if (!c) t += '\n\nSelect a case above so I can add these deadlines to it.';
          return { text: t.replace(/_\((.*?)\)_/g, '($1)'), actions: c ? [{ label: `Add ${items.length} deadline(s) to ${c.title}`, type: 'addDeadlines', payload: items }] : [] };
        }
        const pool = (c ? c.deadlines.map(d => Object.assign({ caseTitle: c.title }, d)) : Store.allDeadlines()).filter(d => !d.done);
        const i = input.toLowerCase();
        let sel, head;
        if (/overdue|missed|late/.test(i)) { sel = pool.filter(d => daysUntil(d.date) < 0); head = 'Overdue deadlines'; }
        else if (/week/.test(i)) { sel = pool.filter(d => { const n = daysUntil(d.date); return n >= 0 && n <= 7; }); head = 'Due in the next 7 days'; }
        else if (/month/.test(i)) { sel = pool.filter(d => { const n = daysUntil(d.date); return n >= 0 && n <= 31; }); head = 'Due in the next 30 days'; }
        else { sel = pool.filter(d => daysUntil(d.date) >= -30).slice(0, 10); head = 'Upcoming deadlines'; }
        sel.sort((a, b) => a.date.localeCompare(b.date));
        const scope = c ? ` for ${c.title}` : ' across all cases';
        if (!sel.length) return { text: `**${head}${scope}:** none. ✅\n\nTip: paste a court order, scheduling notice or email and I'll pull out every date and docket it.`, actions: [] };
        return { text: `**${head}${scope}**\n\n${sel.map(d => `• **${fmtDate(d.date)}** (${rel(daysUntil(d.date))}) — ${d.title}${c ? '' : ' · ' + d.caseTitle}`).join('\n')}`, actions: [] };
      }
    },
    {
      id: 'intake', name: 'Intake Agent', icon: '🗂️', color: '#efe6fc', noCase: true,
      desc: 'Turns raw client notes into a structured new case file.',
      suggestions: ['Paste intake notes from a client call…'],
      run(input) {
        if (input.trim().length < 30) return { text: 'Paste your notes from a client call or intake form. For example:\n\n"Call with Jordan Blake. Rear-ended by a delivery truck owned by Swift Freight LLC on Oct 2. Neck and back injuries, $12,000 in medical bills so far. Insurance adjuster is pressuring for a quick settlement."\n\nI\'ll detect the client, opposing party, practice area and priority, then create the case for you.', actions: [] };
        const text = input.trim();
        const l = text.toLowerCase();
        const areaRules = [
          ['Personal Injury', /accident|injur|rear-?ended|slip|fall|medical bills|negligen|crash/],
          ['Criminal Defense', /arrest|charged|police|dui|felony|misdemeanor|prosecut|bail/],
          ['Employment', /fired|terminat|employer|wage|overtime|harass|discriminat|hr\b|retaliat/],
          ['Family', /divorce|custody|child support|alimony|spouse|marriage/],
          ['Immigration', /visa|green card|deport|asylum|uscis|citizenship/],
          ['Estate Planning', /\bwill\b|trust|estate|probate|inherit|power of attorney/],
          ['Real Estate', /lease|landlord|tenant|eviction|property|deed|mortgage/],
          ['Intellectual Property', /trademark|copyright|patent|infring|logo|brand/],
          ['Corporate', /contract|shareholder|partnership|llc formation|merger|vendor/]
        ];
        const area = (areaRules.find(([, re]) => re.test(l)) || ['Litigation'])[0];
        const nameMatch = text.match(/(?:client(?: is|:)?|call with|meeting with|spoke with|name(?: is|:)|my name is)\s+((?:[A-Z][a-z'-]+\s?){2,3})/) || text.match(/\b([A-Z][a-z'-]+\s[A-Z][a-z'-]+)\b/);
        const client = nameMatch ? nameMatch[1].trim() : 'New Client';
        const oppMatch = text.match(/\b((?:[A-Z][a-zA-Z&'-]+\s){0,3}(?:Inc|LLC|LLP|Ltd|Corp|Company|Co)\.?)/) || text.match(/(?:against|employer(?: is)?|v\.|versus|owned by|landlord(?: is)?)\s+((?:[A-Z][a-zA-Z&'-]+\s?){1,4})/);
        const opposing = oppMatch ? oppMatch[1].trim() : '';
        const urgent = /urgent|asap|immediately|tomorrow|arrest|court date|statute of limitations|deadline|served|eviction/.test(l);
        const minor = /question|consult|planning|review|someday|no rush/.test(l);
        const priority = urgent ? 'high' : minor ? 'low' : 'medium';
        const short = { 'Personal Injury': 'Personal Injury', 'Criminal Defense': 'Defense', 'Employment': 'Employment Claim', 'Family': 'Family Matter', 'Immigration': 'Immigration Matter', 'Estate Planning': 'Estate Plan', 'Real Estate': 'Real Estate Matter', 'Intellectual Property': 'IP Matter', 'Corporate': 'Corporate Matter', 'Litigation': 'Matter' }[area];
        const lastName = client.split(' ').slice(-1)[0];
        const title = opposing ? `${lastName} v. ${opposing.replace(/,?\s(Inc|LLC|LLP|Ltd|Corp|Company|Co)\.?$/, '')}` : `${lastName} — ${short}`;
        const description = summarize(text, 3).join(' ');
        const dates = extractDates(text, true);
        const fields = { title, client, opposing, area, priority, status: 'Intake', description };
        let t = `**New case ready to create**\n\n• Title: **${title}**\n• Client: ${client}\n• Opposing party: ${opposing || '—'}\n• Practice area: ${area}\n• Priority: ${priority}${urgent ? ' (urgency language detected)' : ''}\n• Summary: ${description}`;
        if (dates.length) t += `\n• Dates mentioned: ${dates.map(d => fmtDate(d.date)).join(', ')}`;
        t += '\n\n**Suggested intake checklist**\n• Run conflict check on ' + (opposing || 'all adverse parties') + '\n• Send engagement letter\n• Collect supporting documents\n• Calendar any limitation periods';
        return { text: t, actions: [{ label: 'Create this case', type: 'createCase', payload: fields }] };
      }
    },
    {
      id: 'billing', name: 'Billing Agent', icon: '💼', color: '#e8f1f3',
      desc: 'Log time in plain English and get hour/fee summaries.',
      suggestions: ['Log 1.5 hours drafting discovery responses', 'Summarize billable time', 'Pre-bill review'],
      run(input, c) {
        const i = input.toLowerCase();
        const logM = input.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b\s*(?:on|for|of|-|—|:)?\s*(.*)/i);
        const minM = input.match(/(\d+)\s*(?:m|min|mins|minutes)\b\s*(?:on|for|of|-|—|:)?\s*(.*)/i);
        if ((logM || minM) && /log|bill|record|add|spent|track|\d/.test(i) && !/summar|report|review/.test(i)) {
          let hours = logM ? parseFloat(logM[1]) : Math.ceil(parseInt(minM[1], 10) / 6) / 10;
          hours = Math.round(hours * 10) / 10;
          let desc = ((logM || minM)[2] || '').replace(/^(on|for)\s+/i, '').trim() || 'Legal services';
          desc = desc.charAt(0).toUpperCase() + desc.slice(1);
          if (!c) return { text: `Ready to log **${hours} h** — “${desc}”. Select a case above first so I know which matter to bill.`, actions: [] };
          const rate = (c.timeEntries[0] && c.timeEntries[0].rate) || 350;
          return { text: `**Time entry**\n• Matter: ${c.title}\n• Date: ${fmtDate(Store.iso(new Date()))}\n• Hours: ${hours} (0.1 increments)\n• Narrative: ${desc}\n• Rate: ${money(rate)}/h → **${money(hours * rate)}**`, actions: [{ label: 'Log this time entry', type: 'logTime', payload: { date: Store.iso(new Date()), hours, desc, rate } }] };
        }
        const cases = c ? [c] : Store.cases();
        const rows = cases.map(x => {
          const h = x.timeEntries.reduce((a, e) => a + e.hours, 0);
          const f = x.timeEntries.reduce((a, e) => a + e.hours * e.rate, 0);
          return { x, h, f };
        }).filter(r => r.h > 0);
        if (/review|pre-?bill|audit/.test(i)) {
          const flags = [];
          cases.forEach(x => x.timeEntries.forEach(e => {
            if (e.desc.split(' ').length < 4) flags.push(`• ${x.title}: “${e.desc}” — narrative too vague for most billing guidelines`);
            if (e.hours >= 6) flags.push(`• ${x.title}: ${e.hours} h on ${fmtDate(e.date)} — consider splitting into task-level entries`);
            if (/review(ed)? (file|email)s?$/i.test(e.desc)) flags.push(`• ${x.title}: “${e.desc}” — specify what was reviewed and why`);
          }));
          return { text: `**Pre-bill review**${c ? ' — ' + c.title : ''}\n\n${flags.length ? flags.join('\n') : '• All entries look billing-ready. ✅'}`, actions: [] };
        }
        if (!rows.length) return { text: `No time logged${c ? ' for ' + c.title : ''} yet. Try: “Log 0.8 hours reviewing opposing counsel's letter”.`, actions: [] };
        const totH = rows.reduce((a, r) => a + r.h, 0), totF = rows.reduce((a, r) => a + r.f, 0);
        let t = `**Billable time summary**${c ? ' — ' + c.title : ' — all cases'}\n\n${rows.map(r => `• ${r.x.title}: ${r.h.toFixed(1)} h · ${money(r.f)}`).join('\n')}\n\n**Total: ${totH.toFixed(1)} h · ${money(totF)}**`;
        if (c) t += '\n\nEntries:\n' + c.timeEntries.map(e => `• ${fmtDate(e.date)} — ${e.hours} h — ${e.desc}`).join('\n');
        return { text: t, actions: c ? [{ label: 'Save summary to case notes', type: 'saveNote' }] : [] };
      }
    }
  ];

  return {
    list,
    get(id) { return list.find(a => a.id === id); },
    extractDates, guessType, labelFor, summarize,
    // Simulated latency so responses feel like an agent working.
    run(agentId, input, caseObj) {
      const a = this.get(agentId);
      return new Promise(resolve => setTimeout(() => resolve(a.run(input, caseObj)), 500 + Math.random() * 600));
    }
  };
})();
