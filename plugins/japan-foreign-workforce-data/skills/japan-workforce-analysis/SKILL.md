---
name: japan-workforce-analysis
description: >-
  Analyze Japan's Specified Skilled Worker (SSW) labor market, FY2026 regional
  minimum wage compliance across all 47 prefectures, 19-field quotas,
  agricultural output, seasonal relay schedules, recruitment lead times,
  employer subsidies, and statutory dispatch pricing via 29 read-only MCP tools,
  5 zero-CSP MCP Apps, and A2UI v1.0 surfaces.
---

# Japan Foreign Workforce Wage & Pricing Data

Use the `japan-foreign-workforce-data` remote Streamable HTTP MCP server (`29` read-only tools, `5` zero-CSP `ui://` MCP Apps, and A2UI `v1.0` `a2ui://workforce/*` resources) to answer questions on Japanese foreign workforce demographics, regional labor gaps, FY2026 minimum wage compliance, and dispatch unit economics.

## Tool Capabilities (29 Read-Only Tools)

All prefecture and 19 SSW industry inputs accept Japanese full names, suffix-omitted short names (e.g., `茨城`, `東京`), English names (e.g., `Ibaraki`, `Agriculture`, `Caregiving`), or JIS prefecture codes (`01`–`47`).

1. **Demographics, Quotas & Regional Gap**:
   - `intel_get_ssw_stats` (`industry` optional; returns/aggregates all 19 fields when omitted), `intel_get_quota_status` (Jan 23, 2026 Cabinet Decision: 19 fields / 805,700 total / Agriculture 73,300), `intel_get_industry_growth`
   - `intel_get_regional_dashboard` (`industry` optional, aggregates all 19 fields when omitted; includes 2025 MAFF Agricultural Census), `intel_compare_prefectures`, `intel_compare_kyushu_prefectures`
   - `intel_find_underserved_regions`, `intel_recommend_target_regions`, `intel_forecast_ssw_demand`
   - `intel_get_indonesian_supply` (ISA 2026-06-30 share, JFT-Basic, NCA ASAT benchmarks), `intel_get_sending_org_capacity` (KP2MI / SISKOP2MI official approved capacity)
2. **Competitive Landscape & Branch Scoring**:
   - `intel_get_competition_density`, `intel_find_branch_candidates`, `intel_find_branch_candidates_v2`, `intel_competitor_intel`
3. **Wages, FY2026 Minimum Wage Compliance, Output & Subsidies**:
   - `intel_get_wage_by_visa_status` (MHLW Basic Survey through 2025, SSW 221,400 JPY), `intel_get_wage_by_industry` (maps all 19 SSW fields to JSIC categories or SSW national benchmark), `intel_get_wage_by_industry_tenure` (falls back to all-industry tenure curve when industry cross-tab is absent)
   - `intel_get_agricultural_output` (2024 confirmed MAFF output), `intel_get_minimum_wage_premium` (FY2026 prefectural minimum wages & `minWageViolation` flags)
   - `intel_find_subsidies_for_employer`, `intel_find_business_opportunities` (synthesizes FY2026 MAFF/MHLW opportunities even without live gateway), `intel_get_decision_brief`, `intel_validate_hypothesis`, `intel_generate_insight_article`
4. **Operational Simulators & Planning**:
   - `intel_simulate_dispatch_unit_economics`: Monthly unit economics (`D_work = 252`), Labor Standards Act Art. 12/26 `kyugyoTeateMonthlyYen`, Worker Dispatch Act Art. 23(5) `disclosedMarginRate`, target net-margin billing rate `B*`, FY2026 `minWageViolation`, 労使協定方式 notice, and client ROI.
   - `intel_generate_sales_pitch_pack`, `intel_optimize_dispatch_relay` (12-month seasonal matrix + `dispatch_change` 14-day filing), `intel_plan_recruitment_leadtime` (overseas LPK vs domestic transfer vs internal relay + regional ISA COE days).

## Interactive UIs (MCP Apps & A2UI v1.0)

- **5 Zero-CSP MCP Apps (`ui://ssw-workforce-intel-mcp/*.html`)**: Pricing Simulator, 47-Prefecture Market Map, Gap Dashboard, Stats Table, and Strategy Command Dashboard.
- **A2UI `v1.0` (`a2ui://workforce/catalog`, `a2ui://workforce/surface/{toolName}`)**: Declarative `application/a2ui+json` templates and `updateDataModel` patches across all 29 tools.

## Guardrails & Usage Rules

- **Strict Zero-PII**: Never pass personal names, passport numbers, residence card numbers, MyNumber, Indonesian NIK, phone numbers, or email addresses into any tool call; tools reject PII inputs with `isError: true`. Aggregate to prefecture, municipality, crop types, headcount, and wage numbers first.
- **Transparent Degraded Mode**: Bundled 2026 official datasets run directly without false-alarm degradation; when `degraded: true` appears (e.g., optional live J-Grants/Corporate Number/e-Stat gateways unconfigured or prefecture-level historical series unavailable), always inform the user of `degradedReasons`.
- **Statutory Disclaimers**: Preserve `minWageViolation` alerts, 労使協定方式 notices, `dispatch_change` (+14 days) reminders, and the 社会保険労務士法 / 行政書士法 disclaimer on subsidy tools.
- **Official Attributions**: Cite e-Stat, ISA (2026-06-30 / Sep 2026), MAFF (2025 Agri Census / 2024 Output), MHLW (FY2026 Minimum Wages / 2025 Wage Survey), JPF (JFT-Basic), NCA (ASAT), and KP2MI/SISKOP2MI.
