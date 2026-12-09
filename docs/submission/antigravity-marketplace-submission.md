# Antigravity Marketplace — Plugin Submission Guide

**Submission Form:** `Antigravity Plugin Interest Form` (`https://docs.google.com/forms/d/e/1FAIpQLSeZ2uC5T-2cCYZ9qzQqhs74mm84AjmsUmzoWnZE1dMHOdq90Q/viewform`)  
**Plugin Bundle Directory:** [plugins/japan-foreign-workforce-data/](../../plugins/japan-foreign-workforce-data/plugin.json)  
**Target Service Edition:** `MCP_EDITION=public` (`japan-foreign-workforce-data`)  
**Live Production Base URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app`

---

## 1. Packaged Plugin Inventory (`plugins/japan-foreign-workforce-data/`)

- [plugin.json](../../plugins/japan-foreign-workforce-data/plugin.json) — Manifest (`name: "japan-foreign-workforce-data"`, `displayName: "Japan Foreign Workforce Wage & Pricing Data"`, `version: "1.0.0"`, 3 starter prompts)
- [mcp_config.json](../../plugins/japan-foreign-workforce-data/mcp_config.json) — Remote Streamable HTTP endpoint via `"serverUrl": "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp"` with 5 `eager: true` tools (`intel_get_ssw_stats`, `intel_get_quota_status`, `intel_get_regional_dashboard`, `intel_get_minimum_wage_premium`, `intel_simulate_dispatch_unit_economics`), stateless + stateful `POST /mcp`, fast `405` / HTML `302 -> /docs` on standalone `GET /mcp`, open public CORS (`Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`), and bilingual EN/JA/JIS `01`–`47` input support
- [SKILL.md](../../plugins/japan-foreign-workforce-data/skills/japan-workforce-analysis/SKILL.md) — Agent skill covering all 29 read-only tools, 5 zero-CSP MCP Apps, A2UI `v1.0` (`a2ui://workforce/*`), Zero-PII guardrails, `degraded` warnings, and statutory attributions
- [AGENTS.md](../../plugins/japan-foreign-workforce-data/rules/AGENTS.md) — Always-on Zero-PII, degraded transparency, and statutory compliance rules
- [logo.png](../../plugins/japan-foreign-workforce-data/assets/logo.png) — 512×512 PNG square icon
- [README.md](../../plugins/japan-foreign-workforce-data/README.md) — Bilingual plugin overview, privacy/terms links, and Apache-2.0 license

---

## 2. Copy-Paste Form Answers (Pages 1–4)

### Page 1 — Submitter Email
- **Email `*`:** `info@sugu-kuru.co.jp`

### Page 2 — Company Information
- **Company Name `*`:** `SUGUKURU Co., Ltd.`
- **Company Primary Website (Domain) `*`:** `https://sugu-kuru.co.jp`
- **Primary Contact Name `*`:** *(Publisher full name — confirm before clicking Submit)*
- **Primary Contact Email `*`:** `info@sugu-kuru.co.jp`
- **Public-facing support email or helpdesk URL `*`:** `info@sugu-kuru.co.jp` *(or `https://sugu-kuru.co.jp/contact`)*

### Page 3 — Plugin Information
- **Plugin Description `*`:**
  ```text
  Japan Foreign Workforce Wage & Pricing Data (japan-foreign-workforce-data): Read-only Streamable HTTP MCP server & Antigravity plugin providing Japanese foreign workforce statistics, FY2026 regional minimum wages across all 47 prefectures, 19-field SSW quotas, dispatch unit economics, seasonal relay & lead-time planning, with 5 zero-CSP MCP Apps and A2UI v1.0 support. GitHub: https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
  ```
- **Documentation URL `*`:**
  `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/docs`

### Page 4 — Plugin Commitments
- **I agree to the above commitments on behalf of my company or organization, and have the necessary authority to bind my company or organization to these commitments: `*`:** `Yes`
  - **Verification:** All 29 tools are strictly read-only (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`), enforce NFKC Zero-PII rejection, ship zero unscoped egress hooks, never override local customizations remotely, and perform zero silent host or binary changes.

---

## 3. Pre-Submit Live Verification Checklist

- [x] `npx -y pnpm run release:check` passes (`118/118` checks, `0` failed) and `npx -y pnpm run test` passes (`34/34` files, `331/331` tests)
- [x] `plugins/japan-foreign-workforce-data/` pushed to `main` on GitHub (`https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp`)
- [x] Cloud Run `japan-foreign-workforce-data` deployed (`MCP_EDITION=public`, `--min-instances=1`)
- [x] `GET /docs` includes Antigravity Plugin & A2UI `v1.0` details alongside the 5 UI screenshots and walkthrough video
- [x] `GET /health`, `GET /.well-known/mcp.json`, `GET /a2ui/catalog`, `POST /a2ui/surface`, `POST /mcp` (stateless & stateful `29` tools + `_meta.a2ui`), `GET /mcp` (`405` / HTML `302 -> /docs`), and open CORS (`Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`) verified live `200 OK`
