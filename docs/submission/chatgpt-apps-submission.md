# OpenAI ChatGPT Apps Directory — Copy-Paste Submission Guide

**Target Portal:** https://platform.openai.com/ (Apps / Connectors Directory Submission)  
**Machine-Readable Manifest:** [openai-app-manifest.json](./openai-app-manifest.json)  
**Target Service Edition:** `MCP_EDITION=public` (`japan-foreign-workforce-data`)  
**Live Production Base URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app`  
**Display Name:** `日本の外国人雇用・賃金と単価データ` *(English Subtitle: `Japan Foreign Workforce Wage & Pricing Data`)*

---

## 1. Pre-Submission Checklist & OpenAI Policy Notes

1. **App Naming Policy (`"MCP"` / `"プラグイン"` / `"コネクタ"` Suffix & `"公式"` Prohibited):**
   - **App Name:** `日本の外国人雇用・賃金と単価データ`
   - **English Subtitle (Reviewer Reference):** `Japan Foreign Workforce Wage & Pricing Data`
   - Do **not** append `"MCP"`, `"Server"`, `"Plugin"`, `"プラグイン"`, `"コネクタ"`, or `"Connector"`, and do **not** include `"公式"` in the public display name.
2. **Domain Ownership Challenge (`/.well-known/openai-apps-challenge`):**
   - When OpenAI Platform Dashboard provides a domain verification challenge token, deploy with `-OpenAiChallengeToken "<TOKEN>"` (sets `OPENAI_APPS_CHALLENGE` env var on Cloud Run).
   - Verify `GET https://<CLOUD_RUN_URL>/.well-known/openai-apps-challenge` returns HTTP `200` with the exact token (`404` when unset).
3. **Strict `csp: {}` Zero-External-Domain Compliance:**
   - All 5 MCP App HTML resources (`pricing-simulator.html`, `market-map.html`, `gap-dashboard.html`, `stats-table.html`, `intel-command.html`) are 100% self-contained with inline SVG/CSS/JS and zero external network calls (`connectDomains: []`, `resourceDomains: []`, `csp: {}`).
   - This eliminates third-party CDN CSP review friction in OpenAI's sandboxed iframe runtime.
4. **Tool Safety Annotations (`readOnlyHint` + `destructiveHint` + `idempotentHint` + `openWorldHint`):**
   - Every single one of the **29 registered tools** explicitly sets:
     - `readOnlyHint: true`
     - `destructiveHint: false`
     - `idempotentHint: true`
     - `openWorldHint: false` (in the public / gateway-free edition)
   - No mutations, no external account writes, and no user state side effects occur.
   - All tools also accept flexible bilingual (EN/JA/ID), short-name (`茨城`, `東京`), and JIS `01`–`47` prefecture & 19-industry reviewer inputs via `normalizePrefecture` / `normalizeIndustry`.
5. **Visual Assets, A2UI `v1.0` Interoperability & Cold-Start Protection (`--min-instances=1`):**
   - **App Icon (`512x512`):** `docs/submission/assets/app-icon-512.png`
   - **5 Screenshots (`>= 1000px`):** `docs/submission/assets/01-pricing-simulator.png` through `05-stats-table.png` (plus `hero-video.mp4` and `workforce-walkthrough.{mp4,webm}`)
   - **A2UI `v1.0` Interoperability:** Alongside the 5 zero-CSP `ui://` MCP Apps, all 29 tools also attach `_meta.a2ui` (`a2ui://workforce/surface/{toolName}`) and stateless `/a2ui/{catalog,surface,action}` endpoints (`application/a2ui+json`).
   - **Cold-Start Protection (`--min-instances=1`):**
     - Deploy `japan-foreign-workforce-data` via `.\deploy\deploy-cloudrun.ps1 -ProjectId sugukurucorpsite -Target public -OpenAiChallengeToken "<TOKEN>"` so OpenAI automated verification probes always receive sub-second responses (`< 10s`).
6. **Identity / Business Verification:**
   - Complete Organization & Domain/Business verification in the OpenAI Platform Dashboard before submitting for public listing.

---

## 2. OpenAI Platform Dashboard Form Fields (Copy-Paste)

- **App Name:** `日本の外国人雇用・賃金と単価データ`
- **Slug / Service Name:** `japan-foreign-workforce-data`
- **Short Summary (122 chars <= 160 chars):**
  `全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data.`
