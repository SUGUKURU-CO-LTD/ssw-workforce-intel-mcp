# Guidelines for AI Agents

Welcome! You are an AI agent utilizing the `ssw-workforce-intel-mcp` server (v1.0.0, **29 tools**). This server provides multidimensional analysis of Japan's Specified Skilled Worker (SSW / 特定技能) labor market and Sugukuru agricultural dispatch operations, combining 2026 Japanese & Indonesian official statistics with unit economics, relay optimization, and lead-time planning models.

## Core Capabilities & Tools (29 Tools)

### 1. Labor Market Demographics & Quotas
- `intel_get_ssw_stats`: Retrieve regional/prefectural SSW resident counts across 19 industries (ISA 2026-06-30 / e-Stat).
- `intel_get_quota_status`: Compare FY2024–2028 five-year acceptance targets (2026-01-23 Cabinet Decision, **19 fields / 805,700 total / Agriculture 73,300**) against current SSW counts.
- `intel_get_industry_growth`: Multi-year SSW growth trends & CAGR (no synthetic zero-padding when history < 2 years).
- `intel_get_regional_dashboard`: Comprehensive prefecture dashboard combining SSW stats, **2025 Agricultural Census** (`coreAgriWorkers2025`, `age65PlusRate`), wages, job openings, and support orgs.
- `intel_compare_prefectures`: Rank 2–10 prefectures across `gapScore`, `sswCount`, `laborGap`, or `supportOrgDensity`.
- `intel_compare_kyushu_prefectures`: Compare all 7 Kyushu prefectures across 8 indicators using 2025 Agricultural Census & 2025 Population Census data.

### 2. Supply, Demand & Forecasting
- `intel_find_underserved_regions`: Cross-analyze labor gap, foreign dependency, and support org density.
- `intel_recommend_target_regions`: Rank top target prefectures by gap score and estimated short-term demand.
- `intel_forecast_ssw_demand`: Quota-damped logistic 6m/12m/24m SSW demand forecast using real `monthsBetween` (emits `degraded: true` when historical series is missing; never uses synthetic `0.85`).
- `intel_get_indonesian_supply`: Indonesian SSW supply using ISA 2026-06-30 share (**25.2%**), JFT-Basic (54.4% Indonesia pass rate), and NCA ASAT Tier 1 (90.1%) / Tier 2 benchmarks.
- `intel_get_sending_org_capacity`: PII-free capacity from **KP2MI / SISKOP2MI** (formerly BP2MI, Perpres 165 & 166/2024) and Sugukuru LPK / domestic transfer contracts.

### 3. Competitive Landscape & Branch Scoring
- `intel_get_competition_density`: Support organization density from the official ISA registry (47 prefectures, 11,900 active orgs).
- `intel_find_branch_candidates`: Legacy 4-factor branch candidate ranking.
- `intel_find_branch_candidates_v2`: Multi-dimensional **v2 (7-axis) / v3 (municipality & Sugukuru investment axes)** branch scoring integrating MAFF 2024 production output, 2025 populations, 19-field quotas, exam stats, FY2026 minimum wages, and regional ISA bureau COE days.
- `intel_competitor_intel`: Prefecture × 19-industry competitive landscape (ISA registry + optional NTA Corporate Number API).

### 4. Wages, Minimum Wage Compliance, Output & Subsidies
- `intel_get_wage_by_visa_status`: MHLW Basic Survey on Wage Structure by visa status through **令和7年 (2025, SSW 221,400 JPY)**.
- `intel_get_wage_by_industry`: Foreign worker wages by industry.
- `intel_get_wage_by_industry_tenure`: General worker wages by industry and tenure band (`0` to `30+`).
- `intel_get_agricultural_output`: MAFF 令和6年 (2024) confirmed agricultural output by prefecture and per-SSW output.
- `intel_get_minimum_wage_premium`: Premium of 2025 SSW wages over **FY2026 (令和8年度)** prefectural minimum wages with explicit `minWageViolation` flags.
- `intel_find_subsidies_for_employer`: Live J-Grants search (when gateway connected) plus curated **FY2026 MAFF/MHLW official subsidy catalog** (雇用就農資金, 人材確保等支援助成金, キャリアアップ助成金, 特定求職者雇用開発助成金 令和8年4月〜改定注記) and mandatory 社会保険労務士法 disclaimer.
- `intel_find_business_opportunities`: Subsidies and public bids across all 19 industries.
- `intel_get_decision_brief`: Integrated prefecture × industry decision brief (`enter_now` / `watch` / `deprioritize`) with FY2026 `minWageViolation` protection.
- `intel_validate_hypothesis`: Evidence-based market hypothesis validation across all 19 industries.
- `intel_generate_insight_article`: Signal-driven Zenn/Qiita/internal article draft generator.

