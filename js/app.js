// Truynin workspace: views, routing, plan limits and AI agents.
(async function () {
  const $ = id => document.getElementById(id);
  const view = $('view'), head = $('pageHead'), modalRoot = $('modalRoot');

  // ---------- helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const plain = s => s.replace(/\*\*(.+?)\*\*/g, '$1');
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const parseDate = s => new Date(s + 'T00:00:00');
  const daysUntil = s => Math.round((parseDate(s) - today()) / 86400000);
  const fmtDate = s => parseDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtShort = s => parseDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const fmtWhen = s => new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const fmtLong = s => new Date(s).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  const relDays = n => n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : n < 0 ? `${-n} days overdue` : `In ${n} days`;
  const money = n => '$' + n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const options = (list, sel) => list.map(v => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(cap(v))}</option>`).join('');
  const priBadge = p => `<span class="badge badge-${p}">${cap(p)}</span>`;
  const statusBadge = s => `<span class="badge">${esc(s)}</span>`;

  function when(date) {
    const n = daysUntil(date);
    return `<div class="when ${n < 0 ? 'overdue' : n <= 3 ? 'soon' : ''}">${fmtShort(date)}<span class="rel">${relDays(n)}</span></div>`;
  }

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  // A dialog. onSave returning false keeps it open.
  function modal(title, body, { onSave, saveLabel = 'Save', danger, sub, cancelLabel = 'Cancel', hideSave } = {}) {
    modalRoot.innerHTML = `
      <div class="overlay">
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
          <form id="modalForm">
            <div class="dialog-head"><h2 id="dlgTitle">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
            <div class="dialog-body">${body}</div>
            <div class="dialog-foot">
              <button type="button" class="btn btn-secondary" data-close>${esc(cancelLabel)}</button>
              ${hideSave ? '' : `<button type="submit" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}">${esc(saveLabel)}</button>`}
            </div>
          </form>
        </div>
      </div>`;
    const close = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    modalRoot.querySelector('.overlay').addEventListener('mousedown', e => { if (e.target.classList.contains('overlay')) close(); });
    const form = $('modalForm');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      if (!onSave) return close();
      const r = await onSave(data, form);
      if (r !== false) close();
    });
    const first = form.querySelector('.dialog-body input, .dialog-body textarea, .dialog-body select') || form.querySelector('[type=submit]');
    if (first) first.focus();
    return { close, form };
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') modalRoot.innerHTML = ''; });

  function setHead(title, { sub = '', actions = '', crumb = '' } = {}) {
    document.title = `${title} · Truynin`;
    head.innerHTML = `<div>${crumb ? `<div class="crumb">${crumb}</div>` : ''}<h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}`;
  }

  // ---------- sign-in & data ----------
  const session = await Auth.requireSession();
  if (!session) return;
  const sb = Auth.client;
  try {
    await Store.init(sb, session.user.id);
  } catch (err) {
    console.error(err);
    $('boot').innerHTML = `<div style="text-align:center"><p>We couldn't load your cases. Check your connection and try again.</p><button class="btn btn-primary" id="retryBoot">Retry</button></div>`;
    $('retryBoot').addEventListener('click', () => location.reload());
    return;
  }
  await Billing.init(sb);
  $('boot').remove();
  $('app').hidden = false;
  $('userEmail').textContent = session.user.email;

  // Save status in the sidebar.
  Store.onStatus(s => {
    const el = $('sync');
    el.className = 'sync' + (s === 'saving' ? ' saving' : s === 'error' || s === 'limit' ? ' error' : '');
    $('syncText').textContent = s === 'saving' ? 'Saving…' : s === 'error' ? 'Not saved, retrying' : s === 'limit' ? `${Store.blockedCount()} case(s) over plan limit` : 'All changes saved';
    renderNotice();
  });

  $('logout').addEventListener('click', async () => {
    await Store.flush();
    await sb.auth.signOut();
    location.replace('login.html?signedout=1');
  });
  $('menu').addEventListener('click', () => {
    const open = $('side').classList.toggle('open');
    $('menu').setAttribute('aria-expanded', String(open));
  });

  // ---------- plan, limits & upgrade prompts ----------
  function renderPlan(ent) {
    const el = $('sidePlan');
    if (!ent) { el.innerHTML = ''; return; }
    const left = Billing.aiLeft();
    el.innerHTML = `
      <div class="pl-name">${esc(ent.plan_name)} plan${ent.on_trial ? ' · trial' : ''}</div>
      <div class="pl-meter" title="AI runs used this month"><span style="width:${Math.min(100, ent.ai_runs_used / Math.max(1, ent.ai_runs_month) * 100)}%"></span></div>
      <div class="pl-sub">${left} of ${ent.ai_runs_month} AI runs left this month</div>
      ${ent.plan !== 'pro' ? '<a class="btn btn-primary btn-sm btn-block" href="#/billing">Upgrade</a>' : ''}`;
  }

  function renderNotice() {
    const ent = Billing.get(), n = $('planNotice');
    let html = '';
    if (Store.status() === 'limit') {
      html = `<strong>${Store.blockedCount()} case(s) weren't saved</strong> because your plan's open-case limit was reached. Close a case or <a href="#/billing">upgrade</a> to save them.`;
    } else if (ent && ent.on_trial) {
      const d = Billing.trialDaysLeft();
      html = `Free trial of the Solo plan: <strong>${d} day${d === 1 ? '' : 's'} left</strong>. <a href="#/billing">Choose a plan</a> to keep full access after ${fmtLong(ent.trial_ends_at)}.`;
    } else if (ent && ent.subscription_status === 'past_due') {
      html = `<strong>Your last payment failed.</strong> <a href="#/billing">Update your card</a> to keep your plan.`;
    } else if (ent && ent.plan === 'free') {
      html = `You're on the Free plan (${ent.max_open_cases} open cases, ${ent.ai_runs_month} AI runs a month). <a href="#/billing">Upgrade</a> for more.`;
    }
    n.hidden = !html;
    n.innerHTML = html;
  }
  Billing.onChange(ent => { renderPlan(ent); renderNotice(); });

  function upgradePrompt(reason) {
    modal('Upgrade to keep going', `<p>${esc(reason)}</p><p class="muted small">Solo is $49/month and Pro is $99/month. You can cancel any time.</p>`, {
      saveLabel: 'See plans', cancelLabel: 'Not now', onSave: () => { go('billing'); }
    });
  }

  function requireOpenSlot() {
    if (Billing.canOpenCase()) return true;
    const ent = Billing.get();
    upgradePrompt(`Your ${ent.plan_name} plan allows ${ent.max_open_cases} open cases, and you have ${ent.max_open_cases}. Close a case or upgrade to add more.`);
    return false;
  }

  // ---------- case form ----------
  function caseForm(c) {
    c = c || {};
    return `<div class="form-grid">
      <div class="field full"><label for="f-title">Case title</label><input id="f-title" name="title" required maxlength="200" value="${esc(c.title)}" placeholder="e.g. Smith v. Acme Corp."></div>
      <div class="field"><label for="f-client">Client</label><input id="f-client" name="client" required maxlength="200" value="${esc(c.client)}"></div>
      <div class="field"><label for="f-num">Case or matter number</label><input id="f-num" name="caseNumber" maxlength="100" value="${esc(c.caseNumber)}"></div>
      <div class="field"><label for="f-area">Practice area</label><select id="f-area" name="area">${options(Store.AREAS, c.area || 'Litigation')}</select></div>
      <div class="field"><label for="f-opp">Opposing party</label><input id="f-opp" name="opposing" maxlength="200" value="${esc(c.opposing)}"></div>
      <div class="field"><label for="f-court">Court or venue</label><input id="f-court" name="court" maxlength="200" value="${esc(c.court)}"></div>
      <div class="field"><label for="f-pri">Priority</label><select id="f-pri" name="priority">${options(Store.PRIORITIES, c.priority || 'medium')}</select></div>
      <div class="field"><label for="f-status">Status</label><select id="f-status" name="status">${options(Store.STATUSES, c.status || 'Intake')}</select></div>
      <div class="field full"><label for="f-desc">Facts</label><textarea id="f-desc" name="description" rows="4" placeholder="Key facts. The AI agents use this as context.">${esc(c.description)}</textarea></div>
    </div>`;
  }

  function openNewCase() {
    if (!requireOpenSlot()) return;
    modal('New case', caseForm(), {
      saveLabel: 'Create case',
      onSave: d => { const c = Store.createCase(d); toast('Case created'); go(`case/${c.id}`); }
    });
  }

  // Status changes that reopen a closed case count against the limit.
  function changeStatus(c, status) {
    if (c.status === 'Closed' && status !== 'Closed' && !requireOpenSlot()) return false;
    Store.updateCase(c.id, { status });
    return true;
  }

  // ---------- routing ----------
  const ui = { casesMode: 'list', q: '', fStatus: '', fArea: '', fPri: '', caseTab: 'deadlines', calMonth: null, agent: 'research', agentCase: '' };
  const chats = {};

  function go(path) { location.hash = '#/' + path; }
  function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    const name = parts[0] || 'dashboard';
    const nav = name === 'case' ? 'cases' : name;
    document.querySelectorAll('[data-nav]').forEach(a => {
      const on = a.dataset.nav === nav;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('side').classList.remove('open');
    window.scrollTo(0, 0);
    if (name === 'cases') return renderCases();
    if (name === 'case') return renderCase(parts[1]);
    if (name === 'agents') { if (parts[1]) ui.agent = parts[1]; if (parts[2]) ui.agentCase = parts[2]; return renderAgents(); }
    if (name === 'calendar') return renderCalendar();
    if (name === 'billing') return renderBilling();
    if (name === 'settings') return renderSettings();
    return renderDashboard();
  }
  window.addEventListener('hashchange', route);

  // ---------- dashboard ----------
  function renderDashboard() {
    const cases = Store.cases();
    setHead('Dashboard', {
      sub: new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
      actions: '<button class="btn btn-secondary" data-go="agents">Ask an agent</button><button class="btn btn-primary" data-new-case>New case</button>'
    });
    if (!cases.length) {
      view.innerHTML = `<div class="panel"><div class="empty">
        <h3>Welcome to Truynin</h3>
        <p>Create your first case, paste client notes into the Intake agent, or load three sample cases to look around.</p>
        <div class="btns"><button class="btn btn-primary" data-new-case>New case</button><button class="btn btn-secondary" data-go="agents/intake">Use the Intake agent</button><button class="btn btn-secondary" id="loadSamples">Load sample cases</button></div>
      </div></div>`;
      $('loadSamples').addEventListener('click', addSamples);
      return;
    }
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
      <div class="metrics">
        <div class="metric"><div class="k">Open cases</div><div class="v">${open.length}</div><div class="s">${highs.length} high priority</div></div>
        <div class="metric"><div class="k">Deadlines this week</div><div class="v">${week.length}</div><div class="s ${overdue.length ? 'warn' : ''}">${overdue.length} overdue</div></div>
        <div class="metric"><div class="k">Open tasks</div><div class="v">${tasks}</div><div class="s">across open matters</div></div>
        <div class="metric"><div class="k">Hours logged</div><div class="v">${hours.toFixed(1)}</div><div class="s">${money(fees)} in fees</div></div>
      </div>
      <div class="grid-2">
        <div class="panel">
          <div class="panel-head"><h2>Upcoming deadlines</h2><a class="btn btn-quiet btn-sm" href="#/calendar">Calendar</a></div>
          <ul class="rows">${upcoming.length ? upcoming.map(d => `
            <li data-go="case/${d.caseId}">${when(d.date)}
              <div class="grow"><div class="t">${esc(d.title)}</div><div class="m">${esc(d.caseTitle)} · ${esc(cap(d.type))}</div></div>
            </li>`).join('') : '<li class="empty">No upcoming deadlines.</li>'}</ul>
        </div>
        <div class="stack">
          <div class="panel">
            <div class="panel-head"><h2>Caseload by stage</h2></div>
            <div class="panel-body bars">${byStatus.map(([s, n]) => `
              <div class="bar-row"><span class="muted">${esc(s)}</span><div class="track"><div class="fill" style="width:${n / max * 100}%"></div></div><b>${n}</b></div>`).join('')}</div>
          </div>
          <div class="panel">
            <div class="panel-head"><h2>High-priority matters</h2><a class="btn btn-quiet btn-sm" href="#/cases">All cases</a></div>
            <ul class="rows">${highs.length ? highs.slice(0, 6).map(caseRow).join('') : '<li class="empty">No high-priority matters.</li>'}</ul>
          </div>
        </div>
      </div>`;
  }

  function caseRow(c) {
    const next = c.deadlines.filter(d => !d.done && daysUntil(d.date) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
    return `<li data-go="case/${c.id}"><div class="grow"><div class="t">${esc(c.title)}</div>
      <div class="m">${esc(c.client)}${next ? ' · Next: ' + esc(next.title) + ', ' + fmtShort(next.date) : ''}</div></div>${statusBadge(c.status)}</li>`;
  }

  function addSamples() {
    const n = Store.addSamples();
    toast(`Added ${n} sample cases`);
    route();
  }

  // ---------- cases ----------
  function filteredCases() {
    const q = ui.q.toLowerCase();
    return Store.cases().filter(c =>
      (!q || [c.title, c.client, c.caseNumber, c.opposing, c.court, c.description].join(' ').toLowerCase().includes(q)) &&
      (!ui.fStatus || c.status === ui.fStatus) && (!ui.fArea || c.area === ui.fArea) && (!ui.fPri || c.priority === ui.fPri));
  }

  function renderCases() {
    const ent = Billing.get();
    const open = Store.cases().filter(c => c.status !== 'Closed').length;
    setHead('Cases', {
      sub: `${Store.cases().length} cases, ${open} open${ent && ent.max_open_cases != null ? ` of ${ent.max_open_cases} on your plan` : ''}.`,
      actions: '<button class="btn btn-primary" data-new-case>New case</button>'
    });
    view.innerHTML = `
      <div class="toolbar">
        <input type="search" id="caseSearch" placeholder="Search cases, clients, numbers" aria-label="Search cases" value="${esc(ui.q)}">
        <select id="fStatus" aria-label="Status"><option value="">All statuses</option>${Store.STATUSES.map(s => `<option ${s === ui.fStatus ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select id="fArea" aria-label="Practice area"><option value="">All practice areas</option>${Store.AREAS.map(s => `<option ${s === ui.fArea ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select id="fPri" aria-label="Priority"><option value="">Any priority</option>${options(Store.PRIORITIES, ui.fPri)}</select>
        <div class="segmented" role="group" aria-label="View"><button data-mode="list" aria-pressed="${ui.casesMode === 'list'}">List</button><button data-mode="board" aria-pressed="${ui.casesMode === 'board'}">Board</button></div>
      </div>
      <div id="casesBody"></div>`;
    const bind = (id, key) => $(id).addEventListener('input', e => { ui[key] = e.target.value; renderCasesBody(); });
    bind('caseSearch', 'q'); bind('fStatus', 'fStatus'); bind('fArea', 'fArea'); bind('fPri', 'fPri');
    view.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { ui.casesMode = b.dataset.mode; renderCases(); }));
    renderCasesBody();
  }

  function renderCasesBody() {
    const body = $('casesBody');
    const list = filteredCases();
    if (ui.casesMode === 'board') {
      body.innerHTML = `<div class="board">${Store.STATUSES.map(s => {
        const items = list.filter(c => c.status === s);
        return `<div class="column" data-status="${esc(s)}"><h3><span>${esc(s)}</span><span>${items.length}</span></h3>
          ${items.map(c => `<div class="card" draggable="true" data-id="${c.id}" tabindex="0">
            <div class="t">${esc(c.title)}</div><div class="m">${esc(c.client)}</div>
            <div class="foot">${priBadge(c.priority)}<span class="badge">${c.tasks.filter(t => !t.done).length} open tasks</span></div>
          </div>`).join('')}</div>`;
      }).join('')}</div>
      <p class="muted small" style="margin-top:10px">Drag a card to another column to change its stage.</p>`;
      body.querySelectorAll('.card').forEach(card => {
        card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', card.dataset.id); card.classList.add('dragging'); });
        card.addEventListener('dragend', () => card.classList.remove('dragging'));
        card.addEventListener('click', () => go('case/' + card.dataset.id));
        card.addEventListener('keydown', e => { if (e.key === 'Enter') go('case/' + card.dataset.id); });
      });
      body.querySelectorAll('.column').forEach(col => {
        col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
        col.addEventListener('dragleave', () => col.classList.remove('over'));
        col.addEventListener('drop', e => {
          e.preventDefault(); col.classList.remove('over');
          const c = Store.getCase(e.dataTransfer.getData('text/plain'));
          if (c && c.status !== col.dataset.status && changeStatus(c, col.dataset.status)) { toast(`Moved to ${col.dataset.status}`); renderCasesBody(); }
        });
      });
      return;
    }
    if (!Store.cases().length) {
      body.innerHTML = `<div class="panel"><div class="empty"><h3>No cases yet</h3><p>Create a case, or load the sample cases to explore.</p><div class="btns"><button class="btn btn-primary" data-new-case>New case</button><button class="btn btn-secondary" id="loadSamples">Load sample cases</button></div></div></div>`;
      $('loadSamples').addEventListener('click', addSamples);
      return;
    }
    body.innerHTML = `<div class="panel table-wrap">${list.length ? `<table class="data">
      <thead><tr><th>Case</th><th>Client</th><th>Practice area</th><th>Status</th><th>Priority</th><th>Next deadline</th></tr></thead>
      <tbody>${list.map(c => {
        const next = c.deadlines.filter(d => !d.done).sort((a, b) => a.date.localeCompare(b.date))[0];
        return `<tr data-go="case/${c.id}" tabindex="0">
          <td><div class="cell-title">${esc(c.title)}</div><div class="cell-sub">${esc(c.caseNumber || 'No case number')}</div></td>
          <td>${esc(c.client)}</td><td>${esc(c.area)}</td><td>${statusBadge(c.status)}</td><td>${priBadge(c.priority)}</td>
          <td>${next ? `${fmtDate(next.date)}<div class="cell-sub">${esc(next.title)}</div>` : '<span class="muted">None</span>'}</td>
        </tr>`;
      }).join('')}</tbody></table>` : '<div class="empty">No cases match these filters.</div>'}</div>`;
  }

  // ---------- case detail ----------
  function renderCase(id) {
    const c = Store.getCase(id);
    if (!c) {
      setHead('Case not found', { crumb: '<a href="#/cases">Cases</a>' });
      view.innerHTML = '<div class="panel"><div class="empty">This case doesn\'t exist or was deleted. <a href="#/cases">Back to cases</a></div></div>';
      return;
    }
    setHead(c.title, {
      crumb: '<a href="#/cases">Cases</a>',
      sub: `${esc(c.client)} · ${esc(c.area)}${c.caseNumber ? ' · ' + esc(c.caseNumber) : ''}`,
      actions: `<select id="statusSel" aria-label="Status" style="width:auto">${options(Store.STATUSES, c.status)}</select>
        <button class="btn btn-secondary" id="editCase">Edit</button><button class="btn btn-danger" id="delCase">Delete</button>`
    });
    const tabs = [['deadlines', 'Deadlines', c.deadlines.filter(d => !d.done).length], ['tasks', 'Tasks', c.tasks.filter(t => !t.done).length], ['notes', 'Notes', c.notes.length], ['documents', 'Documents', c.documents.length], ['time', 'Time', c.timeEntries.length]];
    view.innerHTML = `
      <div class="grid-2">
        <div class="panel">
          <div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button role="tab" data-tab="${k}" aria-selected="${ui.caseTab === k}">${l}<span class="count">${n}</span></button>`).join('')}</div>
          <div class="tab-body" id="tabPanel" role="tabpanel"></div>
        </div>
        <div class="stack">
          <div class="panel"><div class="panel-head"><h2>Overview</h2>${priBadge(c.priority)}</div>
            <div class="panel-body">
              <dl class="facts-dl">
                <dt>Client</dt><dd>${esc(c.client)}</dd>
                <dt>Opposing party</dt><dd>${esc(c.opposing) || '<span class="muted">None</span>'}</dd>
                <dt>Court</dt><dd>${esc(c.court) || '<span class="muted">None</span>'}</dd>
                <dt>Opened</dt><dd>${fmtWhen(c.createdAt)}</dd>
              </dl>
              <p class="description">${esc(c.description) || '<span class="muted">No facts recorded yet. Edit the case to add them; the agents use them as context.</span>'}</p>
            </div>
          </div>
          <div class="panel"><div class="panel-head"><h2>Ask an agent about this case</h2></div>
            <ul class="rows">${Agents.list.filter(a => !a.noCase).map(a => `
              <li data-go="agents/${a.id}/${c.id}"><div class="grow"><div class="t">${esc(a.name)}</div><div class="m">${esc(a.desc)}</div></div></li>`).join('')}</ul>
          </div>
          <div class="panel"><div class="panel-head"><h2>Activity</h2></div>
            <div class="panel-body"><ul class="timeline">${c.activity.slice(0, 12).map(a => `<li>${esc(a.text)}<div class="at">${fmtWhen(a.at)}</div></li>`).join('')}</ul></div>
          </div>
        </div>
      </div>`;

    $('statusSel').addEventListener('change', e => {
      if (changeStatus(c, e.target.value)) toast('Status updated');
      renderCase(c.id);
    });
    $('editCase').addEventListener('click', () => modal('Edit case', caseForm(c), {
      onSave: d => {
        if (c.status === 'Closed' && d.status !== 'Closed' && !Billing.canOpenCase()) { modalRoot.innerHTML = ''; requireOpenSlot(); return; }
        Store.updateCase(c.id, d); toast('Case updated'); renderCase(c.id);
      }
    }));
    $('delCase').addEventListener('click', () => modal('Delete this case?', `<p>This permanently deletes <strong>${esc(c.title)}</strong> with its deadlines, tasks, notes, documents and time entries.</p>`, {
      saveLabel: 'Delete case', danger: true, onSave: () => { Store.deleteCase(c.id); toast('Case deleted'); go('cases'); }
    }));
    view.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { ui.caseTab = b.dataset.tab; renderCase(c.id); }));
    renderTab(c);
  }

  function renderTab(c) {
    const p = $('tabPanel');
    const rerender = () => renderCase(c.id);
    const del = (list) => p.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { Store.removeItem(c.id, list, b.dataset.del); rerender(); }));
    const delBtn = id => `<button class="btn btn-quiet btn-sm" data-del="${id}" aria-label="Delete">Delete</button>`;
    const tab = ui.caseTab;

    if (tab === 'deadlines') {
      const items = c.deadlines.slice().sort((a, b) => a.date.localeCompare(b.date));
      p.innerHTML = `
        <form class="inline-form" id="addForm">
          <input name="title" placeholder="Deadline, e.g. Reply brief due" aria-label="Deadline" required maxlength="300">
          <input name="date" type="date" aria-label="Date" required value="${Store.inDays(7)}" style="max-width:170px">
          <select name="type" aria-label="Type" style="max-width:130px">${options(Store.DEADLINE_TYPES, 'filing')}</select>
          <button class="btn btn-primary">Add</button>
        </form>
        ${items.length ? items.map(d => `
          <div class="item ${d.done ? 'done' : ''}">
            <input type="checkbox" data-toggle="${d.id}" ${d.done ? 'checked' : ''} aria-label="Mark ${esc(d.title)} complete">
            ${when(d.date)}
            <div class="body"><div class="t">${esc(d.title)}</div><div class="m"><span class="type type-${d.type}"><span class="dot"></span>${cap(d.type)}</span> · ${fmtDate(d.date)}${d.done ? ' · Completed' : ''}</div></div>
            ${delBtn(d.id)}
          </div>`).join('') : '<div class="empty">No deadlines yet. Add one above, or paste a court order into the Deadline agent.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
        Store.addItem(c.id, 'deadlines', { title: d.title, date: d.date, type: d.type, done: false }, `Deadline added: ${d.title}`); rerender();
      });
      p.querySelectorAll('[data-toggle]').forEach(cb => cb.addEventListener('change', () => {
        const d = c.deadlines.find(x => x.id === cb.dataset.toggle);
        Store.updateItem(c.id, 'deadlines', d.id, { done: cb.checked }, cb.checked ? `Deadline completed: ${d.title}` : null); rerender();
      }));
      del('deadlines');
    } else if (tab === 'tasks') {
      p.innerHTML = `
        <form class="inline-form" id="addForm"><input name="text" placeholder="Add a task" aria-label="Task" required maxlength="500"><button class="btn btn-primary">Add</button></form>
        ${c.tasks.length ? c.tasks.map(t => `
          <div class="item ${t.done ? 'done' : ''}">
            <input type="checkbox" data-toggle="${t.id}" ${t.done ? 'checked' : ''} aria-label="Mark complete">
            <div class="body"><div class="t">${esc(t.text)}</div></div>${delBtn(t.id)}
          </div>`).join('') : '<div class="empty">No tasks yet.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const text = new FormData(e.target).get('text');
        Store.addItem(c.id, 'tasks', { text, done: false }, `Task added: ${text}`); rerender();
      });
      p.querySelectorAll('[data-toggle]').forEach(cb => cb.addEventListener('change', () => {
        const t = c.tasks.find(x => x.id === cb.dataset.toggle);
        Store.updateItem(c.id, 'tasks', t.id, { done: cb.checked }, cb.checked ? `Task completed: ${t.text}` : null); rerender();
      }));
      del('tasks');
    } else if (tab === 'notes') {
      p.innerHTML = `
        <form id="addForm" style="margin-bottom:16px"><textarea name="text" aria-label="Note" placeholder="Call summaries, strategy, research…" required></textarea>
          <div style="text-align:right;margin-top:8px"><button class="btn btn-primary">Save note</button></div></form>
        ${c.notes.length ? c.notes.map(n => `
          <div class="note"><div class="note-meta"><span>${n.source && n.source !== 'manual' ? `<span class="badge badge-accent">${esc(n.source)}</span> ` : ''}${fmtWhen(n.createdAt)}</span>${delBtn(n.id)}</div>
          <div class="note-text">${rich(n.text)}</div></div>`).join('') : '<div class="empty">No notes yet.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); Store.addItem(c.id, 'notes', { text: new FormData(e.target).get('text'), createdAt: new Date().toISOString(), source: 'manual' }, 'Note added'); rerender();
      });
      del('notes');
    } else if (tab === 'documents') {
      p.innerHTML = `
        <div class="inline-form">
          <button class="btn btn-primary" id="addDoc">Paste document text</button>
          <label class="btn btn-secondary" style="margin:0">Upload a .txt file<input type="file" id="docFile" accept=".txt,.md,text/plain" class="hidden"></label>
        </div>
        ${c.documents.length ? c.documents.map(d => `
          <div class="note"><div class="note-meta"><strong style="color:var(--ink)">${esc(d.name)}</strong>
            <span><button class="btn btn-secondary btn-sm" data-review="${d.id}">Review with AI</button> ${delBtn(d.id)}</span></div>
            <div class="note-text muted">${esc(d.text.length > 320 ? d.text.slice(0, 317) + '…' : d.text)}</div></div>`).join('') : '<div class="empty">No documents yet. Paste the text of a contract, order or letter so the agents can analyze it.</div>'}`;
      const addDoc = (name, text) => { Store.addItem(c.id, 'documents', { name, text, createdAt: new Date().toISOString() }, `Document added: ${name}`); rerender(); };
      p.querySelector('#addDoc').addEventListener('click', () => modal('Add document', `
        <div class="field"><label for="d-name">Document name</label><input id="d-name" name="name" required maxlength="200" placeholder="e.g. Scheduling order"></div>
        <div class="field"><label for="d-text">Text</label><textarea id="d-text" name="text" rows="10" required placeholder="Paste the document text here"></textarea></div>`, {
        saveLabel: 'Add document', onSave: d => addDoc(d.name, d.text)
      }));
      p.querySelector('#docFile').addEventListener('change', e => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 500000) { toast('That file is over 500 KB. Paste the relevant part instead.'); return; }
        f.text().then(t => addDoc(f.name, t));
      });
      p.querySelectorAll('[data-review]').forEach(b => b.addEventListener('click', () => {
        const doc = c.documents.find(d => d.id === b.dataset.review);
        ui.agent = 'review'; ui.agentCase = c.id;
        go(`agents/review/${c.id}`);
        setTimeout(() => sendMessage(`Review the document “${doc.name}” from the case file.`, `Review “${doc.name}”`), 50);
      }));
      del('documents');
    } else if (tab === 'time') {
      const total = c.timeEntries.reduce((a, e) => a + e.hours, 0), fee = c.timeEntries.reduce((a, e) => a + e.hours * e.rate, 0);
      p.innerHTML = `
        <form class="inline-form" id="addForm">
          <input name="hours" type="number" step="0.1" min="0.1" max="24" placeholder="Hours" aria-label="Hours" required style="max-width:100px">
          <input name="desc" placeholder="Narrative, e.g. Drafted motion to compel" aria-label="Narrative" required maxlength="1000">
          <input name="rate" type="number" step="5" min="0" value="${(c.timeEntries[0] && c.timeEntries[0].rate) || 350}" style="max-width:110px" aria-label="Hourly rate">
          <button class="btn btn-primary">Log time</button>
        </form>
        <p class="small muted"><strong style="color:var(--ink)">${total.toFixed(1)} h</strong> logged · <strong style="color:var(--ink)">${money(fee)}</strong> in fees</p>
        ${c.timeEntries.length ? c.timeEntries.map(e => `
          <div class="item"><span class="badge">${e.hours.toFixed(1)} h</span><div class="body"><div class="t">${esc(e.desc)}</div><div class="m">${fmtDate(e.date)} · ${money(e.rate)}/h · ${money(e.hours * e.rate)}</div></div>
          ${delBtn(e.id)}</div>`).join('') : '<div class="empty">No time logged yet.</div>'}`;
      p.querySelector('#addForm').addEventListener('submit', e => {
        e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
        Store.addItem(c.id, 'timeEntries', { date: Store.iso(new Date()), hours: parseFloat(d.hours), desc: d.desc, rate: parseFloat(d.rate) || 0 }, `Logged ${d.hours} h`); rerender();
      });
      del('timeEntries');
    }
  }

  // ---------- agents ----------
  // 'cloud' = Claude through the `agent` edge function. Falls back to the
  // built-in rule-based agents when AI isn't configured on the server.
  let engine = 'cloud';

  function engineLabel() {
    const left = Billing.aiLeft();
    if (engine === 'local') return 'Built-in assistant (AI not connected)';
    return left === 0 ? 'No AI runs left this month' : `Claude AI · ${left} run${left === 1 ? '' : 's'} left this month`;
  }

  function renderAgents() {
    const a = Agents.get(ui.agent) || Agents.list[0];
    ui.agent = a.id;
    if (ui.agentCase && !Store.getCase(ui.agentCase)) ui.agentCase = '';
    setHead('AI agents', { sub: 'Six specialists that work from your case file. Every answer is a draft for you to review, not legal advice.' });
    view.innerHTML = `
      <div class="agents">
        <div class="panel agent-menu">${Agents.list.map(x => `
          <button class="agent-opt" data-agent="${x.id}" aria-pressed="${x.id === a.id}"><div class="n">${esc(x.name)}</div><div class="d">${esc(x.desc)}</div></button>`).join('')}</div>
        <div class="panel chat">
          <div class="chat-head">
            <div><h2>${esc(a.name)}</h2><p id="engineLabel">${esc(engineLabel())}</p></div>
            ${a.noCase ? '<span class="badge badge-accent">Creates new cases</span>' : `<div class="ctx"><label for="agentCase">Case</label><select id="agentCase"><option value="">None (firm-wide)</option>${Store.cases().map(c => `<option value="${c.id}" ${c.id === ui.agentCase ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></div>`}
          </div>
          <div class="chat-log" id="chatLog" aria-live="polite"></div>
          <div class="prompts">${a.suggestions.map(s => `<button type="button" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div>
          <form class="composer" id="chatForm">
            <textarea id="chatText" rows="1" aria-label="Message" placeholder="Message the ${esc(a.name)} (Enter to send, Shift+Enter for a new line)"></textarea>
            <button class="btn btn-primary">Send</button>
          </form>
        </div>
      </div>`;
    view.querySelectorAll('[data-agent]').forEach(el => el.addEventListener('click', () => go('agents/' + el.dataset.agent + (ui.agentCase ? '/' + ui.agentCase : ''))));
    const sel = $('agentCase');
    if (sel) sel.addEventListener('change', () => { ui.agentCase = sel.value; history.replaceState(null, '', '#/agents/' + a.id + (sel.value ? '/' + sel.value : '')); });
    const text = $('chatText');
    const autoSize = () => { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 200) + 'px'; };
    view.querySelectorAll('[data-suggest]').forEach(b => b.addEventListener('click', () => {
      const s = b.dataset.suggest;
      if (s.endsWith('…')) { text.focus(); text.placeholder = 'Paste your text here'; return; }
      sendMessage(s);
    }));
    $('chatForm').addEventListener('submit', e => { e.preventDefault(); if (text.value.trim()) { sendMessage(text.value.trim()); text.value = ''; autoSize(); } });
    text.addEventListener('input', autoSize);
    text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chatForm').requestSubmit(); } });
    renderChat();
  }

  function chatFor(id) {
    if (!chats[id]) {
      const a = Agents.get(id);
      chats[id] = [{ role: 'agent', text: `I'm the **${a.name}**. ${a.desc}${a.noCase ? '' : '\n\nChoose a case at the top right so I can use its facts, deadlines and documents, or ask something firm-wide.'}`, actions: [], intro: true }];
    }
    return chats[id];
  }

  function renderChat(pending) {
    const log = $('chatLog'); if (!log) return;
    const a = Agents.get(ui.agent);
    log.innerHTML = chatFor(ui.agent).map((m, i) => m.role === 'user'
      ? `<div class="msg user">${esc(m.display || m.text)}</div>`
      : `<div class="msg agent"><span class="from">${esc(a.name)}${m.engine === 'local' ? ' · built-in' : ''}</span>${rich(m.text)}${m.actions.length || !m.intro ? `<div class="acts">${m.actions.map((x, j) => `<button class="btn ${x.done ? 'btn-quiet' : 'btn-secondary'} btn-sm" data-act="${i}:${j}" ${x.done ? 'disabled' : ''}>${x.done ? esc(x.doneLabel || 'Done') : esc(x.label)}</button>`).join('')}${m.intro ? '' : `<button class="btn btn-quiet btn-sm" data-copy="${i}">Copy</button>`}</div>` : ''}</div>`
    ).join('') + (pending ? '<div class="msg agent"><span class="typing" aria-label="Working"><i></i><i></i><i></i></span></div>' : '');
    log.scrollTop = log.scrollHeight;
    log.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => { const [i, j] = b.dataset.act.split(':').map(Number); doAction(i, j); }));
    log.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
      const m = chatFor(ui.agent)[+b.dataset.copy];
      (navigator.clipboard ? navigator.clipboard.writeText(plain(m.text)) : Promise.reject()).then(() => toast('Copied'), () => toast('Copy isn\'t available in this browser'));
    }));
    const lbl = $('engineLabel'); if (lbl) lbl.textContent = engineLabel();
  }

  let busy = false;
  async function sendMessage(text, display) {
    if (busy) return;
    busy = true;
    const agentId = ui.agent, caseId = ui.agentCase;
    const a = Agents.get(agentId);
    const caseObj = a.noCase ? null : Store.getCase(caseId) || null;
    const msgs = chatFor(agentId);
    const history = msgs.filter(m => !m.intro).map(m => ({ role: m.role, text: m.text }));
    msgs.push({ role: 'user', text, display });
    renderChat(true);
    let res, used = engine;
    try {
      if (engine === 'cloud') {
        try {
          res = await Billing.runAgent(agentId, text, caseObj, history);
        } catch (err) {
          if (err.code === 'not_configured') { engine = used = 'local'; }
          else if (err.code === 'quota_exceeded') {
            used = 'local';
            res = await Agents.run(agentId, text, caseObj);
            res.text = `**You've used all ${Billing.get() ? Billing.get().ai_runs_month : ''} AI runs in your plan this month.** Here's an answer from the basic built-in assistant instead. Upgrade for more AI runs.\n\n` + res.text;
            res.actions = [{ label: 'See plans', type: 'billing' }].concat(res.actions || []);
          } else throw err;
        }
      }
      if (!res) res = await Agents.run(agentId, text, caseObj);
      if (res.omitted_documents && res.omitted_documents.length) {
        res.text += `\n\nNote: ${res.omitted_documents.length} large document(s) were too big to include in this request: ${res.omitted_documents.join(', ')}.`;
      }
      msgs.push({ role: 'agent', text: res.text, actions: res.actions || [], caseId, engine: used });
    } catch (err) {
      msgs.push({ role: 'agent', text: 'Sorry, that didn\'t work: ' + err.message, actions: [], caseId });
    }
    busy = false;
    if (ui.agent === agentId) renderChat();
  }

  function doAction(i, j) {
    const a = Agents.get(ui.agent);
    const m = chatFor(ui.agent)[i]; const act = m.actions[j];
    const c = Store.getCase(m.caseId);
    if (act.type === 'billing') return go('billing');
    if (act.type === 'open') return go('case/' + act.payload);
    if (act.type === 'saveNote' && c) {
      Store.addItem(c.id, 'notes', { text: m.text, createdAt: new Date().toISOString(), source: a.name }, `${a.name} output saved to notes`);
      act.doneLabel = 'Saved to notes'; toast('Saved to ' + c.title);
    } else if (act.type === 'addDeadlines' && c) {
      const n = act.payload.length;
      act.payload.forEach((d, k) => Store.addItem(c.id, 'deadlines', Object.assign({ done: false }, d), k === n - 1 ? `${a.name} added ${n} deadline(s)` : null));
      act.doneLabel = `${n} deadline(s) added`; toast('Deadlines added to ' + c.title);
    } else if (act.type === 'logTime' && c) {
      const entry = Object.assign({}, act.payload, { rate: act.payload.rate || (c.timeEntries[0] && c.timeEntries[0].rate) || 350 });
      Store.addItem(c.id, 'timeEntries', entry, `Logged ${entry.hours} h via ${a.name}`);
      act.doneLabel = 'Time logged'; toast('Time entry logged');
    } else if (act.type === 'createCase') {
      if (!requireOpenSlot()) return;
      const nc = Store.createCase(act.payload);
      act.doneLabel = 'Case created';
      m.actions.push({ label: 'Open the new case', type: 'open', payload: nc.id });
      toast('Case created: ' + nc.title);
    } else {
      return toast('Choose a case first');
    }
    act.done = true;
    renderChat();
  }

  // ---------- calendar ----------
  function renderCalendar() {
    if (!ui.calMonth) { const t = today(); ui.calMonth = new Date(t.getFullYear(), t.getMonth(), 1); }
    const m = ui.calMonth;
    setHead('Calendar', { sub: 'Every deadline across your cases.' });
    const start = new Date(m); start.setDate(1 - m.getDay());
    const events = Store.allDeadlines();
    const todayIso = Store.iso(today());
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const key = Store.iso(d);
      const evs = events.filter(e => e.date === key);
      cells.push(`<div class="day ${d.getMonth() !== m.getMonth() ? 'out' : ''} ${key === todayIso ? 'today' : ''}">
        <span class="num">${d.getDate()}</span>
        ${evs.map(e => `<button class="ev type-${e.type} ${e.done ? 'done' : ''}" data-go="case/${e.caseId}" title="${esc(e.title)} · ${esc(e.caseTitle)}"><span>${esc(e.title)}</span></button>`).join('')}
      </div>`);
    }
    const monthEvents = events.filter(e => { const d = parseDate(e.date); return d.getMonth() === m.getMonth() && d.getFullYear() === m.getFullYear(); });
    view.innerHTML = `
      <div class="cal-bar">
        <button class="btn btn-secondary btn-sm" id="calPrev" aria-label="Previous month">‹</button>
        <button class="btn btn-secondary btn-sm" id="calToday">Today</button>
        <button class="btn btn-secondary btn-sm" id="calNext" aria-label="Next month">›</button>
        <h2>${m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <div class="legend">${Store.DEADLINE_TYPES.map(t => `<span class="type type-${t}"><span class="dot"></span>${cap(t)}</span>`).join('')}</div>
      </div>
      <div class="cal">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="dow">${d}</div>`).join('')}${cells.join('')}</div>
      <p class="muted small" style="margin-top:10px">${monthEvents.length} deadline(s) this month across ${new Set(monthEvents.map(e => e.caseId)).size} case(s). Select one to open its case.</p>`;
    const shift = n => { ui.calMonth = new Date(m.getFullYear(), m.getMonth() + n, 1); renderCalendar(); };
    $('calPrev').addEventListener('click', () => shift(-1));
    $('calNext').addEventListener('click', () => shift(1));
    $('calToday').addEventListener('click', () => { ui.calMonth = null; renderCalendar(); });
  }

  // ---------- billing ----------
  let interval = 'month';
  async function renderBilling() {
    setHead('Plan & billing', { sub: 'Pick the plan that fits your practice. Change or cancel any time.' });
    const params = new URLSearchParams(location.search);
    const checkout = params.get('checkout');
    if (checkout) history.replaceState(null, '', location.pathname + location.hash);
    view.innerHTML = '<div class="empty">Loading your plan…</div>';
    let ent;
    try { ent = await Billing.refresh(); } catch (e) { ent = Billing.get(); }
    if (!ent) { view.innerHTML = '<div class="panel"><div class="empty">We couldn\'t load your plan. Please refresh the page.</div></div>'; return; }
    if (checkout === 'success' && ent.subscription_status === 'none') {
      // Stripe's webhook can take a few seconds to arrive.
      setTimeout(() => { if (location.hash === '#/billing') renderBilling(); }, 3000);
    }

    const paid = ['active', 'trialing', 'past_due'].includes(ent.subscription_status);
    const pct = (a, b) => Math.min(100, (a / Math.max(1, b)) * 100);
    const plans = ['free', 'solo', 'pro'];
    const P = Billing.PLANS;

    view.innerHTML = `
      ${checkout === 'success' ? `<div class="alert alert-success">Thank you! ${paid ? `You're now on the ${esc(ent.plan_name)} plan.` : 'Your payment went through. Your plan will update in a few seconds.'}</div>` : ''}
      ${checkout === 'cancelled' ? '<div class="alert alert-info">Checkout was cancelled. You haven\'t been charged.</div>' : ''}
      <div class="grid-2" style="margin-bottom:24px">
        <div class="panel">
          <div class="panel-head"><div><h2>Current plan: ${esc(ent.plan_name)}${ent.on_trial ? ' (free trial)' : ''}</h2>
            <p>${ent.on_trial ? `Trial ends ${fmtLong(ent.trial_ends_at)}. After that you move to the Free plan unless you subscribe.`
              : paid ? (ent.cancel_at_period_end ? `Cancels on ${fmtLong(ent.current_period_end)}.` : ent.current_period_end ? `Renews ${fmtLong(ent.current_period_end)}.` : '')
              + (ent.subscription_status === 'past_due' ? ' <strong style="color:var(--red)">Payment failed: update your card.</strong>' : '')
              : 'Upgrade any time. Your cases stay exactly as they are.'}</p></div>
            ${ent.has_customer ? '<button class="btn btn-secondary btn-sm" id="portalBtn">Manage billing</button>' : ''}
          </div>
          <div class="panel-body usage">
            <div class="u-row"><div class="u-label"><span>AI agent runs this month</span><b>${ent.ai_runs_used} / ${ent.ai_runs_month}</b></div><div class="pl-meter"><span style="width:${pct(ent.ai_runs_used, ent.ai_runs_month)}%"></span></div></div>
            <div class="u-row"><div class="u-label"><span>Open cases</span><b>${ent.open_cases}${ent.max_open_cases != null ? ' / ' + ent.max_open_cases : ' (unlimited)'}</b></div>${ent.max_open_cases != null ? `<div class="pl-meter"><span style="width:${pct(ent.open_cases, ent.max_open_cases)}%"></span></div>` : ''}</div>
          </div>
        </div>
        <div class="panel"><div class="panel-head"><h2>What you get on every plan</h2></div>
          <div class="panel-body small"><p>Unlimited deadlines, tasks, notes, documents and time entries. Board, calendar and JSON export. Six AI agents that draft, review, docket deadlines, open new matters and log time.</p>
          <p class="muted" style="margin:0">Downgrading never deletes data: you keep every case, and only adding new open cases is limited.</p></div>
        </div>
      </div>
      <div class="toolbar"><h2 style="font:600 20px var(--serif);margin:0">Plans</h2>
        <div class="segmented" role="group" aria-label="Billing period"><button data-interval="month" aria-pressed="${interval === 'month'}">Monthly</button><button data-interval="year" aria-pressed="${interval === 'year'}">Yearly (2 months free)</button></div>
      </div>
      <div class="plan-grid">${plans.map(id => {
        const p = P[id], current = ent.plan === id && (id === 'free' ? !paid && !ent.on_trial : paid);
        const price = interval === 'year' ? p.year : p.month;
        let btn;
        if (current) btn = '<button class="btn btn-secondary btn-block" disabled>Your current plan</button>';
        else if (id === 'free') btn = paid ? '<button class="btn btn-secondary btn-block" data-portal>Downgrade in billing</button>' : '<button class="btn btn-secondary btn-block" disabled>Included</button>';
        else if (paid) btn = `<button class="btn btn-primary btn-block" data-portal>Switch to ${p.name}</button>`;
        else btn = `<button class="btn btn-primary btn-block" data-checkout="${id}">${ent.on_trial && id === 'solo' ? 'Keep Solo after trial' : 'Upgrade to ' + p.name}</button>`;
        return `<div class="plan-card ${id === 'solo' ? 'featured' : ''}">
          ${id === 'solo' ? '<div class="pc-tag">Most popular</div>' : ''}
          <h3>${p.name}</h3>
          <div class="pc-price">${price ? '$' + price : '$0'}<span>${price ? (interval === 'year' ? ' / year' : ' / month') : ''}</span></div>
          <ul><li>${p.cases}</li><li>${p.ai}</li><li>All six AI agents</li>${id !== 'free' ? '<li>Email support</li>' : ''}${id === 'pro' ? '<li>Priority support</li>' : ''}</ul>
          ${btn}
        </div>`;
      }).join('')}</div>
      <p class="muted small" style="margin-top:16px">Payments are processed securely by Stripe. Truynin never sees your card number. Prices in USD; tax may apply. Need several seats or an annual invoice? Email us and we'll set up a firm account.</p>`;

    view.querySelectorAll('[data-interval]').forEach(b => b.addEventListener('click', () => { interval = b.dataset.interval; renderBilling(); }));
    const busyBtn = async (btn, fn) => {
      btn.disabled = true; const label = btn.textContent; btn.textContent = 'Opening Stripe…';
      try { await fn(); } catch (err) { btn.disabled = false; btn.textContent = label; toast(err.message || 'Something went wrong'); }
    };
    view.querySelectorAll('[data-checkout]').forEach(b => b.addEventListener('click', () => busyBtn(b, () => Billing.checkout(b.dataset.checkout, interval))));
    view.querySelectorAll('[data-portal], #portalBtn').forEach(b => b.addEventListener('click', () => busyBtn(b, () => Billing.portal())));
    if (Store.blockedCount()) Store.retryBlocked();
  }

  // ---------- settings & data ----------
  function renderSettings() {
    setHead('Settings & data', { sub: 'Your account and your firm\'s data.' });
    view.innerHTML = `
      <div class="settings">
        <div class="panel"><div class="panel-head"><h2>Account</h2></div>
          <div class="panel-body"><p>Signed in as <strong>${esc(session.user.email)}</strong>.</p>
            <a class="btn btn-secondary" href="forgot-password.html">Change password</a></div></div>
        <div class="panel"><div class="panel-head"><h2>Your data</h2></div>
          <div class="panel-body"><p>Download every case, deadline, task, note, document and time entry as one JSON file, or import a file you exported before.</p>
            <div class="inline-form" style="margin:0">
              <button class="btn btn-secondary" id="exportBtn">Export JSON</button>
              <button class="btn btn-secondary" id="importBtn">Import JSON</button>
              <button class="btn btn-secondary" id="samplesBtn">Add sample cases</button>
              <input type="file" id="importFile" accept="application/json,.json" class="hidden">
            </div></div></div>
        <div class="panel"><div class="panel-head"><h2>Delete account</h2></div>
          <div class="panel-body"><p>Permanently deletes your account and all of your cases. This can't be undone. Export your data first if you want to keep it.</p>
            <button class="btn btn-danger" id="deleteAcct">Delete my account</button></div></div>
      </div>`;
    $('exportBtn').addEventListener('click', () => {
      const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `truynin-cases-${Store.iso(new Date())}.json`; a.click();
      URL.revokeObjectURL(a.href); toast('Export downloaded');
    });
    const importFile = $('importFile');
    $('importBtn').addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', () => {
      const f = importFile.files[0]; if (!f) return;
      f.text().then(t => { const r = Store.importJSON(t); toast(`Imported: ${r.added} new, ${r.updated} updated`); }).catch(err => toast('Import failed: ' + err.message));
      importFile.value = '';
    });
    $('samplesBtn').addEventListener('click', () => { const n = Store.addSamples(); toast(`Added ${n} sample cases`); });
    $('deleteAcct').addEventListener('click', () => {
      const ent = Billing.get();
      if (ent && ['active', 'trialing', 'past_due'].includes(ent.subscription_status) && !ent.cancel_at_period_end) {
        modal('Cancel your subscription first', '<p>You have an active subscription. Cancel it in billing first so you aren\'t charged again, then delete your account.</p>', {
          saveLabel: 'Open billing', onSave: () => Billing.portal().catch(err => toast(err.message))
        });
        return;
      }
      modal('Delete your account?', `<p>This permanently deletes <strong>${esc(session.user.email)}</strong> and all ${Store.cases().length} case(s).</p>
        <div class="field"><label for="confirmDel">Type DELETE to confirm</label><input id="confirmDel" name="confirm" autocomplete="off" required></div>`, {
        saveLabel: 'Delete account', danger: true,
        onSave: async d => {
          if (d.confirm !== 'DELETE') { toast('Type DELETE to confirm'); return false; }
          const { error } = await sb.rpc('delete_my_account');
          if (error) { toast('We couldn\'t delete your account. Please try again.'); return false; }
          await sb.auth.signOut();
          location.replace('index.html');
        }
      });
    });
  }

  // ---------- global wiring ----------
  document.addEventListener('click', e => {
    if (e.target.closest('[data-new-case]')) { openNewCase(); return; }
    const g = e.target.closest('[data-go]');
    if (g && !e.target.closest('a[href]')) go(g.dataset.go);
  });
  document.addEventListener('keydown', e => {
    const g = e.target.closest && e.target.closest('tr[data-go]');
    if (g && e.key === 'Enter') go(g.dataset.go);
  });

  route();
})();
