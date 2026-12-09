# Anthropic Claude Connectors Directory — Copy-Paste Submission Guide

**Target Portal:** https://claude.ai/directory/manage  
**Target Service Edition:** `MCP_EDITION=public` (`japan-foreign-workforce-data`)  
**Live Production Base URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app`  
**Display Name:** `日本の外国人雇用・賃金と単価データ` *(English Subtitle: `Japan Foreign Workforce Wage & Pricing Data`)*  
**Version:** `1.0.0`

---

## 1. Pre-Submission Prerequisites

1. Deploy the public edition to Cloud Run with `--min-instances=1` (prevents >10s cold starts during automated directory probes):
   ```powershell
   .\deploy\deploy-cloudrun.ps1 -ProjectId sugukurucorpsite -Target public
   ```
2. Verify all public endpoints respond `200 OK` within 2 seconds:
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/health` (`edition: "public"`, `service: "japan-foreign-workforce-data"`, `mcpReady: true`)
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/.well-known/mcp.json` (`Access-Control-Allow-Origin: *`, `ui_resources` length 5, `a2ui_endpoints.version: "1.0"`)
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/a2ui/catalog` (`version: "1.0"`, `catalogId: "urn:japan-foreign-workforce-data:a2ui:v1:catalog"`)
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs`
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-code`
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-api`
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/hero-video.mp4` (`200` / `206` byte-range MP4)
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/privacy`
   - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/terms`
   *(Replace the base URL above if deploying to a custom Cloud Run project/region.)*
3. Confirm `bash scripts/leak-scan.sh --public-strict` (on Windows: `& "C:\Program Files\Git\bin\bash.exe" scripts/leak-scan.sh --public-strict`) and `npx -y pnpm run release:check` (`123/123`) pass with exit code `0` (`35/35` test files / `340/340` tests).

---

## 2. Step-by-Step Submission Workflow (`claude.ai/directory/manage`)