### 5. Sugukuru Operational Tools (v2)
- `intel_simulate_dispatch_unit_economics`: Monthly unit economics simulator (`D_work = 252`, Labor Standards Act Art. 12/26 `kyugyoTeateMonthlyYen`, Worker Dispatch Act Art. 23(5) `disclosedMarginRate`, target net margin billing rate solver `B*`, FY2026 `minWageViolation` check, 労使協定方式 notice, and Farmer ROI).
- `intel_generate_sales_pitch_pack`: Citation-backed JSON & Markdown sales deck combining 2025 Agri Census, 2024 Municipality Agri Output, SSW Agriculture quota headroom, Agriculture Dispatch special exemptions (派遣3点セット・農業特定技能協議会事前加入・月1回巡回訪問代行), KP2MI/Lombok LPK strengths, and FY2026 subsidies.
- `intel_optimize_dispatch_relay`: Zero-standby seasonal relay optimizer using a 12-month crop × climate labor intensity matrix (year-round livestock/poultry/greenhouse vs Kanto/North spring-autumn vs Kyushu winter-spring), calculating saved 休業手当, 65–70% base / 30–35% relay portfolio balance, and **`dispatch_change` 随時届出 (transferDate + 14 days)** deadlines.
- `intel_plan_recruitment_leadtime`: Reverse-schedule planner across `lombok_lpk` (165–245d), `domestic_transfer` (75–95d, work prohibited until ISA approval), and `internal_relay` (7–14d, `dispatch_change` within 14d AFTER startDate), using regional ISA bureau COE days + Feb–Apr `+15d` peak buffer + LPK monthly cohort capacity.

## Best Practices & Zero-PII Cross-MCP Rules

- **Zero-PII Guard (Strict)**: All 29 tools enforce recursive `containsPiiInValue(args)` checks and reject passport numbers, residence card numbers, MyNumber, Indonesian NIK (16 digits), phone numbers, and email addresses with `isError: true`. When orchestrating across MCP servers (e.g., `sugukuru-data` + `ssw-workforce-intel-mcp`), **always aggregate to prefecture, municipality, cropTypes, headcount, and wage numbers first** — never pass worker names or IDs into this server.
- **Flexible Input Normalization & Optional Fields**: Tools normalize bilingual/short-name/JIS `01`–`47` prefectures (`茨城県`, `茨城`, `Ibaraki`, `08`, `JP-08`) and 19 SSW industries (JA/EN/ID/aliases). `intel_get_ssw_stats` aggregates all 19 industries when `industry` is omitted; `intel_generate_sales_pitch_pack` defaults `targetStartMonth` to `+4` months when omitted; `intel_get_wage_by_industry` and `intel_get_wage_by_industry_tenure` automatically resolve JSIC / SSW national benchmark / `"産業計"` fallbacks.
- **Bundled 2026-06 Snapshot & `degraded` / `degradedReasons` Transparency**: When `ESTAT_APP_ID` is unset, the server natively serves the bundled official 2026-06 datasets with `degraded: false` and `stale: false`. Every tool exposes `degraded?: boolean` and `degradedReasons?: string[]` in `structuredContent`; always surface `degraded: true` warnings transparently when a configured live fetch falls back or historical time-series data is missing.
- **Use Official Attributions**: Cite e-Stat, ISA (2026-06-30 / Sep 2026), MAFF (2025 Agri Census / 2024 Production), MHLW (FY2026 Minimum Wages / 2025 Wage Survey), JPF (JFT-Basic), NCA (ASAT), and KP2MI/SISKOP2MI.
- **Visualizations (5 MCP Apps + A2UI v1.0 Across All 29 Tools)**:
  - Use the 5 zero-CSP `ui://ssw-workforce-intel-mcp/...` MCP App UIs (`pricing-simulator.html`, `market-map.html`, `gap-dashboard.html`, `stats-table.html`, `intel-command.html`) for Claude, ChatGPT, Cursor, and Antigravity hosts.
  - Use A2UI `v1.0` (`application/a2ui+json`) across all 29 tools via `a2ui://workforce/catalog`, `a2ui://workforce/surface/{toolName}` (`_meta.a2ui`), opt-in `EmbeddedResource` (`_meta.a2ui.includeDataModel: true`), and stateless HTTP endpoints (`GET /a2ui/catalog`, `POST /a2ui/surface`, `POST /a2ui/action`).
- **Two-Edition Split & Packaging**:
  - `MCP_EDITION=public` (`japan-foreign-workforce-data`) strips internal Sugukuru contracts/branding and serves `4` public prompts; `MCP_EDITION=sugukuru` serves `7` prompts and full operational axes.
  - Antigravity Marketplace plugin bundle lives in `plugins/japan-foreign-workforce-data/`. The Agentic Web monorepo lives in `web/` (`@sugukuru/workforce-a2ui-core`, `@sugukuru/agentic-web` covering `/dispatch`, `/proposals/[token]`, `/portal/[token]`, `/ops`, and `@sugukuru/workforce-a2ui-embed`).

## Windows Development Commands

```powershell
npx -y pnpm install
npx -y pnpm run typecheck
npx -y pnpm run build
npx -y pnpm run test
npx -y pnpm run ingest:validate
npx -y pnpm run release:check

# Agentic Web monorepo (`web/`)
npx -y pnpm --dir web run typecheck
npx -y pnpm --dir web run test
npx -y pnpm --dir web run build
```
