# SaavIQ

The back office for Saavedra's Sandwiches & Scoops: inventory and price tracking, recipe and menu costing (food and packaging), AI receipt scanning, supplier order lists, package tracking, and COGS / labor / prime cost from Toast sales and payroll.

One Node service (Express API and React frontend) and one Postgres database, deployed on Railway.

## What's in it

| Area | What it does |
|---|---|
| **Today** | Quick actions (scan a receipt, take a count, track a package, import sales), a getting-started checklist, reminders when sales, payroll or counts are out of date, what's running low, what's arriving, price changes, and the menu items with the highest cost %. |
| **Inventory** | Lists ingredients, packaging and supplies. Each item's price is per one standard unit (lb, gal, each, and so on). Custom units like `case = 24 each` or `cup = 0.28 lb` convert between pack sizes and recipe measures. Keeps price history, par levels and on-hand counts. Shipping is part of the true unit cost: it comes from an order's or receipt's actual shipping (split across items by cost), or from the item's usual shipping (e.g. $90 per case) when none is entered. |
| **Recipes & costing** | Every menu item is built from ingredients, packaging, and prep recipes (bun, secret slop, mayo, ice cream bases, jams). Prep recipes can nest. Costs use the latest price of every ingredient. Food and packaging are costed separately. Costs update live while you edit. Each menu section has **sizes & packaging** set once for the whole section (sandwich with chips; ice cream cup, cone, pint, half pint; drink cup), with a portion, a price, and the packaging and sides that go out with it. Ice cream shows a flavor × size cost grid. The **Exact cost & sources** table traces each raw ingredient through sub-recipes to the supplier and to the receipt or order that set its price. |
| **Receipt scanner** | Take a photo of a receipt or upload a PDF. OpenAI (`gpt-5.5` by default) reads each line, converts it to standard units, and matches it to inventory. For anything not in inventory yet, it suggests a new item (name, type, unit), which you can create in one click. You review the lines, then apply them to update prices and, optionally, stock. |
| **Weekly order lists** | Each supplier's list shows its items below par, rounded up to the item's order unit (case, bag, and so on). Type what's on the shelf and the order amounts recalculate; those counts update on-hand when you create the order. You can print a list or turn it into a draft order. |
| **Orders** | Purchase orders. Receiving an order adds to stock, records prices, and marks linked packages delivered. |
| **Deliveries** | Tracked packages and placed supplier orders in one list, grouped by late, today, this week, later and no date. Mark packages arrived or receive orders right from the list. The carrier is detected from the tracking number. With an EasyPost key, statuses, arrival dates and the latest scan update automatically every couple of hours, and problems (held for pickup, being returned) show up on the Today page. Freight forwarders (Carlile, Lynden, Alaska Air Cargo) are tracked by hand: paste the MyConnect or portal link on the package and it opens in one click. Shipping emails sent or forwarded to the SaavIQ mailbox (checked every 6 hours, or on demand) become packages automatically: tracking number, carrier, vendor, items and arrival date; a later "Delivered" email checks the package off. |
| **Sales (Toast)** | Import Toast CSV exports, either the daily sales summary or per-order details. Days are matched up by date. |
| **Payroll** | Enter labor cost per pay period. It's spread evenly across the days in the period. |
| **COGS & prime cost** | COGS uses inventory counts when you have them (opening + purchases − closing). Otherwise it uses purchases for the period. Labor is prorated from payroll. Prime cost % is shown per period and as a weekly trend. |

## Run locally

Requirements: Node 20 or newer, and Postgres.

```bash
createdb saaviq
cp .env.example .env        # then fill in the values
npm install
npm run dev                 # API on :3000, web app on :5173
```

On first start the server creates the tables, loads the menu, and creates an owner account from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

## Deploy on Railway

1. Create a Railway project and add a **PostgreSQL** database to it.
2. Add a service from this repo (or run `railway up` from this folder). `railway.json` sets the build and start commands and a health check at `/api/health`.
3. Set these variables on the service:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `JWT_SECRET`: a long random string (`openssl rand -hex 32`)
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`: the first owner login. These are only used when no users exist yet.
   - `OPENAI_API_KEY` (or `OPEN_AI_API`): needed for receipt scanning; also reads shipping emails. Models can be changed with `OPENAI_RECEIPT_MODEL` / `OPENAI_EMAIL_MODEL`
   - `EASYPOST_API_KEY`: optional; turns on automatic package tracking (free account at easypost.com, use the production key)
   - `SAAVIQ_EMAIL_PASSWORD` (plus `SAAVIQ_EMAIL_USER`, `SAAVIQ_EMAIL_HOST` if not the defaults): optional; the mailbox shipping emails are read from
   - `BUSINESS_TZ`: defaults to `America/Anchorage`

   Don't set `NODE_ENV` as a variable. It would skip the build tools during install. The start script sets it for you.
4. Generate a domain for the service.

Database migrations in `server/migrations` run automatically on every start. Each one runs only once.

## Notes

- **Units.** An item's price is always stored per its standard unit. Recipe, order and receipt quantities can use any unit in the same dimension (oz → lb, cup → gal). They can also use one of the item's custom units, which is how volume converts to weight (for example, a cup of flour to lb).
- **Toast.** Toast's own API needs partner access, so import works from CSV. Go to *Reports → Sales summary* or *Orders → Order details*, then *Export → CSV*. Re-importing a day replaces it.
- **Live package tracking.** Not built yet. A tracking API (EasyPost, Shippo) can be added later to update statuses automatically.