1. Sign in to **https://claude.ai/directory/manage** with the publisher organization account.
2. Click **Create / Submit Connector** and select **Remote MCP Server (Streamable HTTP)**.
3. Paste the **Metadata (Japanese-First + `[EN]`)** from Section 3 below.
4. Configure **Connection & Authentication**:
   - **MCP Server URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp`
   - **Transport / Session Behavior:** `Streamable HTTP` supporting both zero-persistence stateless `POST /mcp` single-request execution and optional 4-hour memory-only `Mcp-Session-Id` sessions; standalone `GET /mcp` returns fast `405 Method Not Allowed` (or `302 -> /docs` for `Accept: text/html` browsers).
   - **Authentication Type:** `None` (Public Read-Only — no OAuth / no Bearer token required in `public` edition)
   - **CORS / Origin:** Open CORS enabled on `/mcp` and `/a2ui/*` in unauthenticated `public` mode (reflecting `Origin` or `*` for `https://claude.ai`, `https://claude.com`, and third-party embeds, including `OPTIONS` preflight and `Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`).
5. Enter **Policy & Legal URLs**:
   - **Documentation / Homepage URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs`
   - **Privacy Policy URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/privacy` (canonical source: [PRIVACY.md](../../PRIVACY.md))
   - **Terms of Service URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/terms`
   - **Support Contact:** `info@sugu-kuru.co.jp` / `https://sugu-kuru.co.jp/contact`
   - **Source Repository URL:** `https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp`
   - **License:** `Apache-2.0`
6. Upload **5 Screenshots** (`docs/submission/assets/01-*.png` – `05-*.png`) matching Section 4 specifications (`>= 1000px` wide, no OS window borders).
7. Paste the **3 Showcase Prompts** from Section 5.
8. Verify tool discovery in the preview inspector: confirm all **29 tools** appear with `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`, flexible bilingual EN/JA/ID/short-name/JIS `01`–`47` input normalization, and all **5 MCP App UIs** render without external network requests (`csp: {}`).
9. Submit for Anthropic directory review.

---

## 3. Copy-Paste Connector Metadata

### Basic Identity
- **Connector Name:** `日本の外国人雇用・賃金と単価データ`
- **English Subtitle (for Reviewer Reference):** `Japan Foreign Workforce Wage & Pricing Data`
- **Slug / Service Name:** `japan-foreign-workforce-data`
- **Primary Category:** `Data & Analytics`
- **Secondary Category:** `Government & Public Data`
- **Authentication:** `None (Public Read-Only)`

### Short Summary / One-Liner (122 chars — fits BOTH OpenAI `<=160` & Claude `<=200`)

```text
全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data.
```

### Full Description (Copy-Paste — Japanese First + English Reviewer Overview)

```text
日本の外国人雇用・賃金と単価データ（Japan Foreign Workforce Wage & Pricing Data）は、日本全国47都道府県・特定技能19分野の労働市場統計、令和8年度（FY2026）地域別最低賃金コンプライアンス、およびサービス料金・派遣単価の法定マージン試算を提供する読み取り専用 MCP サーバー＆MCP Apps スイートです。

主な機能（全29ツール・5つの自己完結型 MCP App UI）:
• サービス料金・法定マージン試算: 1名あたり月次収支、労基法第12条・第26条の休業手当、労働者派遣法第23条第5項の開示マージン率、目標純利益率からの推奨請求単価 B*、受入企業ROIを算出。
• 令和8年度 最低賃金＆公的賃金ベンチマーク: 全47都道府県の令和8年度地域別最低賃金と令和7年賃金構造基本統計調査（特定技能平均 221,400円/月）を比較し、最賃違反リスク（minWageViolation）を自動判定。
• 特定技能19分野 受入枠・需給分析: 令和8年1月23日閣議決定（19分野・合計805,700人）と出入国在留管理庁 2026年6月末在留者統計、2025年農林業センサス、令和6年農業産出額、登録支援機関（約11,900機関）、KP2MI / JFT-Basic / ASAT 供給指標を統合分析。
• 採用・在留申請リードタイム逆算: 地方入管局別COE処理日数と2〜4月繁忙期バッファを加味し、海外教育機関・国内転職・リレー配置の工程表を算出。
• 5つの完全ゼロ外部通信 UI（csp: {}）＆ A2UI v1.0 対応: 料金シミュレーター、47都道府県カルトグラム市場マップ、ギャップ比較ダッシュボード、ソート対応統計テーブル、戦略司令塔ダッシュボードに加え、全29ツール向けの A2UI v1.0（application/a2ui+json, a2ui://workforce/*）を提供。

プライバシー・安全性:
• 全29ツールが読み取り専用（readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false）。
• PII非収集・非保存、ステートレス POST /mcp ＋ 任意4時間揮発性セッション、日英・JISコード柔軟入力、ローカル NFKC PII ガードによる個人情報入力の自動拒否を実装。

--- [English Overview for Reviewers & Global Users] ---

Japan Foreign Workforce Wage & Pricing Data is a read-only MCP server and interactive MCP Apps suite for analyzing Japan's Specified Skilled Worker (SSW) labor market, FY2026 statutory minimum wage compliance, and service/dispatch pricing economics across all 47 prefectures and 19 official SSW fields.

Key Capabilities (29 Read-Only Tools & 5 Zero-CSP MCP App UIs):
• Pricing & Statutory Margin Benchmarking: Simulate per-worker monthly unit economics, Labor Standards Act Art. 12/26 standby allowances, Worker Dispatch Act Art. 23(5) disclosed margin rates, target net-margin billing rate (B*), and client ROI.
• FY2026 Minimum Wage & Wage Benchmarks: Cross-check FY2026 (Reiwa 8) regional minimum wages across all 47 prefectures against MHLW Basic Survey on Wage Structure data (through 2025, SSW avg 221,400 JPY/mo) with explicit minWageViolation flags.
• 19-Field SSW Quota & Supply Intelligence: Track FY2024–2028 five-year acceptance targets (Jan 23, 2026 Cabinet Decision: 805,700 total across 19 fields) vs. ISA 2026-06-30 resident statistics, 2025 MAFF Agricultural Census, 2024 Agricultural Output, 11,900+ Registered Support Organizations, and KP2MI / JFT-Basic / ASAT supply trends.
• Reverse-Schedule Recruitment Planning: Calculate milestone schedules across overseas LPK training, domestic visa transfer (no pre-approval work), and seasonal relay tracks using regional ISA bureau COE processing times.
• 5 Self-Contained MCP App UIs (csp: {}) & A2UI v1.0: Pricing Simulator, 47-Prefecture Japan Cartogram Market Map, Gap Comparison Dashboard, Interactive Statistics Table, and Strategy Command Dashboard — 100% inline SVG/HTML with light & dark host theming and zero external network calls — plus declarative A2UI v1.0 (application/a2ui+json, a2ui://workforce/*) surfaces across all 29 tools.

Privacy & Safety:
• Strictly read-only (readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false on all 29 tools).
• Zero PII collection, zero tracking, stateless POST /mcp + optional 4-hour ephemeral in-memory sessions, flexible bilingual EN/JA/JIS 01–47 input normalization, and a local NFKC PII guard that rejects passport, residence card, MyNumber, NIK, phone, and email inputs before execution.
```

---

## 4. Screenshot Specifications (5 Images, >= 1000px Wide)

Capture each screenshot at `>= 1000px` horizontal width, cropped strictly to the MCP client / MCP App rendered canvas (no OS title bars or desktop chrome):

| # | UI Resource URI | Triggering Tool & Sample Input | Visual Elements to Capture |
|---|---|---|---|
| 1 | `ui://ssw-workforce-intel-mcp/pricing-simulator.html` | `intel_simulate_dispatch_unit_economics` (`prefecture: "茨城県"`, `hourlyRateYen: 1250`, `targetNetMarginRate: 0.18`) | FY2026 minimum wage compliance badge, wage benchmark comparison bar, stacked monthly cost breakdown, and Art. 23(5) disclosed margin rate card |
| 2 | `ui://ssw-workforce-intel-mcp/market-map.html` | `intel_find_underserved_regions` (`industry: "農業"`) | Interactive 47-prefecture inline SVG Japan tile-map/cartogram with gap-score color scale and selected prefecture detail pane |
| 3 | `ui://ssw-workforce-intel-mcp/gap-dashboard.html` | `intel_compare_prefectures` (`prefectures: ["茨城県","北海道","熊本県","長野県","千葉県"]`, `industry: "農業"`) | Ranked horizontal SVG bar chart comparing gap scores, SSW counts, and support org density |
| 4 | `ui://ssw-workforce-intel-mcp/intel-command.html` | `intel_find_branch_candidates_v2` (`industry: "農業"`, `topN: 10`) | 19-industry selector, KPI summary cards, 47-prefecture cartogram, and multi-axis branch ranking list |
| 5 | `ui://ssw-workforce-intel-mcp/stats-table.html` | `intel_get_ssw_stats` (`industry: "農業"`) | Sortable 47-prefecture data table with official ISA 2026-06-30 counts and attribution footer |

---

## 5. Showcase Prompts (3 Copy-Paste Examples — Japanese + English Translation Notes)

### Showcase Prompt 1 — 単価試算・令和8年度最低賃金判定 (Pricing & FY2026 Minimum Wage Benchmarking)
- **JA (Primary):** `茨城県で時給1,250円・年間待機10日・目標純利益率18%の条件で農業派遣の単価と収支をシミュレーションしてください。令和8年度最低賃金との比較、労働者派遣法第23条第5項の開示マージン率、推奨請求単価も表示してください。`
- **EN Translation Note:** `Benchmark agricultural dispatch pricing in Ibaraki Prefecture at a 1,250 JPY/h worker wage targeting an 18% net margin with 10 standby days/year. Show the FY2026 minimum wage compliance check, Worker Dispatch Act Art. 23(5) margin rate, and recommended billing rate.`

### Showcase Prompt 2 — 空白地域・特定技能19分野受入枠分析 (Underserved Regions & 19-Field Quota Headroom)
- **JA (Primary):** `特定技能全19分野の受入れ見込み数と残余枠を比較したうえで、農業分野で人手不足ギャップが大きく登録支援機関が手薄な上位5都道府県をマップ付きで分析してください。`
- **EN Translation Note:** `Compare the FY2024–2028 SSW acceptance quotas across all 19 industries, then identify the top 5 underserved prefectures for Agriculture where labor gaps are high and Registered Support Organizations are scarce.`

### Showcase Prompt 3 — 採用リードタイム逆算・待機ゼロ計画 (Recruitment Lead-Time & Zero-Standby Planning)
- **JA (Primary):** `北海道で2027年7月1日稼働開始を目標に特定技能（農業）5名（日本語N5・ASAT未合格）を確保したいです。地方入管局のCOE審査期間を踏まえて各調達トラックの逆算スケジュールを作成してください。`
- **EN Translation Note:** `We need 5 SSW agriculture workers starting 2027-07-01 in Hokkaido (starting at N5 Japanese, ASAT not yet passed). Reverse-schedule all recruitment tracks using regional ISA COE times and compare overseas training vs. domestic visa transfer.`

---

## 6. Hero Video, Claude Code & Claude API Copy-Paste Blocks

### Hero Video (`hero-video.mp4` & Walkthrough Videos)
- **Hero Video File (Local Upload):** `docs/submission/assets/hero-video.mp4` (`1920×1080` 16:9, 30 fps, 20.0s, H.264 `yuv420p` `+faststart`, `< 2 MB`)
- **Hero Video HTTPS URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/hero-video.mp4`
- **Walkthrough MP4 / WebM URLs:**
  - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/workforce-walkthrough.mp4`
  - `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/workforce-walkthrough.webm`

### Claude Code External Link
- **Primary Claude Code Guide URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-code`
- **Anthropic Claude Code MCP Docs:** `https://docs.anthropic.com/en/docs/claude-code/mcp`
- **GitHub Plugin Bundle:** `https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp/tree/main/plugins/japan-foreign-workforce-data`

### Claude Code Copy Text
- **Remote Streamable HTTP (`claude mcp add`):**
  ```bash
  claude mcp add --transport http japan-foreign-workforce-data https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp
  ```
- **Claude Code Plugin Marketplace Install:**
  ```bash
  claude plugin marketplace add SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
  claude plugin install japan-foreign-workforce-data@sugukuru-workforce-plugins
  ```
- **Local `npx` stdio:**
  ```bash
  claude mcp add japan-foreign-workforce-data -- npx -y @sugukuru/ssw-workforce-intel-mcp@1.0.0
  ```

### Claude API Copy Text (Messages API MCP Connector)
- **Claude API Guide URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs/claude-api`
- **Anthropic MCP Connector Docs:** `https://docs.anthropic.com/en/docs/agents-and-tools/mcp-connector`
- **Single-Line `curl`:**
  ```bash
  curl -s https://api.anthropic.com/v1/messages -H "Content-Type: application/json" -H "x-api-key: $ANTHROPIC_API_KEY" -H "anthropic-version: 2026-10-21" -H "anthropic-beta: mcp-client-2025-11-20" -d '{"model":"claude-opus-5-5","max_tokens":4096,"mcp_servers":[{"type":"url","url":"https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp","name":"japan-foreign-workforce-data"}],"tools":[{"type":"mcp_toolset","mcp_server_name":"japan-foreign-workforce-data"}],"messages":[{"role":"user","content":"茨城県で時給1,250円・目標純利益率18%の農業派遣単価を試算してください。"}]}'
  ```
- **Compact `mcp_servers` + `tools` JSON:**
  ```json
  {
    "mcp_servers": [
      {
        "type": "url",
        "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
        "name": "japan-foreign-workforce-data"
      }
    ],
    "tools": [
      {
        "type": "mcp_toolset",
        "mcp_server_name": "japan-foreign-workforce-data"
      }
    ]
  }
  ```
- **TypeScript SDK (`@anthropic-ai/sdk`):**
  ```ts
  import Anthropic from "@anthropic-ai/sdk";

  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4096,
    betas: ["mcp-client-2025-11-20", "server-side-fallback-2026-07-01"],
    fallbacks: "default",
    mcp_servers: [
      {
        type: "url",
        url: "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
        name: "japan-foreign-workforce-data",
      },
    ],
    tools: [
      {
        type: "mcp_toolset",
        mcp_server_name: "japan-foreign-workforce-data",
      },
    ],
    messages: [
      {
        role: "user",
        content: "茨城県で時給1,250円・目標純利益率18%の農業派遣単価を試算してください。",
      },
    ],
  });
  ```
- **Python SDK (`anthropic`):**
  ```python
  import anthropic

  client = anthropic.Anthropic()
  response = client.beta.messages.create(
      model="claude-opus-5-5",
      max_tokens=4096,
      betas=["mcp-client-2025-11-20", "server-side-fallback-2026-07-01"],
      fallbacks="default",
      mcp_servers=[
          {
              "type": "url",
              "url": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
              "name": "japan-foreign-workforce-data",
          }
      ],
      tools=[
          {
              "type": "mcp_toolset",
              "mcp_server_name": "japan-foreign-workforce-data",
          }
      ],
      messages=[
          {
              "role": "user",
              "content": "茨城県で時給1,250円・目標純利益率18%の農業派遣単価を試算してください。",
          }
      ],
  )
  ```
