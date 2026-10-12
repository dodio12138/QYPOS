# 🍜 QYPOS

<p align="center">
  <a href="./README_zh.md"><img src="https://img.shields.io/badge/lang-中文-red.svg" alt="中文"></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0-blue" alt="version">
  <img src="https://img.shields.io/badge/semver-2.0.0-blueviolet" alt="semver">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="license">
  <img src="https://github.com/dodio12138/QYPOS/actions/workflows/ci.yml/badge.svg" alt="CI">
  <img src="https://img.shields.io/badge/node-%3E%3D18-brightgreen" alt="node">
  <img src="https://img.shields.io/badge/docker-compose-2496ED?logo=docker&logoColor=white" alt="docker">
  <img src="https://img.shields.io/badge/PostgreSQL-316192?logo=postgresql&logoColor=white" alt="postgres">
  <img src="https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white" alt="redis">
</p>

<p align="center"><strong>Open-source lightweight restaurant POS system</strong> — built for single-store local deployment</p>

---

## 📸 Screenshots

### 🖥️ Desktop

<p align="center">
  <img src="./docs/images/pos-table-map.png" width="32%" alt="POS Table Map">
  <img src="./docs/images/pos-ordering.png" width="32%" alt="POS Ordering">
  <img src="./docs/images/admin-dashboard.png" width="32%" alt="Admin Dashboard">
</p>
<p align="center">
  <img src="./docs/images/admin-menu.png" width="32%" alt="Menu Management">
  <img src="./docs/images/table-layout-editor.png" width="32%" alt="Table Layout Editor">
  <img src="./docs/images/kitchen-display.png" width="32%" alt="Kitchen Display">
</p>

### 📱 Tablet Mode

<p align="center">
  <img src="./docs/images/pos-tablet-view.png" width="45%" alt="POS Tablet Map">
  <img src="./docs/images/pos-ordering-tablet.png" width="45%" alt="POS Tablet Ordering">
</p>

---

## 📖 Table of Contents

