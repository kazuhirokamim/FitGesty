# FitGesty — Multi-Tenant Gym Management SaaS

> **Full-stack operational & athlete engagement platform for gyms built from first principles in zero-dependency Node.js — featuring PostgreSQL/Supabase RLS, JWT auth, WebAuthn biometrics, WCAG 2.1 AA accessibility, and 436/436 automated tests.**

![Live Demo](https://img.shields.io/badge/Live_Demo-Render-46E3B7?style=flat-square&logo=render&logoColor=black)
![Node.js](https://img.shields.io/badge/Runtime-Node.js_v24+_Zero--Deps-339933?style=flat-square&logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/Database-Supabase_PostgreSQL_RLS-3ECF8E?style=flat-square&logo=supabase&logoColor=white)
![Tests](https://img.shields.io/badge/Tests-436%2F436_Passing_TDD-22C55E?style=flat-square)
![A11y](https://img.shields.io/badge/Accessibility-WCAG_2.1_AA-10B981?style=flat-square)

🔗 **Live Production Demo:** [https://fitgesty-2.onrender.com/](https://fitgesty-2.onrender.com/)

---

## The Problem & Constraints

Small and mid-sized gyms often run on fragmented spreadsheets, losing track of plan expirations, equipment maintenance, member attendance, and lead conversion. **FitGesty** unifies the entire gym lifecycle across **four role-scoped RBAC surfaces**:
- **Superadmin:** Multi-tenant SaaS accounts, plans, platform costs, and B2B owner leads.
- **Gym Owner / Manager (`admin`):** Members, billing & DRE indicators, attendance access log, equipment inventory, tasks, and prospective-student funnel.
- **Staff (`funcionario`):** Daily floor operations, equipment status, task execution, and attendance monitoring.
- **Member Portal (`aluno`):** Custom A–D workout splits, exercise timers & XP tracking, attendance heatmap, plan validity, and WebAuthn device biometrics.

---

## System Architecture & Data Flow

```mermaid
flowchart LR
    subgraph Client["Multi-Surface Responsive UI"]
        LP["Landing & Lead Capture Bot"]
        Admin["Owner Dashboard (Cmd+K · DRE · Funnel)"]
        Staff["Staff Operations Panel"]
        Student["Member Portal (Workouts · XP · WebAuthn)"]
    end

    subgraph Core["Zero-Dependency Node.js v24+ Server"]
        Mux["Native HTTP Server & REST Router"]
        Auth["JWT (HMAC-SHA256) + RBAC + Rate Limiter"]
        Domain["Domain Validation & Multi-Tenant Guards"]
    end

    subgraph Data["Persistence Layer"]
        PG[("Supabase PostgreSQL<br/>Row Level Security (RLS)")]
        Local[("Local JSON Mock DB (backend/local-db.js)<br/>Offline Dev & Test Isolation")]
    end

    Client -->|REST API (Bearer JWT)| Mux
    Mux --> Auth --> Domain
    Domain --> PG
    Domain -.->|dev:local / tests| Local
```

---

## Key Engineering Decisions & Trade-offs

13 formal Architecture Decision Records (`ADR-006` to `ADR-018`) live in [`docs/adr/`](docs/adr/):

- **Zero External Runtime Dependencies ([ADR-006](docs/adr/ADR-006-migracao-sqlite-e-hardening.md) & backend core):** Built the HTTP router, stream parsing (with 1 MB DoS payload cap), JWT signing (`node:crypto`), and native test runner directly on Node.js primitives without Express or third-party auth middleware. *Trade-off:* Higher upfront boilerplate; accepted to master HTTP/security fundamentals and eliminate supply-chain bloat.
- **[ADR-015 — WebAuthn Device Biometrics](docs/adr/ADR-015-biometria-webauthn.md):** Bound biometric credentials strictly to member accounts with per-credential limits (`409` on overflow, `429` rate limits) and guaranteed privilege isolation (member biometrics can never escalate to manager access).
- **[ADR-014](docs/adr/ADR-014-contato-e-retencao-lgpd.md) & [ADR-017](docs/adr/ADR-017-canal-de-privacidade.md) — LGPD Privacy Channel & 12-Month Retention:** Dedicated privacy request workflows, explicit accessibility consent logging, and scripted 12-month data retention purge (`scripts/purgar-retencao.js`, manual CLI execution by design in v2).
- **[ADR-018 — Scoped Rate Limiting](docs/adr/ADR-018-limitador-de-tentativas.md) & Session Hardening:** Per-tab JWT (`sessionStorage`) + `HttpOnly` gate cookie, real `POST /api/logout` via `jti` denylist, strict tenant extraction (`academyId` derived exclusively from verified token, never request body/URL), and security headers (`CSP`, `X-Frame-Options: DENY`, `nosniff`).

---

## Quality & Testing

- **436/436 automated tests passing** (`npm test` using Node.js native test runner in ~7.8s), structured under 3-scenario TDD (Happy Path, Edge Cases, Controlled Error Paths) covering RBAC isolation, multi-tenant guards, WebAuthn boundaries, XP caps, LGPD retention, and API contracts.

---

## Quickstart (3 Commands — Runs Locally Without Cloud Keys)

```bash
git clone https://github.com/kazuhirokamim/FitGesty.git
cd FitGesty
npm test && npm run seed:local && npm run dev:local
```

Open `http://localhost:3000`. In `NODE_ENV=production` the server refuses `FITGESTY_LOCAL_DB=1`, and `ALLOW_DEMO_LOGIN=1` only works together with `ALLOW_DEMO_LOGIN_IN_PRODUCTION=1`. (See [`docs/DEPLOY-RENDER.md`](docs/DEPLOY-RENDER.md) for Supabase PostgreSQL & Render deployment).

---

## Roadmap — v3 Unified Evolution

Planned next milestone in this repository: merging FitGesty's multi-tenant production features with the TypeScript + React 19 + Fastify + Prisma + Zod retention engine prototyped in our UCDB Software Quality capstone (**FlownessFit**).

---

## Team Credits (UCDB — Systems Analysis & Development, 2026)

Developed collaboratively by **Philip Kazuhiro Kamimura** and **Luccas Eduardo**. Original team repository: [luccas-eduardo/Fitgesty_2](https://github.com/luccas-eduardo/Fitgesty_2).  
[Live App](https://fitgesty-2.onrender.com/) · [Portfolio](https://portfoliokazuhiro.netlify.app/) · [LinkedIn](https://www.linkedin.com/in/philip-kazuhiro/)