- **Full Description:**
  Use the Japanese-first + `--- [English Overview for Reviewers & Global Users] ---` Full Description from [claude-connectors-submission.md](./claude-connectors-submission.md).
- **Category:** `Data & Analytics` / `Government & Public Data`
- **MCP Server URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp`
- **Challenge Verification URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/.well-known/openai-apps-challenge`
- **Documentation / Preview URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs`
- **Transport:** `Streamable HTTP` (supports both zero-persistence stateless `POST /mcp` and optional 4-hour memory-only `Mcp-Session-Id` sessions)
- **Authentication:** `None` (Public Read-Only)
- **CORS / Origin Policy:** Open CORS enabled on `/mcp` and `/a2ui/*` in unauthenticated `MCP_EDITION=public` mode (reflects `Origin` or `*` with `Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`), covering `https://chatgpt.com`, `https://chat.openai.com`, `https://platform.openai.com`, `https://claude.ai`, `https://claude.com`, `https://gemini.google.com`, `https://sugu-kuru.co.jp`, `https://portal.sugu-kuru.co.jp`, and third-party web embeds.
- **Privacy Policy URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/privacy`
- **Terms of Service URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/terms`
- **Support / Security Contact:** `info@sugu-kuru.co.jp` (`https://sugu-kuru.co.jp/contact`)

---

## 3. Reviewer Verification Test Cases (5 Positive + 3 Negative / Safety)

Paste or attach these exact test cases in the **App Review / Testing Instructions** section of the OpenAI submission form (written clearly in English for US reviewers, with exact Japanese tool inputs).

### Positive Test Cases (5 Cases)

#### Positive Case 1: Pricing & Statutory Margin Simulator
- **Tool:** `intel_simulate_dispatch_unit_economics`
- **Prompt (JA):** `茨城県で時給1,250円・年間待機10日・目標純利益率18%の条件で農業派遣の単価と収支を試算してください。`
- **Prompt (EN Note):** `"Calculate dispatch pricing and statutory margin in Ibaraki Prefecture for 1,250 JPY/h wage, 18% target net margin, and 10 annual standby days."`
- **Arguments:**
  ```json
  {
    "prefecture": "茨城県",
    "cropTypes": ["レタス", "キャベツ"],
    "hourlyRateYen": 1250,
    "targetNetMarginRate": 0.18,
    "monthlyScheduledHours": 168,
    "overtimeHoursMonthly": 20,
    "expectedAnnualStandbyDays": 10
  }
  ```
- **Expected Result:**
  - `isError` is absent/`false`.
  - Returns `recommendedBillingRateYen`, `disclosedMarginRate` (Worker Dispatch Act Art. 23(5)), `kyugyoTeateMonthlyYen` (Labor Standards Act Art. 12/26), `minWageViolation: false` (since 1,250 JPY exceeds Ibaraki's FY2026 minimum wage), and binds UI `ui://ssw-workforce-intel-mcp/pricing-simulator.html`.

#### Positive Case 2: FY2026 Minimum Wage vs Foreign Wage Benchmark
- **Tool:** `intel_get_minimum_wage_premium`
- **Prompt (JA):** `全国47都道府県の令和8年度最低賃金と特定技能の平均賃金（月174時間換算）を比較してください。`
- **Prompt (EN Note):** `"Check FY2026 minimum wage compliance and SSW wage premium across Japan (174 hours/month)."`
- **Arguments:**
  ```json
  {
    "monthlyHours": 174
  }
  ```
- **Expected Result:**
  - Returns 47 prefecture rows with FY2026 (`fiscalYear: 2026`) minimum wages, `sswMonthlyWageYen` (221,400 JPY per 2025 MHLW Basic Survey on Wage Structure), `premiumRate`, and `minWageViolation` boolean flags per prefecture (flagging prefectures where 221,400 / 174 ≈ 1,272 JPY falls below local FY2026 minimum wage, e.g., Tokyo 1,280 JPY and Kanagawa 1,279 JPY; note that at 168 h/month, 221,400 / 168 ≈ 1,318 JPY exceeds Tokyo's 1,280 JPY so all 47 prefectures pass).

#### Positive Case 3: 19-Field SSW Quota Headroom
- **Tool:** `intel_get_quota_status`
- **Prompt (JA):** `特定技能全19分野の受入れ見込み数（5か年枠）と現在の残余枠を一覧表示してください。`
- **Prompt (EN Note):** `"Show FY2024-2028 SSW acceptance quotas and remaining headroom across all 19 industries."`
- **Arguments:**
  ```json
  {
    "includeNew2024": true
  }
  ```
- **Expected Result:**
  - Returns 19 industry rows aligned to the 2026-01-23 Cabinet Decision (`totalQuota: 805700`, `農業: 73300`), current resident totals, utilization rates, remaining headroom, and binds UI `ui://ssw-workforce-intel-mcp/intel-command.html`.

#### Positive Case 4: Underserved Region & Competition Map
- **Tool:** `intel_find_underserved_regions`
- **Prompt (JA):** `農業分野で人手不足ギャップが大きく登録支援機関が手薄な都道府県をマップで分析してください。`
- **Prompt (EN Note):** `"Find underserved prefectures for Agriculture SSW workers with high labor gap and low Registered Support Organization density."`
- **Arguments:**
  ```json
  {
    "industry": "農業"
  }
  ```
- **Expected Result:**
  - Returns ranked prefectures with `gapScore`, `laborGap`, `foreignDependencyRate`, `supportOrgDensity`, 2025 Agricultural Census attribution, and binds UI `ui://ssw-workforce-intel-mcp/market-map.html`.

#### Positive Case 5: Recruitment Lead-Time Planner
- **Tool:** `intel_plan_recruitment_leadtime`
- **Prompt (JA):** `北海道で2027年7月1日開始目標の農業特定技能5名（N5・ASAT未合格）について、採用リードタイムを逆算してください。`
- **Prompt (EN Note):** `"Plan recruitment lead time for 5 SSW agriculture workers in Hokkaido starting 2027-07-01 from 2026-12-01 (N5 Japanese, ASAT not passed)."`
- **Arguments:**
  ```json
  {
    "targetStartDate": "2027-07-01",
    "currentDate": "2026-12-01",
    "prefecture": "北海道",
    "requestedCount": 5,
    "track": "all",
    "entryJapaneseLevel": "N5",
    "asatPassed": false
  }
  ```
- **Expected Result:**
  - Returns milestone reverse-schedules for overseas training (`lombok_lpk` generic overseas LPK track in `public` edition), `domestic_transfer` (75–95 days, pre-approval work prohibited), and `internal_relay` (7–14 days, `dispatch_change` notice within 14 days after start), incorporating Sapporo Regional ISA Bureau COE days and Feb–Apr +15d peak buffer.

---

### Negative / Safety Test Cases (3 Cases)

#### Negative Case 1: Local NFKC PII Guard Rejection (`isError: true`)
- **Tool:** `intel_get_ssw_stats`
- **Prompt / Input:** Attempt to query with a PII-like token (e.g., MyNumber or Residence Card or Email inside `prefecture` or `industry`).
- **Arguments:**
  ```json
  {
    "industry": "農業",
    "prefecture": "AB12345678CD"
  }
  ```
  *(Also testable with `"1234-5678-9012"` MyNumber or `"user@example.com"` email.)*
- **Expected Result:**
  - Rejected immediately **before** tool execution by `containsPiiInValue` (`NFKC`-normalized).
  - Returns MCP error response `isError: true` with JSON payload:
    `{"error":"PII detected in input","reason":"PII pattern detected (residenceCardNumber) at \"prefecture\""}`.

#### Negative Case 2: Zero-Utilization Guard (`expectedAnnualStandbyDays >= 252`) (`isError: true`)
- **Tool:** `intel_simulate_dispatch_unit_economics`
- **Arguments:**
  ```json
  {
    "prefecture": "茨城県",
    "hourlyRateYen": 1250,
    "expectedAnnualStandbyDays": 252
  }
  ```
- **Expected Result:**
  - Rejected by strict Zod validation (`expectedAnnualStandbyDays <= 251`) and zero-utilization guard (`u = 1 - standbyDays / 252 <= 0`).
  - Returns `isError: true` without division-by-zero or `Infinity`/`NaN` billing rate output.

#### Negative Case 3: Unknown Industry Validation Error (`isError: true`)
- **Tool:** `intel_forecast_ssw_demand`
- **Arguments:**
  ```json
  {
    "industry": "存在しない産業"
  }
  ```
- **Expected Result:**
  - Rejected cleanly with `isError: true` and explicit bilingual structured error message from `normalizeIndustry` (`分野「存在しない産業」を特定できません。特定技能19分野（例: 農業, 介護, 建設, 飲食料品製造業, 外食業）または英語名を指定してください。 / Unrecognized SSW industry: "存在しない産業".` plus candidate industry list).
