# Truynin — AI agents & case management for lawyers

Truynin is a website for law firms and solo practitioners. It has two parts:

- **`index.html`**: the marketing site. It presents the AI agents, case-management features, pricing and FAQ.
- **`app.html`**: a working demo workspace that runs entirely in the browser:
  - **Dashboard**: open cases, deadlines this week, overdue items, open tasks, billable hours, caseload by stage.
  - **Cases**: a searchable, filterable list, plus a drag-and-drop **board** (Intake → Active → Discovery → Trial / Hearing → Closed).
  - **Case file**: deadlines, tasks, notes, documents (paste text or upload `.txt`), time entries and an activity timeline.
  - **AI Agents**: six specialists that use the selected case as context:
    | Agent | What it does |
    |---|---|
    | 🔎 Research | Issue outlines, elements, anticipated defenses, case-law search queries |
    | ✍️ Drafting | Demand letters, meet-and-confer letters, motion outlines, engagement letters, client updates |
    | 📄 Document Review | Summaries, parties/dates/amounts extraction, risk-clause flags |
    | 📅 Deadline | Pulls dates out of orders and emails and dockets them to the case |
    | 🗂️ Intake | Turns raw client notes into a structured new case |
    | 💼 Billing | Logs time in plain English, gives hour/fee summaries and a pre-bill review |
  - **Calendar**: a month view of every deadline across all cases.
  - **Export / import / reset**: back up your data as JSON.

## Run it

No build step and no dependencies. You can:

- open `index.html` directly in a browser, or
- serve the folder: `python3 -m http.server 8000`, then go to http://localhost:8000, or
- turn on **GitHub Pages** for the repository (Settings → Pages → deploy from branch, root folder).

## Data & privacy

All data is kept in the browser's `localStorage` under the key `truynin.v1`. Nothing is sent to a server. Sample cases are loaded the first time you open the app, and **Reset demo data** restores them.

## About the AI agents

In this demo the agents run on rules and templates in `js/agents.js`, so the site works offline without an API key. Each agent's `run(input, caseObj)` returns `{ text, actions }`. To connect a real language model, replace `Agents.run()` with a call to your backend and keep the same return shape. Don't put API keys in front-end code.

> Truynin is not a law firm and does not provide legal advice. An attorney must review every AI output before anyone relies on it.

## Project structure

```
index.html        Landing page
app.html          Demo workspace
css/styles.css    Shared design system
js/landing.js     Landing page interactions
js/store.js       localStorage data layer + sample data
js/agents.js      AI agent engine (demo)
js/app.js         Workspace views, routing and UI
```
