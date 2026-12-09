# SSW Workforce Intelligence MCP Server

> **Quick-Connect (10 Seconds, Zero API Key / Zero PII)**
> - **Remote Streamable HTTP (`public` edition):** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp`
> - **Claude / ChatGPT Custom Connector:** Select **Streamable HTTP**, Auth **None**, paste the `/mcp` URL above.
> - **Hero Video & Interactive Docs:** [Product Demo Video (1920×1080 MP4)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/hero-video.mp4) · [Interactive Docs (`/docs`)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs) · [Claude Code Guide (`/docs/claude-code`)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-code) · [Claude API Guide (`/docs/claude-api`)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-api)
> - **Claude Code CLI & Plugin Marketplace:**
>   ```bash
>   claude mcp add --transport http japan-foreign-workforce-data https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp
>   # Or install as a Claude Code Plugin:
>   claude plugin marketplace add SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
>   claude plugin install japan-foreign-workforce-data@sugukuru-workforce-plugins
>   ```
> - **Claude API (Messages API MCP Connector, `mcp-client-2025-11-20`):**
>   ```json
>   {
>     "mcp_servers": [
>       {
>         "type": "url",
>         "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
>         "name": "japan-foreign-workforce-data"
>       }
>     ],
>     "tools": [{ "type": "mcp_toolset", "mcp_server_name": "japan-foreign-workforce-data" }]
>   }
>   ```
> - **Cursor (`.cursor/mcp.json`):**
>   ```json
>   {
>     "mcpServers": {
>       "japan-foreign-workforce-data": {
>         "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"
>       }
>     }
>   }
>   ```
> - **VS Code / GitHub Copilot (`.vscode/mcp.json`):**
>   ```json
>   {
>     "servers": {
>       "japan-foreign-workforce-data": {
>         "type": "http",
>         "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"
>       }
>     }
>   }
>   ```
> - **Antigravity (`mcp_config.json`):** Use `"serverUrl": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"` (bundled in [plugins/japan-foreign-workforce-data/mcp_config.json](plugins/japan-foreign-workforce-data/mcp_config.json)).
> - **Local stdio (`npx`, zero local clone needed):**
>   ```json
>   {
>     "mcpServers": {
>       "japan-foreign-workforce-data": {
>         "command": "npx",
>         "args": ["-y", "@sugukuru/ssw-workforce-intel-mcp"]
>       }
>     }
>   }
>   ```
>   Or via `mcp-remote` bridge to the Cloud Run endpoint, or local clone (`node /path/to/ssw-workforce-intel-mcp/dist/cli.js`):
>   ```json
>   {
>     "mcpServers": {
>       "japan-foreign-workforce-data": {
>         "command": "npx",
>         "args": ["-y", "mcp-remote", "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"]
>       }
>     }
>   }
>   ```
> - **Try These 3 Prompts Right Away:**
>   1. *「茨城県・北海道・熊本県で農業の特定技能受入余地と最新の人手不足ギャップを比較してください」*
>   2. *「時給1,250円・目標利益率18%・年間待機10日で茨城県の派遣単価と令和8年度最低賃金違反リスクを試算してください」*
>   3. *「特定技能19分野の受入枠進捗と2026年の新規追加分野を一覧表示してください」*

A Model Context Protocol (MCP) server providing comprehensive workforce market intelligence and operational planning for Specified Skilled Workers (SSW / 特定技能) in Japan — updated with **2026 official datasets** (ISA 2026-06-30, Cabinet Decision 2026-01-23 19 fields, MAFF 2025 Agricultural Census & 2024 Production Stats, MHLW FY2026 Minimum Wages & 2025 Wage Survey, ISA Sep 2026 COE Processing Times, JFT-Basic/ASAT, and KP2MI/SISKOP2MI).

