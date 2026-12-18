// Truynin workspace — views, routing and interactions.
(function () {
  const view = document.getElementById('view');
  const pageTitle = document.getElementById('pageTitle');
  const modalRoot = document.getElementById('modalRoot');

  // ---------- helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const plain = s => s.replace(/\*\*(.+?)\*\*/g, '$1');
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const parseDate = s => new Date(s + 'T00:00:00');
  const daysUntil = s => Math.round((parseDate(s) - today()) / 86400000);
  const fmtDate = s => parseDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtWhen = s => new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const relDays = n => n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : n < 0 ? `${-n} days overdue` : `In ${n} days`;
  const money = n => '$' + n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  const TYPE_ICON = { hearing: '⚖️', filing: '📨', meeting: '🤝', other: '📌' };

  function dateChip(s) {
    const d = parseDate(s), n = daysUntil(s);
    const cls = n < 0 ? 'overdue' : n <= 3 ? 'soon' : '';
    return `<div class="date-chip ${cls}"><div class="m">${d.toLocaleDateString(undefined, { month: 'short' })}</div><div class="d">${d.getDate()}</div></div>`;
  }
  const priBadge = p => `<span class="badge badge-${p}">${p.charAt(0).toUpperCase() + p.slice(1)}</span>`;
  const statusBadge = s => `<span class="badge badge-status">${esc(s)}</span>`;

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2400);
  }

  function modal(title, body, { onSave, saveLabel = 'Save', danger } = {}) {
    modalRoot.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">✕</button></div>
          <form id="modalForm">
            <div class="modal-body">${body}</div>
            <div class="modal-foot">
              <button type="button" class="btn btn-ghost" data-close>Cancel</button>
              <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-dark'}">${esc(saveLabel)}</button>
            </div>
          </form>
        </div>
      </div>`;
    const close = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    modalRoot.querySelector('.modal-backdrop').addEventListener('mousedown', e => { if (e.target.classList.contains('modal-backdrop')) close(); });
    const form = document.getElementById('modalForm');
    form.addEventListener('submit', e => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      if (onSave && onSave(data) !== false) close();
    });
    const first = form.querySelector('input, textarea, select');
    if (first) first.focus();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') modalRoot.innerHTML = ''; });

  const options = (list, sel) => list.map(v => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v.charAt(0).toUpperCase() + v.slice(1))}</option>`).join('');

  function caseForm(c) {
    c = c || {};
    return `<div class="form-grid">
      <div class="field full"><label>Case title *</label><input name="title" required value="${esc(c.title)}" placeholder="e.g. Smith v. Acme Corp."></div>
      <div class="field"><label>Client *</label><input name="client" required value="${esc(c.client)}"></div>
      <div class="field"><label>Case / matter number</label><input name="caseNumber" value="${esc(c.caseNumber)}"></div>
      <div class="field"><label>Practice area</label><select name="area">${options(Store.AREAS, c.area || 'Litigation')}</select></div>
      <div class="field"><label>Opposing party</label><input name="opposing" value="${esc(c.opposing)}"></div>
      <div class="field"><label>Court / venue</label><input name="court" value="${esc(c.court)}"></div>
      <div class="field"><label>Priority</label><select name="priority">${options(Store.PRIORITIES, c.priority || 'medium')}</select></div>
      <div class="field"><label>Status</label><select name="status">${options(Store.STATUSES, c.status || 'Intake')}</select></div>
      <div class="field full"><label>Facts / description</label><textarea name="description" rows="4" placeholder="Key facts — the AI agents use this as context.">${esc(c.description)}</textarea></div>
    </div>`;
  }

  function openNewCase() {
    modal('New case', caseForm(), {
      saveLabel: 'Create case',
      onSave: d => { const c = Store.createCase(d); toast('Case created'); go(`case/${c.id}`); }
    });
  }

  // ---------- routing ----------
  const ui = { casesMode: 'list', q: '', fStatus: '', fArea: '', fPri: '', caseTab: 'deadlines', calMonth: null, agent: 'research', agentCase: '' };
  const chats = {};

  function go(path) { location.hash = '#/' + path; }
  function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    const name = parts[0] || 'dashboard';
    document.querySelectorAll('.side-nav [data-route]').forEach(b => b.classList.toggle('active', b.dataset.route === name || (name === 'case' && b.dataset.route === 'cases')));
    document.getElementById('sidebar').classList.remove('open');
    window.scrollTo(0, 0);
    if (name === 'cases') return renderCases();
    if (name === 'case') return renderCase(parts[1]);
    if (name === 'agents') { if (parts[1]) ui.agent = parts[1]; if (parts[2]) ui.agentCase = parts[2]; return renderAgents(); }
    if (name === 'calendar') return renderCalendar();
    return renderDashboard();
  }
  window.addEventListener('hashchange', route);

  // ---------- dashboard ----------
  function renderDashboard() {
    pageTitle.textContent = 'Dashboard';
    const cases = Store.cases();
    const open = cases.filter(c => c.status !== 'Closed');
    const dl = Store.allDeadlines().filter(d => !d.done);
    const week = dl.filter(d => { const n = daysUntil(d.date); return n >= 0 && n <= 7; });
    const overdue = dl.filter(d => daysUntil(d.date) < 0);
    const tasks = open.reduce((a, c) => a + c.tasks.filter(t => !t.done).length, 0);
    const hours = cases.reduce((a, c) => a + c.timeEntries.reduce((s, e) => s + e.hours, 0), 0);
    const fees = cases.reduce((a, c) => a + c.timeEntries.reduce((s, e) => s + e.hours * e.rate, 0), 0);
    const upcoming = dl.filter(d => daysUntil(d.date) >= -14).slice(0, 8);
    const highs = open.filter(c => c.priority === 'high');
    const byStatus = Store.STATUSES.map(s => [s, cases.filter(c => c.status === s).length]);
    const max = Math.max(1, ...byStatus.map(x => x[1]));

    view.innerHTML = `
      <div class="stat-grid">
        <div class="card stat"><div class="label">Open cases</div><div class="value">${open.length}</div><div class="sub">${highs.length} high priority</div></div>
        <div class="card stat"><div class="label">Deadlines this week</div><div class="value">${week.length}</div><div class="sub" style="${overdue.length ? 'color:var(--red);font-weight:600' : ''}">${overdue.length} overdue</div></div>
        <div class="card stat"><div class="label">Open tasks</div><div class="value">${tasks}</div><div class="sub">across active matters</div></div>
        <div class="card stat"><div class="label">Billable hours</div><div class="value">${hours.toFixed(1)}</div><div class="sub">${money(fees)} unbilled</div></div>
      </div>
      <div class="dash-grid">
        <div class="card">
          <div class="card-head"><h3>Upcoming deadlines</h3><button class="btn btn-ghost btn-sm" data-go="calendar">Calendar →</button></div>
          <ul class="list">${upcoming.length ? upcoming.map(d => `
            <li class="list-item clickable" data-go="case/${d.caseId}">
              ${dateChip(d.date)}
              <div class="grow"><div class="title">${TYPE_ICON[d.type] || ''} ${esc(d.title)}</div><div class="meta">${esc(d.caseTitle)} · ${relDays(daysUntil(d.date))}</div></div>
            </li>`).join('') : '<li class="empty">No upcoming deadlines 🎉</li>'}</ul>
        </div>
        <div style="display:flex;flex-direction:column;gap:1.2rem">
          <div class="card">
            <div class="card-head"><h3>Caseload by stage</h3></div>
            <div class="card-pad">${byStatus.map(([s, n]) => `
              <div style="display:flex;align-items:center;gap:.7rem;margin-bottom:.55rem;font-size:.88rem">
                <span style="width:110px;color:var(--muted)">${esc(s)}</span>
                <div style="flex:1;background:var(--bg);border-radius:6px;height:12px;overflow:hidden"><div style="width:${n / max * 100}%;height:100%;background:var(--gold-500);border-radius:6px"></div></div>
                <strong style="width:20px;text-align:right">${n}</strong>
              </div>`).join('')}</div>
          </div>
          <div class="card">
            <div class="card-head"><h3>Quick agent actions</h3></div>
            <ul class="list">${Agents.list.slice(0, 4).map(a => `
              <li class="list-item clickable" data-go="agents/${a.id}">
                <div class="agent-icon" style="width:36px;height:36px;font-size:1.1rem;margin:0;background:${a.color}">${a.icon}</div>
                <div class="grow"><div class="title">${esc(a.name)}</div><div class="meta">${esc(a.desc)}</div></div>
              </li>`).join('')}</ul>
          </div>
        </div>
      </div>
      <div class="card" style="margin-top:1.2rem">
        <div class="card-head"><h3>High-priority matters</h3><button class="btn btn-ghost btn-sm" data-go="cases">All cases →</button></div>
        <ul class="list">${highs.length ? highs.map(c => caseListItem(c)).join('') : '<li class="empty">No high-priority matters.</li>'}</ul>
      </div>`;
  }

  function caseListItem(c) {
    const next = c.deadlines.filter(d => !d.done && daysUntil(d.date) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
    return `<li class="list-item clickable" data-go="case/${c.id}">
      <div class="grow"><div class="title">${esc(c.title)}</div><div class="meta">${esc(c.client)} · ${esc(c.area)}${next ? ' · Next: ' + esc(next.title) + ' (' + fmtDate(next.date) + ')' : ''}</div></div>
      ${statusBadge(c.status)} ${priBadge(c.priority)}
    </li>`;
  }

  // ---------- cases ----------
  function filteredCases() {
    const q = ui.q.toLowerCase();
    return Store.cases().filter(c =>
      (!q || [c.title, c.client, c.caseNumber, c.opposing, c.court, c.description].join(' ').toLowerCase().includes(q)) &&
      (!ui.fStatus || c.status === ui.fStatus) && (!ui.fArea || c.area === ui.fArea) && (!ui.fPri || c.priority === ui.fPri));
  }

  function renderCases() {
    pageTitle.textContent = 'Cases';
    view.innerHTML = `
      <div class="toolbar">
        <input type="search" id="caseSearch" placeholder="Search cases, clients, numbers…" value="${esc(ui.q)}">
        <select id="fStatus"><option value="">All statuses</option>${Store.STATUSES.map(s => `<option ${s === ui.fStatus ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select id="fArea"><option value="">All practice areas</option>${Store.AREAS.map(s => `<option ${s === ui.fArea ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select id="fPri"><option value="">Any priority</option>${options(Store.PRIORITIES, ui.fPri)}</select>
        <div class="seg"><button data-mode="list" class="${ui.casesMode === 'list' ? 'active' : ''}">☰ List</button><button data-mode="board" class="${ui.casesMode === 'board' ? 'active' : ''}">▦ Board</button></div>
      </div>
      <div id="casesBody"></div>`;
    const bind = (id, key) => document.getElementById(id).addEventListener('input', e => { ui[key] = e.target.value; renderCasesBody(); });
    bind('caseSearch', 'q'); bind('fStatus', 'fStatus'); bind('fArea', 'fArea'); bind('fPri', 'fPri');
    view.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { ui.casesMode = b.dataset.mode; renderCases(); }));
    renderCasesBody();
  }

  function renderCasesBody() {
    const body = document.getElementById('casesBody');
    const list = filteredCases();
    if (ui.casesMode === 'board') {
      body.innerHTML = `<div class="kanban">${Store.STATUSES.map(s => {
        const items = list.filter(c => c.status === s);
        return `<div class="k-col" data-status="${esc(s)}"><h4><span>${esc(s)}</span><span>${items.length}</span></h4>
          ${items.map(c => `<div class="k-card p-${c.priority}" draggable="true" data-id="${c.id}">
            <div class="title">${esc(c.title)}</div><div class="meta">${esc(c.client)}</div>
            <div class="meta" style="margin-top:.4rem">${esc(c.area)} · ${c.tasks.filter(t => !t.done).length} open tasks</div>
          </div>`).join('')}</div>`;
      }).join('')}</div>
      <p class="muted small" style="margin-top:.8rem">Drag cards between columns to update a case's stage.</p>`;
      body.querySelectorAll('.k-card').forEach(card => {
        card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', card.dataset.id); card.classList.add('dragging'); });
        card.addEventListener('dragend', () => card.classList.remove('dragging'));
        card.addEventListener('click', () => go('case/' + card.dataset.id));
      });
      body.querySelectorAll('.k-col').forEach(col => {
        col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drag-over'); });
        col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
        col.addEventListener('drop', e => {
          e.preventDefault(); col.classList.remove('drag-over');
          const id = e.dataTransfer.getData('text/plain');
          const c = Store.getCase(id);
          if (c && c.status !== col.dataset.status) { Store.updateCase(id, { status: col.dataset.status }); toast(`Moved to ${col.dataset.status}`); renderCasesBody(); }
        });
      });
      return;
    }
    body.innerHTML = `<div class="card table-wrap">${list.length ? `<table class="cases">
      <thead><tr><th>Case</th><th>Client</th><th class="hide-sm">Practice area</th><th>Status</th><th>Priority</th><th class="hide-sm">Next deadline</th></tr></thead>
      <tbody>${list.map(c => {
        const next = c.deadlines.filter(d => !d.done).sort((a, b) => a.date.localeCompare(b.date))[0];
        return `<tr data-go="case/${c.id}">
          <td><div class="case-title">${esc(c.title)}</div><div class="case-num">${esc(c.caseNumber || 'No case number')}</div></td>
          <td>${esc(c.client)}</td><td class="hide-sm">${esc(c.area)}</td><td>${statusBadge(c.status)}</td><td>${priBadge(c.priority)}</td>
          <td class="hide-sm">${next ? `${fmtDate(next.date)}<div class="case-num">${esc(next.title)}</div>` : '<span class="muted">—</span>'}</td>
        </tr>`;
      }).join('')}</tbody></table>` : '<div class="empty">No cases match your filters.</div>'}</div>`;
  }

  // ---------- case detail ----------
  function renderCase(id) {
    const c = Store.getCase(id);
    if (!c) { view.innerHTML = '<div class="card empty">Case not found. <a href="#/cases">Back to cases</a></div>'; pageTitle.textContent = 'Case'; return; }
    pageTitle.textContent = 'Case file';
    const tabs = [['deadlines', `Deadlines (${c.deadlines.length})`], ['tasks', `Tasks (${c.tasks.filter(t => !t.done).length})`], ['notes', `Notes (${c.notes.length})`], ['documents', `Documents (${c.documents.length})`], ['time', 'Time']];
    view.innerHTML = `
      <button class="back-link" data-go="cases">← All cases</button>
      <div class="detail-head">
        <div>
          <h2>${esc(c.title)}</h2>
          <div class="detail-badges">${statusBadge(c.status)} ${priBadge(c.priority)} <span class="badge">${esc(c.area)}</span>${c.caseNumber ? ` <span class="badge">${esc(c.caseNumber)}</span>` : ''}</div>
        </div>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <select id="statusSel" style="width:auto">${options(Store.STATUSES, c.status)}</select>
          <button class="btn btn-ghost btn-sm" id="editCase">Edit</button>
          <button class="btn btn-danger btn-sm" id="delCase">Delete</button>
        </div>
      </div>
      <div class="detail-grid">
        <div class="detail-col">
          <div class="card">
            <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${ui.caseTab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
            <div class="tab-panel" id="tabPanel"></div>
          </div>
        </div>
        <div class="detail-col">
          <div class="card card-pad">
            <h3 style="font-size:1rem">Overview</h3>
            <dl class="kv">
              <dt>Client</dt><dd>${esc(c.client)}</dd>
              <dt>Opposing party</dt><dd>${esc(c.opposing) || '—'}</dd>
              <dt>Court / venue</dt><dd>${esc(c.court) || '—'}</dd>
              <dt>Opened</dt><dd>${fmtWhen(c.createdAt)}</dd>
            </dl>
            <p style="margin:1rem 0 0;font-size:.92rem;white-space:pre-wrap">${esc(c.description) || '<span class="muted">No description yet.</span>'}</p>
          </div>
          <div class="card">
            <div class="card-head"><h3>Ask an agent about this case</h3></div>
            <ul class="list">${Agents.list.filter(a => !a.noCase).map(a => `
              <li class="list-item clickable" data-go="agents/${a.id}/${c.id}">
                <div class="agent-icon" style="width:32px;height:32px;font-size:1rem;margin:0;background:${a.color}">${a.icon}</div>
                <div class="grow"><div class="title" style="font-size:.88rem">${esc(a.name)}</div></div><span class="muted">→</span>
              </li>`).join('')}</ul>
          </div>
          <div class="card card-pad">
            <h3 style="font-size:1rem">Activity</h3>
            <ul class="timeline">${c.activity.slice(0, 12).map(a => `<li>${esc(a.text)}<div class="when">${fmtWhen(a.at)}</div></li>`).join('')}</ul>
          </div>
        </div>
      </div>`;

    document.getElementById('statusSel').addEventListener('change', e => { Store.updateCase(c.id, { status: e.target.value }); toast('Status updated'); renderCase(c.id); });
    document.getElementById('editCase').addEventListener('click', () => modal('Edit case', caseForm(c), { onSave: d => { Store.updateCase(c.id, d); toast('Case updated'); renderCase(c.id); } }));
    document.getElementById('delCase').addEventListener('click', () => modal('Delete case?', `<p>This permanently deletes <strong>${esc(c.title)}</strong> and all of its deadlines, tasks, notes and documents.</p>`, {
      saveLabel: 'Delete case', danger: true, onSave: () => { Store.deleteCase(c.id); toast('Case deleted'); go('cases'); }
    }));
    view.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { ui.caseTab = b.dataset.tab; renderCase(c.id); }));
    renderTab(c);
  }

  function renderTab(c) {
    const p = document.getElementById('tabPanel');
    const rerender = () => renderCase(c.id);
    const tab = ui.caseTab;
    if (tab === 'deadlines') {
      const items = c.deadlines.slice().sort((a, b) => a.date.localeCompare(b.date));
      p.innerHTML = `
        <form class="inline-form" id="addForm">
          <input name="title" placeholder="Deadline (e.g. Reply brief due)" required>
          <input name="date" type="date" required value="${Store.inDays(7)}" style="max-width:170px">
          <select name="type" style="max-width:130px">${options(Store.DEADLINE_TYPES, 'filing')}</select>
          <button class="btn btn-dark btn-sm">Add</button>
        </form>
        ${items.length ? items.map(d => `
          <div class="task ${d.done ? 'done' : ''}">
            <input type="checkbox" data-toggle="${d.id}" ${d.done ? 'checked' : ''} aria-label="Mark complete">
            ${dateChip(d.date)}
            <div class="t-text"><div>${TYPE_ICON[d.type] || ''} ${esc(d.title)}</div><div class="muted small">${fmtDate(d.date)} · ${d.done ? 'Completed' : relDays(daysUntil(d.date))}</div></div>
            <button class="icon-btn" data-del="${d.id}" aria-label="Delete">🗑</button>
          </div>`).join('') : '<div class="empty">No deadlines yet. Add one above, or paste an order into the Deadline Agent.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
        Store.addItem(c.id, 'deadlines', { title: d.title, date: d.date, type: d.type, done: false }, `Deadline added: ${d.title}`); rerender();
      });
      p.querySelectorAll('[data-toggle]').forEach(cb => cb.addEventListener('change', () => {
        const d = c.deadlines.find(x => x.id === cb.dataset.toggle);
        Store.updateItem(c.id, 'deadlines', d.id, { done: cb.checked }, cb.checked ? `Deadline completed: ${d.title}` : null); rerender();
      }));
      p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, 'deadlines', b.dataset.del); rerender(); }));
    } else if (tab === 'tasks') {
      p.innerHTML = `
        <form class="inline-form" id="addForm"><input name="text" placeholder="Add a task…" required><button class="btn btn-dark btn-sm">Add</button></form>
        ${c.tasks.length ? c.tasks.map(t => `
          <div class="task ${t.done ? 'done' : ''}">
            <input type="checkbox" data-toggle="${t.id}" ${t.done ? 'checked' : ''} aria-label="Mark complete">
            <span class="t-text">${esc(t.text)}</span>
            <button class="icon-btn" data-del="${t.id}" aria-label="Delete">🗑</button>
          </div>`).join('') : '<div class="empty">No tasks yet.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const text = new FormData(e.target).get('text');
        Store.addItem(c.id, 'tasks', { text, done: false }, `Task added: ${text}`); rerender();
      });
      p.querySelectorAll('[data-toggle]').forEach(cb => cb.addEventListener('change', () => {
        const t = c.tasks.find(x => x.id === cb.dataset.toggle);
        Store.updateItem(c.id, 'tasks', t.id, { done: cb.checked }, cb.checked ? `Task completed: ${t.text}` : null); rerender();
      }));
      p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, 'tasks', b.dataset.del); rerender(); }));
    } else if (tab === 'notes') {
      p.innerHTML = `
        <form id="addForm" style="margin-bottom:1rem"><textarea name="text" placeholder="Write a note — call summaries, strategy, research…" required></textarea>
          <div style="text-align:right;margin-top:.5rem"><button class="btn btn-dark btn-sm">Save note</button></div></form>
        ${c.notes.length ? c.notes.map(n => `
          <div class="note"><div class="note-head"><span>${n.source && n.source !== 'manual' ? `<span class="badge badge-gold">🤖 ${esc(n.source)}</span> ` : ''}${fmtWhen(n.createdAt)}</span><button class="icon-btn" data-del="${n.id}" aria-label="Delete">🗑</button></div>
          <div class="note-body">${rich(n.text)}</div></div>`).join('') : '<div class="empty">No notes yet.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); Store.addItem(c.id, 'notes', { text: new FormData(e.target).get('text'), createdAt: new Date().toISOString(), source: 'manual' }, 'Note added'); rerender();
      });
      p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, 'notes', b.dataset.del); rerender(); }));
    } else if (tab === 'documents') {
      p.innerHTML = `
        <div style="display:flex;gap:.6rem;margin-bottom:1rem;flex-wrap:wrap">
          <button class="btn btn-dark btn-sm" id="addDoc">+ Add document text</button>
          <label class="btn btn-ghost btn-sm" style="margin:0;color:var(--ink)">⬆ Upload .txt<input type="file" id="docFile" accept=".txt,.md,text/plain" class="hidden"></label>
        </div>
        ${c.documents.length ? c.documents.map(d => `
          <div class="note"><div class="note-head"><strong style="color:var(--ink);font-size:.92rem">📄 ${esc(d.name)}</strong>
            <span><button class="btn btn-ghost btn-sm" data-review="${d.id}">Review with AI</button> <button class="icon-btn" data-del="${d.id}" aria-label="Delete">🗑</button></span></div>
            <div class="note-body muted">${esc(d.text.length > 320 ? d.text.slice(0, 317) + '…' : d.text)}</div></div>`).join('') : '<div class="empty">No documents yet. Paste the text of a contract, order or letter so agents can analyze it.</div>'}`;
      const addDoc = (name, text) => { Store.addItem(c.id, 'documents', { name, text, createdAt: new Date().toISOString() }, `Document added: ${name}`); rerender(); };
      p.querySelector('#addDoc').addEventListener('click', () => modal('Add document', `
        <div class="field"><label>Document name</label><input name="name" required placeholder="e.g. Scheduling Order.pdf"></div>
        <div class="field"><label>Text</label><textarea name="text" rows="10" required placeholder="Paste the document text here…"></textarea></div>`, {
        saveLabel: 'Add document', onSave: d => addDoc(d.name, d.text)
      }));
      p.querySelector('#docFile').addEventListener('change', e => {
        const f = e.target.files[0]; if (!f) return;
        f.text().then(t => addDoc(f.name, t));
      });
      p.querySelectorAll('[data-review]').forEach(b => b.addEventListener('click', () => {
        const doc = c.documents.find(d => d.id === b.dataset.review);
        ui.agent = 'review'; ui.agentCase = c.id;
        go(`agents/review/${c.id}`);
        setTimeout(() => sendMessage(doc.text, `Review “${doc.name}”`), 50);
      }));
      p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, 'documents', b.dataset.del); rerender(); }));
    } else if (tab === 'time') {
      const total = c.timeEntries.reduce((a, e) => a + e.hours, 0), fee = c.timeEntries.reduce((a, e) => a + e.hours * e.rate, 0);
      p.innerHTML = `
        <form class="inline-form" id="addForm">
          <input name="hours" type="number" step="0.1" min="0.1" placeholder="Hours" required style="max-width:100px">
          <input name="desc" placeholder="Narrative (e.g. Drafted motion to compel)" required>
          <input name="rate" type="number" step="5" min="0" value="${(c.timeEntries[0] && c.timeEntries[0].rate) || 350}" style="max-width:110px" aria-label="Hourly rate">
          <button class="btn btn-dark btn-sm">Log</button>
        </form>
        <p class="muted small"><strong style="color:var(--ink)">${total.toFixed(1)} h</strong> logged · <strong style="color:var(--ink)">${money(fee)}</strong> in fees</p>
        ${c.timeEntries.length ? c.timeEntries.map(e => `
          <div class="task"><span class="badge badge-gold">${e.hours.toFixed(1)} h</span><span class="t-text">${esc(e.desc)}<div class="muted small">${fmtDate(e.date)} · ${money(e.rate)}/h · ${money(e.hours * e.rate)}</div></span>
          <button class="icon-btn" data-del="${e.id}" aria-label="Delete">🗑</button></div>`).join('') : '<div class="empty">No time logged.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
        Store.addItem(c.id, 'timeEntries', { date: Store.iso(new Date()), hours: parseFloat(d.hours), desc: d.desc, rate: parseFloat(d.rate) || 0 }, `Logged ${d.hours} h`); rerender();
      });
      p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, 'timeEntries', b.dataset.del); rerender(); }));
    }
  }

  // ---------- agents ----------
  function renderAgents() {
    pageTitle.textContent = 'AI Agents';
    const a = Agents.get(ui.agent) || Agents.list[0];
    ui.agent = a.id;
    if (ui.agentCase && !Store.getCase(ui.agentCase)) ui.agentCase = '';
    view.innerHTML = `
      <div class="agents-layout">
        <div class="card agent-list">${Agents.list.map(x => `
          <div class="agent-pick ${x.id === a.id ? 'active' : ''}" data-agent="${x.id}">
            <div class="agent-icon" style="background:${x.color}">${x.icon}</div>
            <div><div class="name">${esc(x.name)}</div><div class="desc">${esc(x.desc)}</div></div>
          </div>`).join('')}</div>
        <div class="card chat">
          <div class="chat-head">
            <div class="who"><div class="agent-icon" style="background:${a.color}">${a.icon}</div><div><strong>${esc(a.name)}</strong><div class="muted small">${esc(a.desc)}</div></div></div>
            ${a.noCase ? '<span class="badge badge-gold">Creates new cases</span>' : `<select id="agentCase" aria-label="Case context"><option value="">No case selected (firm-wide)</option>${Store.cases().map(c => `<option value="${c.id}" ${c.id === ui.agentCase ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>`}
          </div>
          <div class="chat-log" id="chatLog"></div>
          <div class="suggestions">${a.suggestions.map(s => `<button data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div>
          <form class="chat-input" id="chatForm">
            <textarea id="chatText" rows="1" placeholder="Message ${esc(a.name)}… (Enter to send, Shift+Enter for new line)"></textarea>
            <button class="btn btn-primary">Send</button>
          </form>
        </div>
      </div>`;
    view.querySelectorAll('[data-agent]').forEach(el => el.addEventListener('click', () => go('agents/' + el.dataset.agent + (ui.agentCase ? '/' + ui.agentCase : ''))));
    const sel = document.getElementById('agentCase');
    if (sel) sel.addEventListener('change', () => { ui.agentCase = sel.value; history.replaceState(null, '', '#/agents/' + a.id + (sel.value ? '/' + sel.value : '')); });
    const text = document.getElementById('chatText');
    view.querySelectorAll('[data-suggest]').forEach(b => b.addEventListener('click', () => {
      const s = b.dataset.suggest;
      if (s.endsWith('…')) { text.focus(); text.placeholder = 'Paste your text here…'; return; }
      sendMessage(s);
    }));
    document.getElementById('chatForm').addEventListener('submit', e => { e.preventDefault(); if (text.value.trim()) { sendMessage(text.value.trim()); text.value = ''; autoSize(); } });
    const autoSize = () => { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 180) + 'px'; };
    text.addEventListener('input', autoSize);
    text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); document.getElementById('chatForm').requestSubmit(); } });
    renderChat();
  }

  function chatFor(id) {
    if (!chats[id]) {
      const a = Agents.get(id);
      chats[id] = [{ role: 'agent', text: `Hi — I'm the **${a.name}**. ${a.desc}${a.noCase ? '' : '\n\nPick a case in the top-right so I can use its facts, deadlines and documents, or ask me something firm-wide.'}`, actions: [] }];
    }
    return chats[id];
  }

  function renderChat(pending) {
    const log = document.getElementById('chatLog'); if (!log) return;
    const a = Agents.get(ui.agent);
    log.innerHTML = chatFor(ui.agent).map((m, i) => m.role === 'user'
      ? `<div class="msg user">${esc(m.display || m.text)}</div>`
      : `<div class="msg agent"><span class="tag">${a.icon} ${esc(a.name.toUpperCase())}</span>${rich(m.text)}${m.actions.length ? `<div class="msg-actions">${m.actions.map((x, j) => `<button class="btn ${x.done ? 'btn-ghost' : 'btn-dark'} btn-sm" data-act="${i}:${j}" ${x.done ? 'disabled' : ''}>${x.done ? '✓ ' + esc(x.doneLabel || 'Done') : esc(x.label)}</button>`).join('')}<button class="btn btn-ghost btn-sm" data-copy="${i}">Copy</button></div>` : ''}</div>`
    ).join('') + (pending ? '<div class="msg agent"><span class="typing"><i></i><i></i><i></i></span></div>' : '');
    log.scrollTop = log.scrollHeight;
    log.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => { const [i, j] = b.dataset.act.split(':').map(Number); doAction(i, j); }));
    log.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
      const m = chatFor(ui.agent)[+b.dataset.copy];
      (navigator.clipboard ? navigator.clipboard.writeText(plain(m.text)) : Promise.reject()).then(() => toast('Copied to clipboard'), () => toast('Copy not available'));
    }));
  }

  let busy = false;
  function sendMessage(text, display) {
    if (busy) return;
    busy = true;
    const agentId = ui.agent, caseId = ui.agentCase;
    const msgs = chatFor(agentId);
    msgs.push({ role: 'user', text, display });
    renderChat(true);
    Agents.run(agentId, text, Agents.get(agentId).noCase ? null : Store.getCase(caseId)).then(res => {
      msgs.push({ role: 'agent', text: res.text, actions: res.actions || [], caseId });
      busy = false;
      if (ui.agent === agentId) renderChat();
    }).catch(err => {
      msgs.push({ role: 'agent', text: 'Sorry — something went wrong: ' + err.message, actions: [] });
      busy = false; renderChat();
    });
  }

  function doAction(i, j) {
    const a = Agents.get(ui.agent);
    const m = chatFor(ui.agent)[i]; const act = m.actions[j];
    const c = Store.getCase(m.caseId);
    if (act.type === 'saveNote' && c) {
      Store.addItem(c.id, 'notes', { text: m.text, createdAt: new Date().toISOString(), source: a.name }, `${a.name} output saved to notes`);
      act.doneLabel = 'Saved to notes'; toast('Saved to ' + c.title);
    } else if (act.type === 'addDeadlines' && c) {
      const n = act.payload.length;
      act.payload.forEach((d, k) => Store.addItem(c.id, 'deadlines', Object.assign({ done: false }, d), k === n - 1 ? `${a.name} added ${n} deadline(s)` : null));
      act.doneLabel = `${act.payload.length} deadline(s) added`; toast('Deadlines added to ' + c.title);
    } else if (act.type === 'logTime' && c) {
      Store.addItem(c.id, 'timeEntries', act.payload, `Logged ${act.payload.hours} h via ${a.name}`);
      act.doneLabel = 'Time logged'; toast('Time entry logged');
    } else if (act.type === 'createCase') {
      const nc = Store.createCase(act.payload);
      act.doneLabel = 'Case created';
      m.actions.push({ label: 'Open new case →', type: 'open', payload: nc.id });
      toast('Case created: ' + nc.title);
    } else if (act.type === 'open') {
      return go('case/' + act.payload);
    } else {
      return toast('Select a case first');
    }
    act.done = true;
    renderChat();
  }

  // ---------- calendar ----------
  function renderCalendar() {
    pageTitle.textContent = 'Calendar';
    if (!ui.calMonth) { const t = today(); ui.calMonth = new Date(t.getFullYear(), t.getMonth(), 1); }
    const m = ui.calMonth;
    const start = new Date(m); start.setDate(1 - m.getDay());
    const events = Store.allDeadlines();
    const byDay = {};
    events.forEach(e => (byDay[e.date] = byDay[e.date] || []).push(e));
    const todayIso = Store.iso(today());
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const key = Store.iso(d);
      const evs = byDay[key] || [];
      cells.push(`<div class="cal-cell ${d.getMonth() !== m.getMonth() ? 'other' : ''} ${key === todayIso ? 'today' : ''}">
        <span class="day-num">${d.getDate()}</span>
        ${evs.map(e => `<button class="cal-ev ${e.type}" data-go="case/${e.caseId}" title="${esc(e.title + ' — ' + e.caseTitle)}" style="${e.done ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(e.title)}</button>`).join('')}
      </div>`);
      if (i >= 34 && d.getMonth() !== m.getMonth() && d.getDay() === 6) break;
    }
    const monthEvents = events.filter(e => { const d = parseDate(e.date); return d.getMonth() === m.getMonth() && d.getFullYear() === m.getFullYear(); });
    view.innerHTML = `
      <div class="cal-head">
        <div style="display:flex;gap:.5rem;align-items:center">
          <button class="btn btn-ghost btn-sm" id="calPrev" aria-label="Previous month">‹</button>
          <button class="btn btn-ghost btn-sm" id="calToday">Today</button>
          <button class="btn btn-ghost btn-sm" id="calNext" aria-label="Next month">›</button>
          <h3 style="margin-left:.6rem">${m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
        </div>
        <div class="small muted hide-sm"><span class="cal-ev hearing" style="display:inline;cursor:default">Hearing</span> <span class="cal-ev filing" style="display:inline;cursor:default">Filing</span> <span class="cal-ev meeting" style="display:inline;cursor:default">Meeting</span> <span class="cal-ev" style="display:inline;cursor:default">Other</span></div>
      </div>
      <div class="card" style="overflow:hidden">
        <div class="cal-grid">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="cal-dow">${d}</div>`).join('')}${cells.join('')}</div>
      </div>
      <p class="muted small" style="margin-top:.8rem">${monthEvents.length} deadline(s) this month across ${new Set(monthEvents.map(e => e.caseId)).size} case(s). Click an event to open its case.</p>`;
    const shift = n => { ui.calMonth = new Date(m.getFullYear(), m.getMonth() + n, 1); renderCalendar(); };
    document.getElementById('calPrev').addEventListener('click', () => shift(-1));
    document.getElementById('calNext').addEventListener('click', () => shift(1));
    document.getElementById('calToday').addEventListener('click', () => { ui.calMonth = null; renderCalendar(); });
  }

  // ---------- global wiring ----------
  document.addEventListener('click', e => {
    const r = e.target.closest('[data-route]');
    if (r) { go(r.dataset.route); return; }
    const g = e.target.closest('[data-go]');
    if (g) go(g.dataset.go);
  });
  document.getElementById('newCaseBtn').addEventListener('click', openNewCase);
  document.getElementById('mobileMenu').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('open'));
  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `truynin-cases-${Store.iso(new Date())}.json`; a.click();
    URL.revokeObjectURL(a.href); toast('Exported cases');
  });
  const importFile = document.getElementById('importFile');
  document.getElementById('importBtn').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', () => {
    const f = importFile.files[0]; if (!f) return;
    f.text().then(t => { Store.importJSON(t); toast('Import complete'); route(); }).catch(err => toast('Import failed: ' + err.message));
    importFile.value = '';
  });
  document.getElementById('resetBtn').addEventListener('click', () => modal('Reset demo data?', '<p>This replaces all cases in this browser with the sample cases.</p>', {
    saveLabel: 'Reset', danger: true, onSave: () => { Store.reset(); Object.keys(chats).forEach(k => delete chats[k]); toast('Demo data reset'); go('dashboard'); route(); }
  }));

  route();
})();
