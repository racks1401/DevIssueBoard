# DevIssueBoard

Self-hosted engineering issue tracker and sprint planning workspace built with Node.js, TypeScript, Express, SQLite (`node:sqlite`), and React + Vite.

## Features

### Core Issue & Sprint Workspace (V1)
- **JWT Authentication & Project RBAC**: Salted `crypto.scrypt` password hashing, signed JWTs, and project-scoped roles (`admin`, `member`, `viewer`).
- **Projects & Sequential Issue Keys**: Create projects with uppercase keys (`ENG`, `CORE`) and transactionally generate sequential keys (`ENG-1`, `ENG-2`, ...).
- **Sprints & Backlog Management**: Single active sprint per project, planned/completed sprints, and backlog-to-sprint assignment.
- **5-Column Kanban Board & Backlog View**: Filter by sprint, assignee, priority, type, label, or search text; inspect comments and field-change audit history.
- **Offline-Ready Packaging**: Uses Node built-ins (`node:sqlite`, `node:crypto`) and pure-JS dependencies with Vite-bundled local assets.

### Workflow Governance & Analytics (V2)
- **Dependency Graph & Cycle Detection**: Directed `blocks` / `blocked_by` links with DFS cycle rejection (`409 Conflict`), cross-project isolation, and open-blocker protection before moving issues to `done`.
- **Workflow Transition Matrix & WIP Limits**: Per-project admin-configured allowed status transitions and column Work-In-Progress caps enforced atomically.
- **Transactional Sprint Completion & Rollover**: Atomically freezes completed/incomplete counts and story points into `sprint_snapshots` while rolling unfinished issues to Backlog or a planned sprint.
- **Daily Burndown & Rolling Velocity Analytics**: Reconstructs daily remaining story points from timestamped activity logs and computes rolling 3-sprint velocity with an SVG chart and breakdown tables.
- **Structured Search Query Parser**: Filter with expressions such as `status:in_progress priority:high assignee:me "auth timeout"`, `type:bug`, `label:security`, `epic:ENG-1`, and `is:blocked`.
- **Atomic Bulk Issue Operations**: Multi-select board cards to update status, sprint, assignee, or labels in a single transaction that rolls back if any item violates workflow or WIP rules.
- **Parent Epics & Sub-Task Rollups**: Link subtasks to parent epics with circular hierarchy prevention, completion percentages, and rolled-up story points.
- **JSON / CSV Import & Export**: Export issues, labels, and dependencies, and import back with dry-run validation and duplicate-key protection.
- **Saved Filter Views & Keyboard Shortcuts**: Save reusable per-user/project views and navigate quickly (`c` to create an issue, `/` to focus search, `Esc` to close modals).

## Tech Stack

- **Backend**: Node.js 22+, TypeScript (strict), Express, Zod, `node:sqlite`, `jsonwebtoken`
- **Frontend**: React 19, Vite, TypeScript
- **Testing**: Vitest, Supertest, Playwright (Chromium)

## Getting Started

```bash
npm install
npm run build
npm run seed
npm start
```

Open `http://localhost:3000`.

### Seeded Demo Accounts

All seeded accounts use the password `password123`:

- `alice@acme.dev` (`admin` in `ENG`, `member` in `CORE`)
- `bob@acme.dev` (`member` in `ENG`, `admin` in `CORE`)
- `carol@acme.dev` (`member` in `ENG`)
- `dave@acme.dev` (`viewer` in `ENG`, `member` in `CORE`)

## Available Scripts

- `npm run build` — Compile the server (`dist/`) and bundle the React client (`client/dist/`).
- `npm start` — Run the production Express server serving both `/api` and the built SPA.
- `npm run dev:server` — Start the backend in watch mode with `tsx`.
- `npm run dev:client` — Start the Vite dev server on port `5173` (proxies `/api` to port `3000`).
- `npm run seed` — Populate the SQLite database with sample projects, sprints, issues, labels, and comments.
- `npm test` — Run the Vitest + Supertest integration suite on isolated temporary SQLite databases.
- `npm run test:e2e` — Run Playwright end-to-end browser tests.

## Environment Variables

- `PORT` — Server port (default: `3000`)
- `DB_PATH` — SQLite database file path (default: `./devissueboard.db`)
- `JWT_SECRET` — Secret key for signing JWT tokens