[日本語](#日本語) | [English](#english) | [Bahasa Indonesia](#bahasa-indonesia)

---

## English

### Features
- **29 Unconditionally Registered MCP Tools** (wrapped via unified `registerStandardTool` with `title`, `inputSchema`, `outputSchema`, `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` in public/gateway-free mode, Zod validation, and recursive NFKC Zero-PII guard).
- **Flexible Input Normalization & Intelligent Fallbacks**:
  - **Bilingual / Short-Name / JIS `01`–`47` Normalization**: Accepts full Japanese names (`茨城県`, `東京都`), suffix-omitted names (`茨城`, `東京`), English/romaji (`Ibaraki`, `Tokyo`, `Ibaraki Prefecture`), JIS codes (`08`, `13`, `JP-08`), and bilingual/aliased 19-industry names (`農業`, `Agriculture`, `Pertanian`, `飲食料品製造業`, `Food manufacturing`).
  - **Optional `industry` / `targetStartMonth`**: Tools like `intel_get_ssw_stats` aggregate all 19 industries when `industry` is omitted; `intel_generate_sales_pitch_pack` defaults `targetStartMonth` to `+4` months when omitted.
  - **JSIC / SSW Wage Fallbacks**: `intel_get_wage_by_industry` maps SSW 19 fields to JSIC major categories or the SSW national benchmark; `intel_get_wage_by_industry_tenure` falls back to the national `"産業計"` (all-industries) tenure curve when an industry-specific cross-tab is unbundled.
  - **Public KP2MI Capacity Aggregation & Gateway-Free FY2026 Subsidies**: In `public` mode, `intel_get_sending_org_capacity` aggregates public KP2MI/SISKOP2MI sending-org capacity without proprietary contracts; `intel_find_subsidies_for_employer` synthesizes the curated FY2026 MAFF/MHLW official subsidy catalog even without `PUBLIC_MCP_JP_GATEWAY_URL`.
- **2026 Official Data Foundation**:
  - **ISA (2026-06-30)**: 444,256 total SSW residents (SSW1: 425,961, SSW2: 18,295; Agriculture SSW1: 44,050; Indonesia share: 25.2%).
  - **Cabinet Decision (2026-01-23)**: FY2024–2028 cap across **19 fields / 805,700 total** (Agriculture: 73,300; new 2026 fields: 物流倉庫, リネンサプライ, 資源循環).
  - **MAFF 2025 Agricultural Census & 2024 Output**: 1,036,228 core farmers (-24.0%, avg age 67.7, 65+ ratio 69.6%) + 47-prefecture & 29-municipality output hubs.
  - **MHLW FY2026 Minimum Wages & 2025 Wage Survey**: 47 prefectures (national weighted avg 1,177 JPY/h) + 令和7年 SSW scheduled monthly wage (221,400 JPY).
  - **ISA Registry & COE Processing Times**: 11,900 active registered support orgs + regional bureau COE/change averages & Feb–Apr `+15d` peak buffer.
- **Sugukuru Operational Suite (4 v2 Tools)**:
  - `intel_simulate_dispatch_unit_economics`: Unit economics, 休業手当 (Labor Standards Act Art. 12/26), Worker Dispatch Act Art. 23(5) disclosed margin, billing rate solver `B*`, FY2026 minimum wage compliance, and Farmer ROI.
  - `intel_generate_sales_pitch_pack`: Citation-backed JSON & Markdown sales pitch deck for farm owners, agri corps, and JA unions.
  - `intel_optimize_dispatch_relay`: 12-month crop × climate relay optimizer, saved 休業手当 estimator, 65–70% base / 30–35% relay portfolio balance, and `dispatch_change` 14-day filing deadlines.
  - `intel_plan_recruitment_leadtime`: Reverse-schedule planner across `lombok_lpk` (165–245d), `domestic_transfer` (75–95d, work prohibited before approval), and `internal_relay` (7–14d, `dispatch_change` within 14d after startDate).
- **Zero-PII Cross-MCP Prompts (7 in `sugukuru` / 4 in `public`)**: `workforce_briefing`, `recruitment_strategy`, `compare_industries`, `service_pricing_benchmark` (all editions), plus `weekly_sales_pipeline_review`, `zero_standby_relay_ops`, and `executive_branch_and_lpk_review` (`sugukuru` edition only).
- **Interactive MCP App UIs (5 Zero-CSP `ui://` Views)**: `pricing-simulator.html`, `market-map.html`, `gap-dashboard.html`, `stats-table.html`, and `intel-command.html`.
- **A2UI `v1.0` (`application/a2ui+json`) Across All 29 Tools**:
  - MCP resources `a2ui://workforce/catalog` and `a2ui://workforce/surface/{toolName}` (`_meta.a2ui` on all 29 tools, opt-in `EmbeddedResource`).
  - Stateless 1-RTT HTTP endpoints: `GET /a2ui/catalog`, `POST /a2ui/surface` (JSON / SSE / JSONL), `POST /a2ui/action`, plus `GET /.well-known/mcp.json` (`Access-Control-Allow-Origin: *`).
- **Stateless & Ephemeral Streamable HTTP (`POST /mcp`) + Open Public CORS**:
  - `POST /mcp` supports both zero-persistence stateless single-request calls and optional 4-hour idle-TTL in-memory `Mcp-Session-Id` sessions (`DELETE /mcp` closes immediately).
  - Unauthenticated `MCP_EDITION=public` enables open CORS on `/mcp` and `/a2ui/*` (reflecting `Origin` or `*` with `Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`) so third-party `<sugukuru-workforce-surface>` embeds and browser hosts work cleanly; `sugukuru` or Bearer-authenticated mode enforces strict `ALLOWED_ORIGINS` allowlisting (`403 forbidden_origin`).
- **Dual-Edition Architecture**:
  - `MCP_EDITION=public` (`japan-foreign-workforce-data`): Public read-only edition live at `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app` (zero internal company/contract data).
  - `MCP_EDITION=sugukuru` (`ssw-workforce-intel-mcp`): Full operational edition with Bearer/IAM auth, Lombok LPK cohort capacity, and v3 investment axes.
- **Agentic Web Monorepo (`web/`)**:
  - `@sugukuru/workforce-a2ui-core` (shared `@a2ui/web_core@0.17.0` runtime, Mode 1/2 client, NFKC Zero-PII guard, WebMCP `document.modelContext` bridge)
  - `@sugukuru/agentic-web` (Next.js 15 App Router: Surface A public agricultural dispatch LP at `/dispatch` with WebMCP `<form toolname>`, Surface B B2B Live Proposal Room at `/proposals/[token]`, Surface C Client Onboarding & Active Ops Portal at `/portal/[token]`, Surface D Internal Zero-PII Aggregation Airlock Cockpit at `/ops`, `@a2ui/react@0.17.0`, Zero-PII BFF, Zone 1 isolated `/api/leads`)
  - `@sugukuru/workforce-a2ui-embed` (1-tag `@a2ui/lit@0.17.0` `<sugukuru-workforce-surface>` standalone ESM bundle)
- **Marketplace & Directory Packaging**:
  - Official Antigravity plugin bundle under [plugins/japan-foreign-workforce-data/](plugins/japan-foreign-workforce-data/plugin.json), plus submission guides for [Claude Connectors](docs/submission/claude-connectors-submission.md), [OpenAI ChatGPT Apps](docs/submission/chatgpt-apps-submission.md), [Antigravity Marketplace](docs/submission/antigravity-marketplace-submission.md), and the [Submission Checklist](docs/submission/assets_checklist.md).

### All 29 Tools

| Category | Tools |
|---|---|
| Demographics & Quotas | `intel_get_ssw_stats`, `intel_get_quota_status`, `intel_get_industry_growth`, `intel_get_regional_dashboard`, `intel_compare_prefectures`, `intel_compare_kyushu_prefectures` |
| Supply & Demand | `intel_find_underserved_regions`, `intel_recommend_target_regions`, `intel_forecast_ssw_demand`, `intel_get_indonesian_supply`, `intel_get_sending_org_capacity` |
| Competition & Branch Scoring | `intel_get_competition_density`, `intel_find_branch_candidates`, `intel_find_branch_candidates_v2`, `intel_competitor_intel` |
| Wages, Output & Subsidies | `intel_get_wage_by_visa_status`, `intel_get_wage_by_industry`, `intel_get_wage_by_industry_tenure`, `intel_get_agricultural_output`, `intel_get_minimum_wage_premium`, `intel_find_subsidies_for_employer`, `intel_find_business_opportunities`, `intel_get_decision_brief`, `intel_validate_hypothesis`, `intel_generate_insight_article` |
| Sugukuru Operations (v2) | `intel_simulate_dispatch_unit_economics`, `intel_generate_sales_pitch_pack`, `intel_optimize_dispatch_relay`, `intel_plan_recruitment_leadtime` |

### Quick Start (Windows PowerShell & macOS/Linux)
```powershell
# Install dependencies
npx -y pnpm install

# Validate 16 bundled official datasets
npx -y pnpm run ingest:validate

# Typecheck & test (35 test files, 340 tests)
npx -y pnpm run typecheck
npx -y pnpm run test

# Build & start Hono server (port 8081)
npx -y pnpm run build
npx -y pnpm run start

# Verify public release compliance (123 checks)
npx -y pnpm run release:check

# Optional: Agentic Web monorepo (`web/`)
npx -y pnpm --dir web install
npx -y pnpm --dir web run typecheck
npx -y pnpm --dir web run test
npx -y pnpm --dir web run build
```

### Zero-PII Cross-MCP Usage
When combining internal CRM/ATS/ERP MCPs (e.g., `sugukuru-data`) with `ssw-workforce-intel-mcp`:
- **Never** pass personal names, passport numbers, residence card IDs, MyNumber, 16-digit Indonesian NIK, phone numbers, or email addresses.
- Aggregate internal records into anonymous counts (`standbyHeadcount`, `activeSiteCohorts[].staffCount`, `openDealDemands[].requestedCount`, `prefecture`, `municipality`, `cropTypes`, `hourlyRateYen`).
- All 29 tools enforce recursive `containsPiiInValue()` inspection and reject PII inputs with `isError: true`.

### Environment Variables
- `MCP_EDITION`: `"sugukuru"` (default) or `"public"` (`japan-foreign-workforce-data` read-only directory edition).
- `ESTAT_APP_ID`: e-Stat API Application ID (optional; when unset, serves bundled official 2026-06 CSV/JSON snapshots natively with `degraded: false` and `stale: false` — `degraded: true` only triggers if a configured live API fetch fails or specific historical series are missing).
- `PUBLIC_MCP_JP_GATEWAY_URL`: Optional gateway URL for J-Grants / JP Bids / NTA Corporate Number API (when unset, `intel_find_subsidies_for_employer` still returns the curated FY2026 MAFF/MHLW subsidy catalog).
- `PORT`: Server port (default: `8081`).
- `INTEL_MCP_BEARER_TOKEN`: Optional Bearer token for `/mcp` and `/a2ui/*` HTTP endpoints.
- `ALLOWED_ORIGINS`: Comma-separated allowed CORS origins enforced in `sugukuru` or Bearer-authenticated mode (default allowlist includes `claude.ai`, `claude.com`, `chatgpt.com`, `chat.openai.com`, `platform.openai.com`, `gemini.google.com`, `sugu-kuru.co.jp`, `portal.sugu-kuru.co.jp`, and `localhost` / `127.0.0.1`). In unauthenticated `MCP_EDITION=public` mode, `/mcp` and `/a2ui/*` allow open CORS.
- `OPENAI_APPS_CHALLENGE`: Optional challenge token served at `GET /.well-known/openai-apps-challenge`.
- `SLACK_WEBHOOK_URL`: Optional Slack webhook for fetch-failure alerts.

---

## 日本語

日本の特定技能（SSW）労働市場分析およびスグクル農業派遣オペレーションを支援する Model Context Protocol (MCP) サーバー（**全29ツール・2026年最新公式統計対応**）です。

### 10秒クイック接続（APIキー不要・登録不要）

- **リモート Streamable HTTP（`public` 版）:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp`
- **Claude / ChatGPT カスタムコネクタ:** 通信方式に **Streamable HTTP**、認証に **なし（None）** を選択し、上記 `/mcp` URL を貼り付けてください。
- **紹介動画 ＆ ドキュメント:** [製品デモ動画 (1920×1080 MP4)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/hero-video.mp4) · [接続ガイド (`/docs`)](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs) · [Claude Code ガイド](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-code) · [Claude API ガイド](https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-api)
- **Claude Code CLI & Plugin Marketplace:**
  ```bash
  claude mcp add --transport http japan-foreign-workforce-data https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp
  # またはプラグインとして導入:
  claude plugin marketplace add SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
  claude plugin install japan-foreign-workforce-data@sugukuru-workforce-plugins
  ```
- **Claude API（Messages API MCP Connector, `mcp-client-2025-11-20`）:**
  ```json
  {
    "mcp_servers": [
      {
        "type": "url",
        "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
        "name": "japan-foreign-workforce-data"
      }
    ],
    "tools": [{ "type": "mcp_toolset", "mcp_server_name": "japan-foreign-workforce-data" }]
  }
  ```
- **Cursor (`.cursor/mcp.json`):**
  ```json
  {
    "mcpServers": {
      "japan-foreign-workforce-data": {
        "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"
      }
    }
  }
  ```
- **VS Code / GitHub Copilot (`.vscode/mcp.json`):**
  ```json
  {
    "servers": {
      "japan-foreign-workforce-data": {
        "type": "http",
        "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"
      }
    }
  }
  ```
- **Antigravity (`mcp_config.json`):** `"serverUrl": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"` を指定します（[plugins/japan-foreign-workforce-data/mcp_config.json](plugins/japan-foreign-workforce-data/mcp_config.json) に同梱）。
- **ローカル stdio（`npx` — クローン不要で即実行）:**
  ```json
  {
    "mcpServers": {
      "japan-foreign-workforce-data": {
        "command": "npx",
        "args": ["-y", "@sugukuru/ssw-workforce-intel-mcp"]
      }
    }
  }
  ```
  または `mcp-remote` 経由でのリモートブリッジ接続・ローカルビルド（`node /path/to/ssw-workforce-intel-mcp/dist/cli.js`）にも対応：
  ```json
  {
    "mcpServers": {
      "japan-foreign-workforce-data": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"]
      }
    }
  }
  ```
- **まず試せる質問例（3選）:**
  1. *「茨城県・北海道・熊本県で農業の特定技能受入余地と最新の人手不足ギャップを比較してください」*
  2. *「時給1,250円・目標利益率18%・年間待機10日で茨城県の派遣単価と令和8年度最低賃金違反リスクを試算してください」*
  3. *「特定技能19分野の受入枠進捗と2026年の新規追加分野を一覧表示してください」*

### 主な特長
- **2026年最新公式データ統合**:
  - **出入国在留管理庁（2026年6月末）**: 特定技能合計 444,256人（1号 425,961人・2号 18,295人、農業1号 44,050人、インドネシア比率 25.2%）。
  - **令和8年1月23日閣議決定**: 令和6〜10年度 **19分野・合計805,700人枠**（農業 73,300人、新設: 物流倉庫・リネンサプライ・資源循環）。
  - **農林水産省 2025年農林業センサス & 令和6年農業産出額**: 基幹的農業従事者 1,036,228人（-24.0%・平均67.7歳・65歳以上69.6%）＋47都道府県・主要市町村別産出額。
  - **厚生労働省 令和8年度（FY2026）地域別最低賃金 & 令和7年賃金構造基本統計調査**: 全国加重平均1,177円＋特定技能月給 221,400円。
  - **入管庁 審査処理期間（2026年9月）・登録支援機関登録簿（11,900機関）・KP2MI / JFT-Basic / ASAT 公式試験結果**。
- **スグクル実務直結 4 新ツール**:
  1. `intel_simulate_dispatch_unit_economics`: 稼働率・労基法休業手当・派遣法第23条第5項マージン率・目標利益率請求単価 B*・最賃遵守・農家ROIを一括試算。
  2. `intel_generate_sales_pitch_pack`: 2025センサス・市町村産出額・農業派遣特例（3点セット/協議会/月1回巡回代行）・KP2MIロンボク・FY2026補助金（社労士法注記付）入りの提案JSON & Markdownデッキ生成。
  3. `intel_optimize_dispatch_relay`: 通年型65–70%×季節型30–35%の12か月労働強度マトリクスで待機ゼロ化リレーと `dispatch_change`（異動日から14日以内随時届出）を算出。
  4. `intel_plan_recruitment_leadtime`: ロンボクLPK（165〜245日）・国内転職（75〜95日・許可前就労不可）・社内リレー（7〜14日・開始後14日以内届出）を地方入管局COE日数＋2〜4月+15日バッファで逆算。
- **柔軟な入力正規化・フォールバック・通信互換性**:
  - **日英・インドネシア語・略称・JISコード `01`〜`47` 対応**: `茨城県` / `茨城` / `Ibaraki` / `08` / `JP-08` や特定技能19分野の日英・略称入力を自動正規化。`intel_get_ssw_stats` の `industry` 省略時は全19分野を集計、`intel_generate_sales_pitch_pack` の `targetStartMonth` 省略時は 4か月先を自動補完します。
  - **賃金・送出枠・補助金フォールバック**: `intel_get_wage_by_industry` は特定技能19分野を JSIC 大分類または特定技能全国ベンチマークへ自動対応、`intel_get_wage_by_industry_tenure` は個別産業未収録時に全国「産業計」カーブへフォールバック。公開版でも KP2MI 送出機関集計とゲートウェイ不要の FY2026 公式補助金カタログ生成が動作し、`ESTAT_APP_ID` 未設定時は 2026年6月公式スナップショットをネイティブ配信（`degraded: false`, `stale: false`）します。
  - **ステートレス＆オープン CORS 保証**: `POST /mcp` はステートレス単発実行と任意 4時間TTL `Mcp-Session-Id` セッションに両対応。全29ツールが `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`（公開/ゲートウェイ未接続時）を設定。無認証の `MCP_EDITION=public` では `/mcp` と `/a2ui/*` がオープン CORS を許可（`sugukuru` / Bearer モードでは `ALLOWED_ORIGINS` を厳格検証し `403 forbidden_origin`）。
- **Zero-PII Cross-MCP 運用**: 全29ツールが `containsPiiInValue()` による再帰的個人情報チェック（パスポート・在留カード・マイナンバー・16桁NIK・電話・メール拒否）を標準搭載。プロンプトは公開版 4本 / `sugukuru` 版 7本を提供。
- **5つのゼロCSP MCP App UI (`ui://`) ＆ A2UI `v1.0` (`a2ui://` + `/a2ui/*`)**:
  - 既存の自己完結型 5画面（`pricing-simulator.html`, `market-map.html`, `gap-dashboard.html`, `stats-table.html`, `intel-command.html`）を維持しつつ、全29ツール向けの A2UI `v1.0`（`application/a2ui+json`）リソース・Stateless HTTP API（`/a2ui/catalog`, `/a2ui/surface`, `/a2ui/action`）を提供。
- **Agentic Web モノレポ (`web/`) ＆ Antigravity プラグイン**:
  - Next.js 15 4サーフェス統合 Web（Surface A 公開LP `/dispatch`・Surface B B2Bライブ提案ルーム `/proposals/[token]`・Surface C 顧客導入＆稼働後ポータル `/portal/[token]`・Surface D 社内 Zero-PII Airlock コックピット `/ops`・WebMCP・Zero-PII BFF）・1タグ埋め込み Web Component（`<sugukuru-workforce-surface>`）・Antigravity Marketplace プラグイン（[plugins/japan-foreign-workforce-data/](plugins/japan-foreign-workforce-data/plugin.json)）・各コネクタ申請ガイド（[docs/submission/](docs/submission/assets_checklist.md)）を同梱。

### 起動・検証コマンド（Windows 対応）
```powershell
npx -y pnpm install
npx -y pnpm run ingest:validate
npx -y pnpm run typecheck
npx -y pnpm run test        # 35 ファイル / 340 テスト
npx -y pnpm run build
npx -y pnpm run release:check  # 123/123 公開リリース検査
npx -y pnpm run start

# Agentic Web モノレポ (`web/`)
npx -y pnpm --dir web install
npx -y pnpm --dir web run typecheck
npx -y pnpm --dir web run test
npx -y pnpm --dir web run build
```

---

## Bahasa Indonesia

Server Model Context Protocol (MCP) untuk analisis pasar tenaga kerja Pekerja Terampil Khusus (SSW / Tokutei Ginou) Jepang dan operasional penempatan sektor pertanian Sugukuru (**29 tool read-only**, 5 MCP App UI `csp: {}`, dukungan **A2UI v1.0** `application/a2ui+json` + monorepo Web Agentik `web/` + plugin Antigravity `plugins/japan-foreign-workforce-data/`, data resmi 2026: ISA 2026-06-30, Keputusan Kabinet 2026-01-23 19 bidang / kuota 805.700, Sensus Pertanian MAFF 2025, Upah Minimum FY2026 MHLW, KP2MI/SISKOP2MI, JFT-Basic & ASAT).

### Koneksi Cepat (10 Detik, Tanpa API Key / Tanpa PII)
- **Remote Streamable HTTP (`public`):** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp` (mendukung eksekusi stateless `POST /mcp` maupun sesi `Mcp-Session-Id` 4 jam di memori, serta CORS terbuka saat `MCP_EDITION=public` tanpa Bearer token).
- **Local stdio (`npx`):** gunakan `npx -y @sugukuru/ssw-workforce-intel-mcp` (tanpa clone lokal), `npx -y mcp-remote https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp`, atau `node /path/to/ssw-workforce-intel-mcp/dist/cli.js`.
- **Normalisasi Input & Fallback Cerdas:** Menerima nama prefektur JP/EN/singkatan/kode JIS `01`–`47`, nama 19 bidang SSW (JA/EN/ID/alias), `industry` / `targetStartMonth` opsional, fallback upah JSIC / nasional, agregasi kapasitas KP2MI publik, katalog subsidi FY2026 tanpa gateway, dan snapshot resmi bawaan 2026-06 (`degraded: false`, `stale: false` saat `ESTAT_APP_ID` kosong).

### Perintah Cepat (Windows & Linux/macOS)
```powershell
npx -y pnpm install
npx -y pnpm run ingest:validate
npx -y pnpm run typecheck
npx -y pnpm run test        # 35 file / 340 pengujian
npx -y pnpm run build
npx -y pnpm run release:check  # 123/123 pemeriksaan kepatuhan publik
npx -y pnpm run start

# Monorepo Web Agentik (`web/`)
npx -y pnpm --dir web install
npx -y pnpm --dir web run typecheck
npx -y pnpm --dir web run test
npx -y pnpm --dir web run build
```

---

## License / ライセンス

Apache License 2.0. See [LICENSE](LICENSE) for details.
