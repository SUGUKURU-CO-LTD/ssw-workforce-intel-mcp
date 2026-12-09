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
7. Enter the paired Japanese prompt from Section 4 for each screenshot. Use Section 5 for additional reviewer examples.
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
全国47都道府県・特定技能19分野の外国人雇用統計、賃金相場、派遣単価を調べられる読み取り専用コネクタです。人材採用や派遣の計画に、公表データと試算を活用できます。

・地域・分野別の特定技能在留者数、受入れ見込数、人手不足の指標を比較
・令和8年度の地域別最低賃金と公的な賃金相場を照合
・時給、年間待機日数、目標利益率から、派遣の請求単価と開示マージン率を試算
・地域別の公表データを使って、採用開始までのスケジュールを逆算

29の読み取り専用ツールと5つの画面（料金シミュレーター、市場マップ、地域比較、拠点候補、在留者統計）を提供します。結果には出典と推計の有無を表示します。コネクタへのサインインは不要です。都道府県や業種などの集計条件で利用し、個人情報の入力は避けてください。

[EN] Japan Foreign Workforce Wage & Pricing Data is a read-only connector for comparing public workforce data across Japan’s 47 prefectures and 19 Specified Skilled Worker fields. Compare resident counts, intake targets and wages, or estimate dispatch billing rates and disclosed margins for planning. The 29 tools and five interactive views show sources and identify estimates. No connector sign-in is required. Use aggregate inputs and avoid personal information.
```

---

## 4. Screenshot Specifications (5 Images, >= 1000px Wide)

Use five PNG images at least 1,000 px wide, cropped to the rendered app response. Enter each numbered prompt separately in the portal. The walkthrough and hero video are available on the public documentation page.

| # | UI Resource URI | Triggering Tool & Sample Input | Visual Elements to Capture |
|---|---|---|---|
| 1 | `ui://ssw-workforce-intel-mcp/pricing-simulator.html` | `intel_simulate_dispatch_unit_economics` (`prefecture: "茨城県"`, `cropTypes: ["レタス","キャベツ"]`, `hourlyRateYen: 1250`, `monthlyScheduledHours: 168`, `overtimeHoursMonthly: 20`, `expectedAnnualStandbyDays: 10`, `targetNetMarginRate: 0.18`) | FY2026 minimum wage compliance badge, wage benchmark comparison bar, stacked monthly cost breakdown, and Art. 23(5) disclosed margin rate card |
| 2 | `ui://ssw-workforce-intel-mcp/market-map.html` | `intel_find_underserved_regions` (`industry: "農業"`) | Interactive 47-prefecture inline SVG Japan tile-map/cartogram with gap-score color scale and selected prefecture detail pane |
| 3 | `ui://ssw-workforce-intel-mcp/gap-dashboard.html` | `intel_compare_prefectures` (`prefectures: ["茨城県","北海道","熊本県","長野県","千葉県"]`, `industry: "農業"`, `metric: "gapScore"`) | Ranked horizontal SVG bar chart comparing gap scores, SSW counts, and support org density |
| 4 | `ui://ssw-workforce-intel-mcp/intel-command.html` | `intel_find_branch_candidates_v2` (`industry: "農業"`, `topN: 10`) | 19-industry selector, KPI summary cards, 47-prefecture cartogram, and multi-axis branch ranking list |
| 5 | `ui://ssw-workforce-intel-mcp/stats-table.html` | `intel_get_ssw_stats` (`industry: "農業"`) | Sortable 47-prefecture data table with official ISA 2026-06-30 counts and attribution footer |


### Paired carousel prompts

| Image | Japanese prompt for the form | English translation for review |
|---|---|---|
| [01-pricing-simulator.png](./assets/01-pricing-simulator.png) | 茨城県でレタス・キャベツの農業派遣単価を、時給1,250円、月168時間、月の残業20時間、年間待機10日、目標純利益率18%で試算してください。 | Estimate dispatch pricing for lettuce and cabbage in Ibaraki at ¥1,250 per hour, with 168 scheduled hours and 20 overtime hours per month, 10 standby days per year, and an 18% target net margin. |
| [02-market-map.png](./assets/02-market-map.png) | 農業の人手不足と登録支援機関の状況を47都道府県の地図に示してください。 | Map agricultural labor shortages and registered support organization coverage across all 47 prefectures. |
| [03-gap-dashboard.png](./assets/03-gap-dashboard.png) | 茨城県、北海道、熊本県、長野県、千葉県の農業の人手不足ギャップを、ギャップスコアで比較してください。 | Compare agricultural labor shortages in Ibaraki, Hokkaido, Kumamoto, Nagano, and Chiba by gap score. |
| [04-intel-command.png](./assets/04-intel-command.png) | 農業の拠点候補を全国から上位10件示し、特定技能の受入れ見込数も表示してください。 | Show the top 10 regions for an agricultural staffing base and the Specified Skilled Worker intake target for agriculture. |
| [05-stats-table.png](./assets/05-stats-table.png) | 農業分野の特定技能在留者数を47都道府県の表にまとめ、出典も表示してください。 | Tabulate Specified Skilled Worker resident counts in agriculture across all 47 prefectures and show the source. |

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
- **Hero Video File (Public Documentation):** `docs/submission/assets/hero-video.mp4` (`1920×1080` 16:9, 30 fps, 20.0s, H.264 `yuv420p` `+faststart`, `< 2 MB`)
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
