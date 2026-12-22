// Truynin data store.
// Cases are kept in memory for a fast UI and saved to the `cases` table in
// Supabase (one row per case). Writes are batched and retried on failure.
const Store = (function () {
  const STATUSES = ['Intake', 'Active', 'Discovery', 'Trial / Hearing', 'Closed'];
  const AREAS = ['Litigation', 'Employment', 'Family', 'Criminal Defense', 'Corporate', 'Real Estate',
    'Intellectual Property', 'Immigration', 'Estate Planning', 'Personal Injury'];
  const PRIORITIES = ['high', 'medium', 'low'];
  const DEADLINE_TYPES = ['hearing', 'filing', 'meeting', 'other'];
  const LISTS = ['deadlines', 'tasks', 'notes', 'documents', 'timeEntries', 'activity'];

  const uid = () => {
    const b = new Uint8Array(9);
    crypto.getRandomValues(b);
    return Array.from(b, x => x.toString(36).padStart(2, '0')).join('').slice(0, 14);
  };
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const nowIso = () => new Date().toISOString();
  const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);

  // Normalise a case object so bad or old data can't break the UI.
  function clean(input) {
    const c = input && typeof input === 'object' ? input : {};
    const out = {
      id: typeof c.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(c.id) ? c.id : uid(),
      title: str(c.title, 200) || 'Untitled case',
      client: str(c.client, 200), caseNumber: str(c.caseNumber, 100),
      area: AREAS.includes(c.area) ? c.area : 'Litigation',
      court: str(c.court, 200), opposing: str(c.opposing, 200),
      priority: PRIORITIES.includes(c.priority) ? c.priority : 'medium',
      status: STATUSES.includes(c.status) ? c.status : 'Intake',
      description: str(c.description, 20000),
      createdAt: str(c.createdAt, 40) || nowIso()
    };
    LISTS.forEach(k => { out[k] = Array.isArray(c[k]) ? c[k].filter(x => x && typeof x === 'object') : []; });
    out.deadlines = out.deadlines.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d.date)).map(d => ({ id: d.id || uid(), title: str(d.title, 300), date: d.date, type: DEADLINE_TYPES.includes(d.type) ? d.type : 'other', done: !!d.done }));
    out.tasks = out.tasks.map(t => ({ id: t.id || uid(), text: str(t.text, 500), done: !!t.done }));
    out.notes = out.notes.map(n => ({ id: n.id || uid(), text: str(n.text, 50000), createdAt: str(n.createdAt, 40) || nowIso(), source: str(n.source, 60) || 'manual' }));
    out.documents = out.documents.map(d => ({ id: d.id || uid(), name: str(d.name, 200), text: str(d.text, 500000), createdAt: str(d.createdAt, 40) || nowIso() }));
    out.timeEntries = out.timeEntries.map(e => ({ id: e.id || uid(), date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : iso(new Date()), hours: Math.max(0, Math.min(24, +e.hours || 0)), desc: str(e.desc, 1000), rate: Math.max(0, +e.rate || 0) }));
    out.activity = out.activity.slice(0, 200).map(a => ({ at: str(a.at, 40) || nowIso(), text: str(a.text, 300) }));
    return out;
  }

  function samples() {
    const mk = (f, extra) => clean(Object.assign({ activity: [{ at: nowIso(), text: 'Case opened' }] }, f, extra));
    return [
      mk({ title: 'Henderson v. Apex Logistics', client: 'Mark Henderson', caseNumber: 'CV-2026-01142', area: 'Employment',
        court: 'Superior Court, King County', opposing: 'Apex Logistics, Inc.', priority: 'high', status: 'Discovery',
        description: 'Client was terminated two weeks after filing a workplace safety complaint with OSHA. Alleges retaliatory discharge and unpaid overtime of approximately $18,400. Employer claims termination was for repeated tardiness.' },
      {
        deadlines: [
          { title: 'Discovery responses due', date: inDays(4), type: 'filing' },
          { title: 'Deposition of HR manager', date: inDays(11), type: 'meeting' },
          { title: 'Discovery cutoff', date: inDays(38), type: 'filing' }
        ],
        tasks: [{ text: 'Serve second set of interrogatories' }, { text: 'Collect timesheets from client', done: true }, { text: 'Prepare deposition outline' }],
        notes: [{ text: 'Client confirmed OSHA complaint filed on the 3rd; termination letter dated the 17th. Two coworkers willing to testify.' }],
        timeEntries: [
          { date: inDays(-6), hours: 2.5, desc: 'Drafted first set of interrogatories', rate: 350 },
          { date: inDays(-3), hours: 1.2, desc: 'Client call re: timeline and witnesses', rate: 350 }
        ]
      }),
      mk({ title: 'State v. Morales', client: 'Daniel Morales', caseNumber: 'CR-26-3381', area: 'Criminal Defense',
        court: 'District Court, Dept. 4', opposing: 'State Prosecutor’s Office', priority: 'high', status: 'Trial / Hearing',
        description: 'Client charged with possession with intent to distribute following a vehicle search. Search conducted without a warrant after a traffic stop for an expired registration. Strong grounds for a motion to suppress.' },
      {
        deadlines: [{ title: 'Suppression motion hearing', date: inDays(1), type: 'hearing' }, { title: 'Pretrial conference', date: inDays(16), type: 'hearing' }],
        tasks: [{ text: 'Subpoena bodycam footage', done: true }, { text: 'Prepare client for hearing testimony' }],
        timeEntries: [{ date: inDays(-2), hours: 4, desc: 'Drafted motion to suppress', rate: 300 }]
      }),
      mk({ title: 'Liu Trademark Dispute', client: 'Lumen Tea Co. (Grace Liu)', caseNumber: 'IP-2026-0077', area: 'Intellectual Property',
        court: 'U.S. District Court, N.D. Cal.', opposing: 'Lumina Beverages LLC', priority: 'medium', status: 'Active',
        description: 'Competitor launched a beverage line under the mark "Lumina" with similar packaging. Client holds a registered mark since 2019. Seeking injunction and damages for trademark infringement and unfair competition.' },
      { deadlines: [{ title: 'File answer to counterclaim', date: inDays(9), type: 'filing' }], tasks: [{ text: 'Gather evidence of consumer confusion' }] }),
      mk({ title: 'Rivera: Wrongful Termination', client: 'Sofia Rivera', area: 'Employment', opposing: 'Brightline Health', priority: 'medium', status: 'Intake',
        description: 'Potential client reports termination after requesting medical leave. Needs conflict check and engagement letter.' },
      { deadlines: [{ title: 'Initial consultation', date: inDays(2), type: 'meeting' }] }),
      mk({ title: 'Okafor Estate Plan', client: 'Chinwe Okafor', caseNumber: 'EP-1093', area: 'Estate Planning', priority: 'low', status: 'Active',
        description: 'Revocable living trust, pour-over will, and healthcare directive for client with two adult children and real property in two states.' },
      { deadlines: [{ title: 'Signing meeting', date: inDays(20), type: 'meeting' }], tasks: [{ text: 'Draft trust instrument' }, { text: 'Obtain property deeds', done: true }] }),
      mk({ title: 'Patel Lease Default', client: 'Raj Patel', caseNumber: 'RE-2025-882', area: 'Real Estate', court: 'Municipal Court',
        opposing: 'Westgate Retail Partners', priority: 'low', status: 'Closed', description: 'Commercial tenant default. Settled for $42,000 with mutual release.' }, {})
    ];
  }

  // ---------------- state & sync ----------------
  let sb = null, userId = null;
  let cases = [];
  const dirty = new Set(), removed = new Set();
  const blocked = new Set(); // cases the plan limit kept from saving
  const isLimit = err => /PLAN_LIMIT/.test((err && err.message) || '');
  let timer = null, flushing = false, status = 'saved';
  const statusListeners = [];

  function setStatus(s) { status = s; statusListeners.forEach(fn => fn(s)); }
  function schedule(delay) { clearTimeout(timer); timer = setTimeout(flush, delay == null ? 500 : delay); }
  function touch(id) { dirty.add(id); removed.delete(id); setStatus('saving'); schedule(); }
  function retryBlocked() { blocked.forEach(id => { if (getCase(id)) dirty.add(id); }); blocked.clear(); if (dirty.size) { setStatus('saving'); schedule(0); } }

  async function flush() {
    if (flushing) { schedule(300); return; }
    if (!dirty.size && !removed.size) { setStatus('saved'); return; }
    flushing = true;
    const up = [...dirty], del = [...removed];
    dirty.clear(); removed.clear();
    try {
      if (up.length) {
        const rows = up.map(getCase).filter(Boolean).map(c => ({ user_id: userId, id: c.id, data: c }));
        if (rows.length) {
          const { error } = await sb.from('cases').upsert(rows, { onConflict: 'user_id,id' });
          if (error && isLimit(error)) {
            // The plan's open-case limit refused at least one row. Save the rest
            // one by one and hold back the refused ones until the user upgrades.
            for (const row of rows) {
              const r = await sb.from('cases').upsert([row], { onConflict: 'user_id,id' });
              if (r.error && isLimit(r.error)) blocked.add(row.id);
              else if (r.error) throw r.error;
              else blocked.delete(row.id);
            }
          } else if (error) throw error;
          else rows.forEach(r => blocked.delete(r.id));
        }
      }
      if (del.length) {
        const { error } = await sb.from('cases').delete().in('id', del);
        if (error) throw error;
      }
      flushing = false;
      if (dirty.size || removed.size) flush(); else setStatus(blocked.size ? 'limit' : 'saved');
    } catch (err) {
      up.forEach(id => { if (!removed.has(id)) dirty.add(id); });
      del.forEach(id => { if (!dirty.has(id)) removed.add(id); });
      flushing = false;
      setStatus('error');
      console.error('Save failed', err);
      schedule(5000);
    }
  }

  window.addEventListener('beforeunload', e => {
    if (dirty.size || removed.size || flushing) { flush(); e.preventDefault(); e.returnValue = ''; }
  });

  function getCase(id) { return cases.find(c => c.id === id); }
  function log(c, text) { c.activity.unshift({ at: nowIso(), text }); if (c.activity.length > 200) c.activity.length = 200; }

  return {
    STATUSES, AREAS, PRIORITIES, DEADLINE_TYPES, uid, iso, inDays,

    async init(client, uidValue) {
      sb = client; userId = uidValue;
      const { data, error } = await sb.from('cases').select('id, data').order('created_at', { ascending: false });
      if (error) throw error;
      cases = data.map(r => clean(Object.assign({}, r.data, { id: r.id })));
    },
    onStatus(fn) { statusListeners.push(fn); fn(status); },
    status: () => status,
    flush,

    cases: () => cases,
    getCase,
    createCase(fields) {
      const c = clean(Object.assign({}, fields, { id: uid(), createdAt: nowIso() }));
      c.activity = [{ at: nowIso(), text: 'Case opened' }];
      cases.unshift(c); touch(c.id);
      return c;
    },
    updateCase(id, fields) {
      const c = getCase(id); if (!c) return;
      if (fields.status && fields.status !== c.status) log(c, `Status changed from ${c.status} to ${fields.status}`);
      const merged = clean(Object.assign({}, c, fields, { id: c.id }));
      Object.assign(c, merged);
      if (!('status' in fields) || Object.keys(fields).length > 1) log(c, 'Case details edited');
      touch(c.id);
    },
    blockedCount: () => blocked.size,
    retryBlocked,
    deleteCase(id) {
      cases = cases.filter(c => c.id !== id);
      blocked.delete(id);
      dirty.delete(id); removed.add(id); setStatus('saving'); schedule(0);
    },

    addItem(caseId, list, item, activityText) {
      const c = getCase(caseId); if (!c) return;
      const entry = Object.assign({ id: uid() }, item);
      c[list].unshift(entry);
      if (activityText) log(c, activityText);
      touch(c.id);
      return entry;
    },
    updateItem(caseId, list, itemId, fields, activityText) {
      const c = getCase(caseId); if (!c) return;
      const it = c[list].find(x => x.id === itemId); if (!it) return;
      Object.assign(it, fields);
      if (activityText) log(c, activityText);
      touch(c.id);
    },
    removeItem(caseId, list, itemId) {
      const c = getCase(caseId); if (!c) return;
      c[list] = c[list].filter(x => x.id !== itemId);
      touch(c.id);
    },

    allDeadlines() {
      const out = [];
      cases.forEach(c => c.deadlines.forEach(d => out.push(Object.assign({ caseId: c.id, caseTitle: c.title }, d))));
      return out.sort((a, b) => a.date.localeCompare(b.date));
    },

    addSamples() { const s = samples(); s.forEach(c => { cases.push(c); touch(c.id); }); return s.length; },
    exportJSON() { return JSON.stringify({ app: 'truynin', version: 2, exportedAt: nowIso(), cases }, null, 2); },
    importJSON(text) {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.cases) ? parsed.cases : null;
      if (!list) throw new Error('This file doesn’t contain Truynin cases.');
      let added = 0, updated = 0;
      list.slice(0, 2000).forEach(raw => {
        const c = clean(raw);
        const i = cases.findIndex(x => x.id === c.id);
        if (i >= 0) { cases[i] = c; updated++; } else { cases.push(c); added++; }
        touch(c.id);
      });
      return { added, updated };
    },
    deleteAll() { blocked.clear(); cases.forEach(c => { dirty.delete(c.id); removed.add(c.id); }); cases = []; setStatus('saving'); schedule(0); }
  };
})();
