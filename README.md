# Fynancer

Self-hosted personal finance analysis: import bank exports, see where the money goes. Single user.

The full plan lives in the Claude project doc **Fynancer work order**.

## What works now

- Import CSV exports from **ING, KBC, Hello Bank and Keytrade** (bank detected from the header).
  - Preview before importing, duplicate detection (re-importing or overlapping exports adds nothing twice).
  - KBC balance check: warns when rows are missing.
  - Hello Bank refused payments are kept but never counted.
  - Files without an account number (Keytrade) ask for the account once, then remember it.
  - Every import can be deleted again, with the transactions it added.
- Transactions list with filters (account, dates, search) and totals.
- Accounts page (name, type, own account, latest balance).
- Single-user login.

## Run locally

```sh
cp .env.example .env          # leave APP_PASSWORD empty to skip login in dev
npm install
npm run db:up                 # PostgreSQL (pgvector image) in Docker
npm run dev
```

Migrations run automatically when the server starts.

## Run with Docker

```sh
cp .env.example .env          # set APP_PASSWORD and SESSION_SECRET (openssl rand -base64 48)
docker compose up -d --build  # app on http://localhost:3000
```

## Development

| Command                                   | What it does                                                      |
| ----------------------------------------- | ----------------------------------------------------------------- |
| `npm test`                                | Parser tests (uses the sample exports in `tests/fixtures`)        |
| `TEST_DATABASE_URL=postgres://… npm test` | Also runs the import tests against a real database (**wipes it**) |
| `npm run check`                           | Type check                                                        |
| `npm run db:generate`                     | Create a migration after changing `src/lib/server/db/schema.ts`   |
| `npm run db:studio`                       | Browse the database                                               |

## Layout

```
src/lib/server/
  config.ts            env validation
  auth.ts              signed session cookie
  db/                  schema, connection, migrations runner
  import/              pure parsers per bank + duplicate detection (no database)
  services/            business logic used by routes (and later the MCP server)
src/routes/            transactions, accounts, import, login
drizzle/               SQL migrations
tests/                 vitest + anonymised sample exports
```

Rules: raw bank rows are never changed (`transactions_raw`), money is integer cents, and all logic lives in `services/` so the UI and the future AI tools use the same functions.
