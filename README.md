# Fall 2026/27 Schedule Planner

A student-first schedule planner built because the university portal lists courses but does not let students plan or compare full schedules. This site fixes that with search, conflict checks, optimization, saving, and sharing.

## The Problem
Our university website does not let students assemble a workable schedule before registration opens. You cannot see conflicts, compare options, or optimize for fewer days.

## The Solution
This app lets students build schedules visually, then optimize them to their preferences and save them.

## Key Features
- Fast course search and add with live suggestions
- Drag-and-drop weekly grid with overlap detection
- Conflict detection with alternative suggestions
- Optimization engine that minimizes days and gaps and respects preferences
- Two-student friend optimizer that maximizes shared lectures/tutorials while respecting separate preferences
- Preferences for start and end times, avoided days, and single-class days
- Lock sections so optimization keeps chosen times
- Autosave plus named schedule saving, loading, and deletion per student ID
- Shareable schedule links encoded in the URL
- Mobile-friendly UI with course and schedule tabs and quick rescheduling
- Admin dashboard: stats, schedule viewer, data import, and student schedule comparison

## How It Works
- Frontend: React + Vite + Tailwind with dnd-kit for drag and drop
- Backend: Cloudflare Pages Functions with a D1 (SQLite) database
- Data flow: course catalogs are append-only and versioned by semester in D1; the UI falls back to source-controlled snapshots in `data/semesters/` if the API is unavailable

## Tech Stack
- React 19, TypeScript, Vite
- Tailwind CSS, lucide-react
- dnd-kit
- Cloudflare Pages Functions, D1

## Local Development
Requires Node 22.13 or newer. Styles are compiled by Tailwind during the build (`tailwind.config.js`, `index.css`).

1. `npm install`
2. `npm run dev`

`npm run dev` serves the frontend only: the course list falls back to the snapshots in `data/semesters/` (loaded through `data.ts`). Saving schedules and admin features need the API, so use the full stack setup below.

## Checks

- `npm test` runs the unit and API tests in `tests/`, plus the optimizer regression script
- `npm run typecheck` type-checks the project
- `npm run build` validates the catalogs, type-checks, and builds

## Semester Data Updates

New catalog imports do not delete old semesters. Each D1 update appends a numbered revision, and prior static catalogs remain under `data/semesters/`. The admin data page records the semester ID, label, activation choice, and change note and shows the revision history.

For attachment-based imports (portal text, PDF, and workbook), follow `docs/semester-updates.md`. `AGENTS.md` gives coding agents the same repeatable workflow and explicitly forbids inventing missing course codes.

## Full Stack Setup (Cloudflare Pages + D1)
1. Create a D1 database
   `npx wrangler d1 create schedule-db`
2. Apply the schema to a new, empty database
   `npx wrangler d1 execute schedule-db --local --file=./schema.sql`

   **Warning:** `schema.sql` drops every table first, including saved schedules and catalog
   history. Never run it against a database that holds data; use `migrations/` instead.
3. Build the frontend
   `npm run build`
4. Run locally with Pages Functions
   `npx wrangler pages dev ./dist`
5. Deploy
   Commit and push all release files to `main` so Cloudflare Pages builds the same
   version stored in Git. The production project is `schedule-plan`:
   https://schedule-plan.pages.dev.

   If a manual deployment is needed, first run `npm run build` from that committed
   version, then `npx wrangler pages deploy ./dist --project-name schedule-plan --branch main`.
   Avoid deploying uncommitted features: a later Git deployment would omit them.

## Release note — September 5, 2026

Restored the friend scheduler in Git alongside the admin student-name and course-label
fixes. Includes paired schedule saving, optimizer regression checks, and Fall catalog
revision 4 (206 courses, 618 sections, 619 sessions). Catalog revisions 2–4 were
already applied to production; their migrations are now tracked with the release.

## Admin Access

Admin endpoints read the encrypted `ADMIN_PASSWORD` Pages secret. Configure it in the Cloudflare dashboard for production and in an ignored `.dev.vars` file for local Pages development.

## Project Structure
- `pages/` user and admin pages
- `components/` UI building blocks
- `functions/api/` Cloudflare Pages Functions
- `migrations/` D1 migrations
- `lib/` client-side helpers (API access, save queue, parsing, grid layout)
- `server/` request validation shared by the API functions
- `tests/` unit and API tests
- `data/semesters/` versioned static semester catalogs and provenance metadata
- `scripts/` repeatable catalog import, archive, migration, and validation tools
- `schema.sql` D1 schema
- `optimizer.ts` schedule optimization engine

## Credits
Developed by Ahmed Osama.
