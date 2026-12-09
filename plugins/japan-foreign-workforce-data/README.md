# 日本の外国人雇用・賃金と単価データ (`japan-foreign-workforce-data`)

**Japan Foreign Workforce Wage & Pricing Data** is a read-only Antigravity plugin backed by a remote Streamable HTTP MCP server (`29` tools, `5` zero-CSP MCP Apps, and A2UI `v1.0` `application/a2ui+json` surfaces).

全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度（FY2026）地域別最低賃金・賃金相場、採用リードタイム、補助金、および派遣単価・法定マージン試算を提供する読み取り専用プラグインです。

---

## Included Components

- **Remote MCP Server (`mcp_config.json`)**: `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp` via `"serverUrl"` (Streamable HTTP supporting both stateless `POST /mcp` single-request execution and optional 4-hour memory-only `Mcp-Session-Id` sessions; Authentication: None / Public Read-Only) with 5 `eager: true` starter tools (`intel_get_ssw_stats`, `intel_get_quota_status`, `intel_get_regional_dashboard`, `intel_get_minimum_wage_premium`, `intel_simulate_dispatch_unit_economics`)
- **Skill (`skills/japan-workforce-analysis/SKILL.md`)**: Guides Antigravity agents across all 29 read-only tools, 5 MCP Apps, and A2UI `v1.0` surfaces
- **Rules (`rules/AGENTS.md`)**: Enforces Zero-PII inputs, `degraded` fallback transparency, official statistical citations, and statutory compliance disclaimers
- **Plugin Icon**: 512×512 PNG square icon bundled in the plugin assets directory

## Key Capabilities

- **Flexible Bilingual & JIS Input Normalization**: Accepts Japanese full names (`茨城県`, `東京都`), short names (`茨城`, `東京`), English/romaji (`Ibaraki`, `Tokyo`), JIS codes `01`–`47` (`08`, `JP-08`), and 19 SSW industries in JA/EN/ID/aliases.
- **FY2026 Minimum Wage & Wage Benchmarks**: Compare all 47 prefectures' FY2026 minimum wages against MHLW wage surveys (through 2025) with explicit `minWageViolation` checks.
- **19-Field SSW Quotas & Regional Gaps**: Track FY2024–2028 five-year acceptance targets (`805,700` total across 19 fields) against ISA resident counts, 2025 MAFF Agricultural Census, 2024 Agricultural Output, 11,900+ Registered Support Organizations, and KP2MI / JFT-Basic / ASAT indicators.
- **Dispatch Unit Economics & Seasonal Relay**: Model monthly billing rate `B*`, Labor Standards Act Art. 12/26 standby allowances, Worker Dispatch Act Art. 23(5) margin rates, 12-month seasonal crop relays, and reverse-schedule recruitment lead times.
- **5 Self-Contained MCP Apps + A2UI `v1.0`**: Zero external-network HTML/SVG views (`csp: {}`) plus `a2ui://workforce/catalog` and `a2ui://workforce/surface/{toolName}` templates.

## Privacy, Terms & License

- **Zero-PII & Read-Only**: All 29 tools set `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`, enforcing NFKC Zero-PII input rejection with stateless `POST /mcp` execution and optional 4-hour ephemeral memory-only sessions.
- **Privacy Policy**: https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/privacy
- **Terms of Service**: https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/terms
- **Repository**: https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
- **License**: Apache-2.0
