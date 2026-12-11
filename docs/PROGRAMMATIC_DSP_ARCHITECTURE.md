# DSP SMART v3.0 — Programmatic DSP, Publisher Network & Exchange Architecture

## 1. Hybrid Supply & Commercial Architecture
DSP SMART operates across four commercial workspace models plus a dedicated Publisher Network:
- **Internal (`internal`)**: DSP Academy internal operations and executive intelligence.
- **Agency-Managed (`agency_managed`)**: Full-service agency execution for SMEs and enterprises.
- **Hybrid (`hybrid`)**: Shared client + agency collaboration with scoped deliverables.
- **Self-Service (`self_service`)**: Multi-tenant SaaS workspaces with strict tenant isolation.
- **Publisher Network (`publisher`)**: Direct media owners supplying verified website, mobile app, CTV/video, and DOOH inventory.

## 2. Direct Publishers vs. Third-Party SSPs / Exchanges
- **First-Party Direct Publishers**: Onboard into `publisher_organizations`, register properties (`publisher_properties`), complete DNS TXT / HTML Meta / `ads.txt` / App Store bundle verification, define ad placements (`publisher_placements`), and serve via first-party JS ad tags or SDK slots.
- **Third-Party Supply Partners (`supply_partners`)**: External SSPs, ad exchanges, programmatic networks, video providers, and DOOH providers integrated via OpenRTB 2.5/2.6 or partner REST APIs under strict timeout (`timeout_ms`) and QPS (`qps_limit`) bounds.

## 3. Deterministic OpenRTB Bidding vs. AI Orchestration
- **AI Planning & Optimization (`server/aiOrchestrator.ts`)**: Used *before* launch (audience planning, media mix proposals, creative framing) and *after* delivery (pacing diagnostics, waste recommendations). All live launches remain approval-gated.
- **Deterministic Bidder Path (`/api/programmatic/openrtb/preflight`)**: Live auction bid decisions never invoke LLMs. Sub-millisecond rule checks enforce:
  1. Campaign `approved` / `delivering` state
  2. Positive remaining budget ceiling (`budget_ceiling_minor - spent_minor > 0`)
  3. Verified publisher/supply property & `ads.txt` authorization
  4. Geographic & format eligibility
  5. Bid CPM >= supply floor price

## 4. Invalid Traffic (IVT), Fraud & Brand Safety Controls
- Unverified domains/apps cannot serve billable ad inventory or release payouts.
- Duplicate clicks, anomalous IP/user-agent bursts, and mismatched placements are flagged prior to billable spend or publisher payable settlement.

## 5. Separated Multi-Currency Media Finance
- Supported currencies: `NGN`, `GHS`, `KES`, `ZAR`, `USD` stored as immutable integer minor units (`amount_minor`).
- Distinct currencies are never combined without an explicit conversion rate and timestamp.
- Separated ledger buckets:
  - `advertiser_wallet`: Escrowed advertiser media deposits & validated spend costs.
  - `publisher_payable`: Net publisher revenue share subject to verification & IVT clearance.
  - `platform_fee`: DSP SMART programmatic platform fees.
  - `saas_agency`: SaaS workspace subscriptions & agency retainers.
