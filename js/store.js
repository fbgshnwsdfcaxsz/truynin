// Truynin data store — everything lives in localStorage (no server).
const Store = (function () {
  const KEY = 'truynin.v1';

  const STATUSES = ['Intake', 'Active', 'Discovery', 'Trial / Hearing', 'Closed'];
  const AREAS = ['Litigation', 'Employment', 'Family', 'Criminal Defense', 'Corporate', 'Real Estate',
    'Intellectual Property', 'Immigration', 'Estate Planning', 'Personal Injury'];
  const PRIORITIES = ['high', 'medium', 'low'];
  const DEADLINE_TYPES = ['hearing', 'filing', 'meeting', 'other'];

  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const iso = d => {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 10);
  };
  const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const nowIso = () => new Date().toISOString();

  function blankCase(fields) {
    return Object.assign({
      id: uid(), title: '', client: '', caseNumber: '', area: 'Litigation', court: '', opposing: '',
      priority: 'medium', status: 'Intake', description: '', createdAt: nowIso(),
      deadlines: [], tasks: [], notes: [], documents: [], timeEntries: [], activity: []
    }, fields);
  }

  function seed() {
    const mk = (f, extra) => {
      const c = blankCase(f);
      Object.assign(c, extra);
      c.activity = [{ at: nowIso(), text: 'Case opened' }];
      return c;
    };
    return [
      mk({ title: 'Henderson v. Apex Logistics', client: 'Mark Henderson', caseNumber: 'CV-2026-01142', area: 'Employment',
        court: 'Superior Court, King County', opposing: 'Apex Logistics, Inc.', priority: 'high', status: 'Discovery',
        description: 'Client was terminated two weeks after filing a workplace safety complaint with OSHA. Alleges retaliatory discharge and unpaid overtime of approximately $18,400. Employer claims termination was for repeated tardiness.' },
        {
          deadlines: [
            { id: uid(), title: 'Discovery responses due', date: inDays(4), type: 'filing', done: false },
            { id: uid(), title: 'Deposition of HR manager', date: inDays(11), type: 'meeting', done: false },
            { id: uid(), title: 'Discovery cutoff', date: inDays(38), type: 'filing', done: false }
          ],
          tasks: [
            { id: uid(), text: 'Serve second set of interrogatories', done: false },
            { id: uid(), text: 'Collect timesheets from client', done: true },
            { id: uid(), text: 'Prepare deposition outline', done: false }
          ],
          notes: [{ id: uid(), text: 'Client confirmed OSHA complaint filed on the 3rd; termination letter dated the 17th. Two coworkers willing to testify.', createdAt: nowIso(), source: 'manual' }],
          timeEntries: [
            { id: uid(), date: inDays(-6), hours: 2.5, desc: 'Drafted first set of interrogatories', rate: 350 },
            { id: uid(), date: inDays(-3), hours: 1.2, desc: 'Client call re: timeline and witnesses', rate: 350 }
          ]
        }),
      mk({ title: 'State v. Morales', client: 'Daniel Morales', caseNumber: 'CR-26-3381', area: 'Criminal Defense',
        court: 'District Court, Dept. 4', opposing: 'State Prosecutor\'s Office', priority: 'high', status: 'Trial / Hearing',
        description: 'Client charged with possession with intent to distribute following a vehicle search. Search conducted without a warrant after a traffic stop for an expired registration. Strong grounds for a motion to suppress.' },
        {
          deadlines: [
            { id: uid(), title: 'Suppression motion hearing', date: inDays(1), type: 'hearing', done: false },
            { id: uid(), title: 'Pretrial conference', date: inDays(16), type: 'hearing', done: false }
          ],
          tasks: [
            { id: uid(), text: 'Subpoena bodycam footage', done: true },
            { id: uid(), text: 'Prepare client for hearing testimony', done: false }
          ],
          timeEntries: [{ id: uid(), date: inDays(-2), hours: 4, desc: 'Drafted motion to suppress', rate: 300 }]
        }),
      mk({ title: 'Liu Trademark Dispute', client: 'Lumen Tea Co. (Grace Liu)', caseNumber: 'IP-2026-0077', area: 'Intellectual Property',
        court: 'U.S. District Court, N.D. Cal.', opposing: 'Lumina Beverages LLC', priority: 'medium', status: 'Active',
        description: 'Competitor launched a beverage line under the mark "Lumina" with similar packaging. Client holds a registered mark since 2019. Seeking injunction and damages for trademark infringement and unfair competition.' },
        {
          deadlines: [{ id: uid(), title: 'File answer to counterclaim', date: inDays(9), type: 'filing', done: false }],
          tasks: [{ id: uid(), text: 'Gather evidence of consumer confusion', done: false }]
        }),
      mk({ title: 'Rivera — Wrongful Termination', client: 'Sofia Rivera', caseNumber: '', area: 'Employment',
        court: '', opposing: 'Brightline Health', priority: 'medium', status: 'Intake',
        description: 'Potential client reports termination after requesting medical leave. Needs conflict check and engagement letter.' },
        { deadlines: [{ id: uid(), title: 'Initial consultation', date: inDays(2), type: 'meeting', done: false }] }),
      mk({ title: 'Okafor Estate Plan', client: 'Chinwe Okafor', caseNumber: 'EP-1093', area: 'Estate Planning',
        court: '', opposing: '', priority: 'low', status: 'Active',
        description: 'Revocable living trust, pour-over will, and healthcare directive for client with two adult children and real property in two states.' },
        {
          deadlines: [{ id: uid(), title: 'Signing meeting', date: inDays(20), type: 'meeting', done: false }],
          tasks: [{ id: uid(), text: 'Draft trust instrument', done: false }, { id: uid(), text: 'Obtain property deeds', done: true }]
        }),
      mk({ title: 'Patel Lease Default', client: 'Raj Patel', caseNumber: 'RE-2025-882', area: 'Real Estate',
        court: 'Municipal Court', opposing: 'Westgate Retail Partners', priority: 'low', status: 'Closed',
        description: 'Commercial tenant default. Settled for $42,000 with mutual release.' }, {})
    ];
  }

  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.cases)) return parsed;
      }
    } catch (e) { /* fall through to seed */ }
    const fresh = { cases: seed() };
    persist(fresh);
    return fresh;
  }
  function persist(s) { localStorage.setItem(KEY, JSON.stringify(s || state)); }

  const listeners = [];
  function changed() { persist(); listeners.forEach(fn => fn()); }

  function getCase(id) { return state.cases.find(c => c.id === id); }
  function log(c, text) { c.activity.unshift({ at: nowIso(), text }); }

  return {
    STATUSES, AREAS, PRIORITIES, DEADLINE_TYPES, uid, iso, inDays,
    onChange(fn) { listeners.push(fn); },
    cases() { return state.cases; },
    getCase,
    createCase(fields) {
      const c = blankCase(fields);
      c.activity = [{ at: nowIso(), text: 'Case opened' }];
      state.cases.unshift(c);
      changed();
      return c;
    },
    updateCase(id, fields) {
      const c = getCase(id); if (!c) return;
      if (fields.status && fields.status !== c.status) log(c, `Status changed from ${c.status} to ${fields.status}`);
      Object.assign(c, fields);
      if (!fields.status) log(c, 'Case details updated');
      changed();
    },
    deleteCase(id) { state.cases = state.cases.filter(c => c.id !== id); changed(); },

    addItem(caseId, list, item, activityText) {
      const c = getCase(caseId); if (!c) return;
      const entry = Object.assign({ id: uid() }, item);
      c[list].unshift(entry);
      if (activityText) log(c, activityText);
      changed();
      return entry;
    },
    updateItem(caseId, list, itemId, fields, activityText) {
      const c = getCase(caseId); if (!c) return;
      const it = c[list].find(x => x.id === itemId); if (!it) return;
      Object.assign(it, fields);
      if (activityText) log(c, activityText);
      changed();
    },
    removeItem(caseId, list, itemId) {
      const c = getCase(caseId); if (!c) return;
      c[list] = c[list].filter(x => x.id !== itemId);
      changed();
    },

    allDeadlines() {
      const out = [];
      state.cases.forEach(c => c.deadlines.forEach(d => out.push(Object.assign({ caseId: c.id, caseTitle: c.title }, d))));
      return out.sort((a, b) => a.date.localeCompare(b.date));
    },
    exportJSON() { return JSON.stringify(state, null, 2); },
    importJSON(text) {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.cases)) throw new Error('File does not contain Truynin cases');
      parsed.cases = parsed.cases.map(c => blankCase(c));
      state = parsed; changed();
    },
    reset() { state = { cases: seed() }; changed(); }
  };
})();