- [Overview](#-overview)
- [Features](#-features)
- [Accounting Exports](#-accounting-exports)
- [Tech Stack](#-tech-stack)
- [Quick Start](#-quick-start)
- [Architecture](#-architecture)
- [Configuration](#-configuration)
- [API Overview](#-api-overview)
- [Versioning](#-versioning)
- [Testing](#-testing)
- [Backup & Restore](#-backup--restore)
- [Roadmap](#-roadmap)
- [Changelog](#-changelog)
- [Contributing](#-contributing)
- [License](#-license)

---

## 📋 Overview

**QYPOS** (Qinyun POS) is an open-source POS system designed for small restaurant businesses. It provides a complete loop of front-desk ordering, kitchen printing, and back-office management, supporting both dine-in and takeaway modes.

Core Principles:

| Principle | Description |
|-----------|-------------|
| **Single-store local deployment** | One-command startup with Docker Compose, no cloud required |
| **Offline capable** | Runs entirely on local network, no internet dependency |
| **Real kitchen workflow** | Kitchen printing, item status tracking, multi-printer routing |
| **Flexible settings** | Tax rate, service charge, tax-inclusive/exclusive pricing |

---

## ✨ Features

### 🛎️ POS Front Desk
- Visual table map with drag-and-drop layout editor
- Dine-in table opening + takeaway order creation with confirmation step
- Login gate: all POS operations require staff authentication
- Menu category browsing, variant selection, modifiers & notes
- Required/optional modifier groups with default selections
- Order add-items, discount (capped to subtotal), service charge adjustment
- Timed menu-item promotions with campaign snapshots and savings shown on bills and receipts
- Multiple payment methods: cash, card, QR, other, and **Dojo Go** terminal
- Zero-value checkout, admin-authorized complimentary orders, and retained excess cash when no change is requested
- Real-time table status via WebSocket

### 🖨️ Kitchen Printing
- ESC/POS network printer support
- Separate kitchen ticket & receipt printing
- Multi-printer routing (kitchen/receipt/bar) — strict mode, no silent fallback
- New-items-only locking: already-printed items never re-print
- Automatic print retry on failure with job management UI
- Receipts include variants, modifiers, unit prices, and line totals
- Item-level cooking status tracking (preparing → ready → served)

### 📊 Back Office
- **Menu Management**: Full CRUD plus synchronized variant presets and group-level modifier presets with ordering and automatic detachment after direct edits
- **Table Layout**: Visual editor with zones, copy/delete tables, grid snapping, undo/redo
- **Staff Management**: Employee CRUD, role-based permissions, schedules, actual-attendance OFF, break durations, and hourly wages; schedule conversion/efficiency metrics use elapsed time only
- **Settings**: Tax, service charge, currency, printer config; sensitive tax changes require current-account PIN confirmation
- **Dashboard**: Today's revenue, order count, avg. ticket, top sellers with multi-select drilldown and merged trend charts
- **Order Management**: Admin-authorized paid-order amount reductions with refund-due calculation and appended notes
- **Sales Reports**: Historical data, weekday filters, date presets, category mix, 30/60-minute charts, and independently toggleable cumulative order/revenue curves
- **Accounting Exports**: Bilingual CSV and Excel with data relationships, payment reconciliation, daily summaries, and a paid-order ledger
- **Audit Log**: Full audit trail with combined user, action, and exact time-range filters
- **i18n**: Full Chinese / English coverage across POS and Admin interfaces
- **Code Quality**: ESLint flat config with `no-undef` rule, integrated into CI pipeline

### 🔧 Operations
- Auto & manual DB backups with download and scheduling UI
- Service health check panel (DB, Redis, print queue, backup status)
- Offline & disconnection banners with API health failure alerts
- Dojo Go payment terminal integration (Pay at Counter)

---

## 📒 Accounting Exports

The `/admin → Analytics` screen exports CSV or Excel for the selected report range. Both formats share the same scope: paid orders only; cancelled, draft, open, and split-parent orders are excluded.

The Excel workbook contains four sheets:

| Worksheet | Contents |
|-----------|----------|
| `说明与汇总 Summary` | Bilingual definitions, currency, tax mode, core totals, and relationships |
| `支付对账 Payments` | Tendered amounts, change, retained cash, and settlement by payment method/provider, including mixed-tender orders |
| `每日汇总 Daily` | Daily orders, sales, tax, recorded income, refunds, and average ticket |
| `订单账簿 Orders` | Per-order timestamps, payments, tax, adjustments, reasons, and notes |

Core relationships:

```text
Order total = Net sales + Tax + Service charge
Recorded income = Tendered amount - Change due
Settled amount = Recorded income - Retained cash
Refund due = MAX(Settled amount - Current order total, 0)
Reconciliation difference = Settled amount - Current order total - Refund due (expected 0)
```

CSV uses a UTF-8 BOM and numeric amount columns. Excel adds frozen headers, practical column widths, numeric money formats, and highlighting for non-zero refund or reconciliation values.

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | [Next.js 14](https://nextjs.org/) + React 18 + [Lucide Icons](https://lucide.dev/) |
| API | [Fastify](https://fastify.dev/) + WebSocket |
| Database | [PostgreSQL 16](https://www.postgresql.org/) |
| Cache & Queue | [Redis 7](https://redis.io/) |
| Print Worker | Node.js + ESC/POS bitmap rendering ([@napi-rs/canvas](https://github.com/Brooooooklyn/canvas)) |
| Deployment | [Docker Compose](https://docs.docker.com/compose/) |
| Testing | Node.js Native Test Runner |

---

## 🚀 Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) & Docker Compose
- Node.js ≥ 18 (for local development only)

### One-Click Start

```bash
# 1. Clone the repo
git clone https://github.com/dodio12138/QYPOS.git
cd QYPOS

# 2. Create env config
cp .env.example .env

# 3. Start all services
docker compose up --build
```

### Access Points

| Service | URL |
|---------|-----|
| 🛎️ POS | http://localhost:3000 |
| ⚙️ Admin | http://localhost:3000/admin |
| 💚 Health Check | http://localhost:4000/health |

### Delivery sessions (read-only reconciliation)

QYPOS does not save or automatically fill provider account passwords. Copy a fresh Deliveroo Bearer token or the complete Uber Eats Cookie from the provider console and save it in Delivery reconciliation. Sessions are encrypted in PostgreSQL and can be replaced when they expire.

Delivery reconciliation also includes a twice-daily automatic sync switch. When enabled, it runs at 14:00 and 23:00 UK time; when disabled, only manual sync runs.

### Website order and reservation sync

The `online-order-connector` receives both captured Granny Noodles website orders and reservations. The streams keep independent cursors; reservation imports persist a pending ACK in the same local transaction and retry it after restarts when the website ACK is temporarily unavailable. Website orders follow `New -> Preparing -> Ready -> Collected`: the Admin Website page always shows **Confirm**, **Ready**, and **Collected**, enables only the next valid action, signs the update on the API server, and refreshes the local snapshot from the website's `order.updated` SSE event. Configure the website and server-only secrets in `.env`:

```env
ONLINE_ORDER_BASE_URL=https://grannynoodles.co.uk
ONLINE_ORDER_SYNC_SECRET=replace_with_shared_secret
ONLINE_ORDER_IMPORT_SECRET=replace_with_local_import_secret
ONLINE_ORDER_CONNECTOR_ID=qypos-main-till

# Blank values reuse the address and secrets above; the reservation cursor stays independent
RESERVATION_BASE_URL=
RESERVATION_SYNC_SECRET=
RESERVATION_IMPORT_SECRET=
RESERVATION_CONNECTOR_ID=qypos-main-till
RESERVATION_CURSOR=0
```

Keep these secrets in the API and Connector containers and never expose them through `NEXT_PUBLIC_*`. The API container also receives `ONLINE_ORDER_BASE_URL` and `ONLINE_ORDER_CONNECTOR_ID` so fulfilment actions can be sent directly to the website. The Admin Website page combines reservations and online orders, while reservation date and time are displayed directly as `Europe/London` wall time. New confirmed or review-required reservations also open a sound/vibration alert on the signed-in POS front counter; a 24-hour catch-up covers missed WebSocket events, and POS/Admin acknowledgement records stay independent.

### Dojo terminal payments (Pay at Counter)

QYPOS supports Dojo Go terminal payments while keeping manual cash, card, QR, and other payment records. Configure these server-only values in `.env`:

```env
DOJO_API_KEY=sk_sandbox_or_prod_key
DOJO_API_BASE_URL=https://api.dojo.tech
DOJO_API_VERSION=2026-02-27
DOJO_SOFTWARE_HOUSE_ID=your_software_house_id
DOJO_RESELLER_ID=your_reseller_id
```

For sandbox keys, only `DOJO_API_KEY` is required; QYPOS uses Dojo's sandbox terminal defaults (`softwareHouse1` and `reseller1`) plus the standard API URL/version. Production keys must use the software-house and reseller IDs assigned by Dojo. Never expose the API key through a `NEXT_PUBLIC_*` variable. Run `docker compose up -d --build api web` after configuration. A terminal payment is recorded only after the Dojo Payment Intent reaches `Captured`; if the result is uncertain, check the terminal display or receipt before recording it manually to avoid a duplicate charge.

### Seed Accounts

| Role | Username | PIN |
|------|----------|-----|
| Owner | `Owner` | `0000` |
| Cashier | `Cashier` | `1111` |
| Kitchen | `Kitchen` | `2222` |

> ⚠️ **Security Notice**: Please change default PINs before production use.

---

## 🏗 Architecture

```
qypos/
├── apps/
│   ├── web/                   # Next.js Frontend (POS + Admin)
│   │   ├── src/app/           # Page routes
│   │   │   ├── page.jsx              # POS main page
│   │   │   ├── layout.jsx            # Root layout
│   │   │   ├── base.css              # Shared base styles
│   │   │   ├── pos.css               # POS-specific styles
│   │   │   ├── admin.css             # Admin-specific styles
│   │   │   ├── _components/          # POS components (16 files)
│   │   │   └── admin/                # Admin panel
│   │   │       ├── page.jsx          # Admin shell
│   │   │       └── _components/      # Admin components (12 files)
│   │   ├── src/components/    # Shared components
│   │   └── src/lib/           # API client
│   ├── api/                   # Fastify Backend API
│   │   └── src/
│   │       ├── server.js      # Main entry + shared helpers (~843 lines)
│   │       ├── routes/        # Route modules (9 files)
│   │       │   ├── auth.js           # Health / WebSocket / Auth
│   │       │   ├── schedules.js      # Staff schedules
│   │       │   ├── users.js          # Users & roles
│   │       │   ├── settings.js       # System settings
│   │       │   ├── menu.js           # Menu management
│   │       │   ├── floors.js         # Floor layouts
│   │       │   ├── orders.js         # Orders / Payments / Printing
│   │       │   ├── reports.js        # Reports & audit
│   │       │   └── ops.js            # Operations
│   │       └── services/      # Business services
│   │           ├── accounting-csv.js # Accounting CSV model and serializer
│   │           ├── accounting-xlsx.js # Multi-sheet accounting Excel
│   │           ├── dojo.js           # Dojo Go terminal integration
│   │           ├── permissions.js    # Permission checks
│   │           ├── printers.js       # Printer routing
│   │           ├── role-permissions.js # Role-based access control
│   │           └── validation.js     # Data validation
│   └── printer-service/       # Print Queue Worker
│       └── src/worker.js      # Redis consumer + ESC/POS renderer
├── packages/
│   └── shared/                # Shared package
│       └── src/index.js       # Money calculation + constants
├── db/
│   ├── init.sql               # DB schema + seed data
│   └── migrations/            # Incremental migrations
├── scripts/
│   ├── backup-db.sh           # DB backup script
│   └── restore-db.sh          # DB restore script
├── tests/                     # Test suites
├── docker-compose.yml         # Docker orchestration
└── .env.example               # Environment template
```

### Service Communication

```mermaid
graph TD
    Browser -->|HTTP| Web["Next.js :3000"]
    Web -->|"API Proxy"| API["Fastify API :4000"]
    API -->|SQL| PG[("PostgreSQL :5433")]
    API -->|"Pub/Sub"| Redis[("Redis :6379")]
    API -->|WebSocket| Browser
    Redis -->|"Print Jobs"| Printer["Printer Worker"]
    Printer -->|"RAW TCP"| ESCP["ESC/POS Printer"]
    Printer -->|SQL| PG
```

---

## ⚙️ Configuration

Configure via `.env` file:

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_DB` | `qypos` | Database name |
| `POSTGRES_USER` | `qypos` | Database user |
| `POSTGRES_PASSWORD` | `qypos_password` | Database password |
| `DATABASE_URL` | `postgres://...` | API DB connection string |
| `REDIS_URL` | `redis://redis:6379` | Redis connection string |
| `API_PORT` | `4000` | API server port |
| `TZ` | `Europe/London` | Timezone for date calculations |
| `NEXT_PUBLIC_API_URL` | `/api-proxy` | Web → API proxy path |
| `NEXT_PUBLIC_WS_URL` | (follows `NEXT_PUBLIC_API_URL`) | WebSocket endpoint or proxy path for the frontend |
| `NEXT_PUBLIC_CUSTOMER_DISPLAY_WS_URL` | automatically uses the current host on port `4000` | Dedicated LAN WebSocket for the customer display; set `ws://POS_IP:4000/ws/customer-display` when needed |
| `NEXT_PUBLIC_CUSTOMER_DISPLAY_WS_PORT` | `4000` | API port used by automatic customer-display WebSocket discovery |
| `API_INTERNAL_URL` | `http://api:4000` | Internal API URL for server-side requests |
| `PRINTER_DEFAULT_HOST` | `192.168.1.100` | Default printer IP |
| `PRINTER_DEFAULT_PORT` | `9100` | Default printer port |
| `BACKUP_DIR` | `/app/backups` | Backup storage path |
| `DOJO_API_KEY` | (optional) | Dojo Go API key for terminal payments |
| `DOJO_API_BASE_URL` | `https://api.dojo.tech` | Dojo API base URL |
| `DOJO_API_VERSION` | `2026-02-27` | Dojo API version |

See [Customer Display WebSocket Configuration](./docs/CUSTOMER_DISPLAY_WEBSOCKET.md) for LAN, HTTPS/WSS, reverse-proxy, verification, and troubleshooting instructions. Do not change the website-order `NEXT_PUBLIC_WS_URL` when configuring the customer display.

---

## 📡 API Overview

| Endpoint | Method | Description | Permission |
|----------|--------|-------------|------------|
| `/auth/login` | POST | Login (returns token) | Public |
| `/floor-layouts` | GET/PUT | Table layout CRUD | Read: public / Write: auth |
| `/orders` | POST | Create order | `create_order` |
| `/orders/:id/submit` | POST | Submit order & trigger print | `create_order` |
| `/orders/:id/payments` | POST | Record payment | `take_payment` |
| `/orders/:id/complimentary` | POST | Admin-authorized complimentary checkout | `adjust_discount` |
| `/orders/:id/amount-adjustment` | POST | Reduce a paid-order amount with an audit reason | `adjust_discount` |
| `/orders/:id/items` | POST | Add items to order | `create_order` |
| `/menu/categories` | CRUD | Category management | `manage_menu` |
| `/menu/items` | CRUD | Item management | `manage_menu` |
| `/menu/discount-campaigns` | GET/POST/PATCH | Timed menu-item discount campaigns | `manage_menu` |
| `/menu/option-presets` | CRUD | Variant and modifier preset management | `manage_menu` |
| `/menu/modifier-groups/:id/apply-option-preset` | POST | Bind a preset to one modifier group | `manage_menu` |
| `/settings` | GET/PUT | System settings | Read: public / Write: auth |
| `/dashboard/today` | GET | Today's dashboard | `view_dashboard` |
| `/reports/sales` | GET | Sales reports | `view_reports` |
| `/reports/sales.csv` | GET | Bilingual accounting CSV | `export_reports` |
| `/reports/sales.xlsx` | GET | Four-sheet accounting Excel workbook | `export_reports` |
| `/print-jobs` | GET | Print job list | `view_kitchen` |
| `/audit-logs` | GET | Audit log (filterable by time, user, and action in Admin) | `view_audit_logs` |
| `/health` | GET | Health check | Public |

---

## 🔖 Versioning

QYPOS follows [Semantic Versioning](https://semver.org/) (SemVer 2.0.0). The canonical version is defined in the root [`package.json`](./package.json) and applies to all workspace packages (`apps/*`, `packages/*`).

### How to Check the Current Version

| Method | Command / URL |
|--------|--------------|
| **API health endpoint** | `curl http://localhost:4000/health` → `{"ok":true,"version":"0.1.0"}` |
| **Package file** | `node -e "console.log(require('./package.json').version)"` |

### Release Workflow

1. Update the `version` field in `package.json` (root, and optionally individual workspace packages).
2. Update the version badge in `README.md` and `README_zh.md`.
3. Document changes in [`CHANGELOG.md`](./CHANGELOG.md) following [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
4. Tag the release: `git tag -a v0.1.0 -m "Release v0.1.0" && git push origin v0.1.0`.

---

## 🧪 Testing

```bash
# Run all tests
npm test

# Calculation tests only
node --test tests/calculations.test.mjs

# API integration tests (requires running server)
API_BASE=http://localhost:4000 node --test tests/api.integration.test.mjs
```

Test Coverage:
- ✅ Money calculation (tax-inclusive/exclusive, discount, service charge)
- ✅ Permission validation
- ✅ PIN hashing (PBKDF2 hash/verify/upgrade)
- ✅ Kitchen print locking
- ✅ Payment amount validation
- ✅ Strict printer routing
- ✅ API integration tests (optional, 6 groups)
- ✅ Preset synchronization/defaults/detachment and sensitive-settings reauthentication

---

## 💾 Backup & Restore

```bash
# Create backup
npm run backup

# Restore from backup
npm run restore -- backups/qypos-YYYYMMDD-HHMMSS.sql
```

You can also trigger backups manually, set auto-backup schedules, or download backup files from the Admin panel (/admin → Operations).

---

## 🗺️ Roadmap

### ✅ v0.1.0 — MVP (Released: 2026-06-25)
- [x] POS + Admin full loop
- [x] Dine-in & takeaway modes
- [x] ESC/POS network printing
- [x] Visual table layout editor
- [x] Full menu management
- [x] Flexible tax & service charge
- [x] Dashboard & sales reports
- [x] DB backup & restore
- [x] Audit logging
- [x] Collapsible admin sidebar

### 🚧 v0.2.0 — In Progress
- [x] Staff management UI (CRUD)
- [x] PIN hashing (PBKDF2 SHA-512)
- [ ] Menu image upload
- [ ] Combo meal support
- [x] Report visualization charts
- [ ] Shift handover & daily settlement
- [x] Real payment terminal integration (Dojo Go)
- [x] Full i18n (zh/en)
- [x] Option presets & modifier group binding
- [x] Staff scheduling & attendance
- [x] Bilingual accounting CSV / Excel exports
- [x] Zero-value checkout, complimentary orders & retained cash

### 🔮 v0.3.0+ — Planned
- [ ] Multi-store support
- [ ] QR code ordering (customer side)
- [ ] Inventory management
- [ ] Membership system
- [ ] 3rd-party delivery platform integration

---

## 📝 Changelog

See [`CHANGELOG.md`](./CHANGELOG.md) for a detailed history of changes between versions.

---

## 🤝 Contributing

All contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start infrastructure
docker compose up -d postgres redis

# 3. Start services in dev mode
cd apps/api && npm run dev          # API :4000
cd apps/web && npm run dev          # Web :3000
cd apps/printer-service && npm run dev  # Printer Worker
```

---

## 📄 License

This project is open-sourced under the [MIT License](./LICENSE).

---

<p align="center">
  <sub>Made with ❤️ for small restaurants everywhere 🍜</sub>
</p>
