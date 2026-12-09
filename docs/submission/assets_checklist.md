# Simultaneous Directory Submission Checklist (Claude, ChatGPT & Antigravity)

本リポジトリ（`MCP_EDITION=public`: `japan-foreign-workforce-data`）を **Anthropic Claude Connectors Directory**、**OpenAI ChatGPT Apps Directory**、および **Antigravity Marketplace** へ申請・公開するための統括チェックリストです。

---

## 1. パッケージ別ガイド & マニフェスト

- **Anthropic Claude Connectors Directory:** [claude-connectors-submission.md](./claude-connectors-submission.md)
- **OpenAI ChatGPT Apps Directory:** [chatgpt-apps-submission.md](./chatgpt-apps-submission.md)
- **Antigravity Marketplace:** [antigravity-marketplace-submission.md](./antigravity-marketplace-submission.md)
- **プラグインバンドル (Antigravity & Claude Code):** [plugin.json](../../plugins/japan-foreign-workforce-data/plugin.json) / [mcp_config.json](../../plugins/japan-foreign-workforce-data/mcp_config.json)（`"serverUrl"` + 5 `eager: true` ツール構成）/ [.claude-plugin/plugin.json](../../plugins/japan-foreign-workforce-data/.claude-plugin/plugin.json) / [.mcp.json](../../plugins/japan-foreign-workforce-data/.mcp.json) / [.claude-plugin/marketplace.json](../../.claude-plugin/marketplace.json)
- **OpenAI 機械可読マニフェスト:** [openai-app-manifest.json](./openai-app-manifest.json)
- **自動デプロイ・提出ランブック (`/goal` 用):** [AGENT_DEPLOY_AND_SUBMIT_PROMPT.md](./AGENT_DEPLOY_AND_SUBMIT_PROMPT.md)
- **Privacy Policy:** [PRIVACY.md](../../PRIVACY.md) (`GET /privacy` でも同内容を配信)
- **Cloud Run デプロイスクリプト:** [deploy-cloudrun.ps1](../../deploy/deploy-cloudrun.ps1)

---

## 2. 公開基本メタデータ (`MCP_EDITION=public`)

- **公開アプリ / コネクタ名:** `日本の外国人雇用・賃金と単価データ` *(末尾 `"MCP"` / `"プラグイン"` / `"コネクタ"` なし・`"公式"` なし)*
- **英語サブタイトル:** `Japan Foreign Workforce Wage & Pricing Data`
- **スラッグ / サービス名:** `japan-foreign-workforce-data`
- **本番ベース URL:** `https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app`
- **ワンライナー（122文字 <= OpenAI 160文字 & Claude 200文字共通）:**
  `全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data.`
- **カテゴリ:** `Data & Analytics` / `Government & Public Data`
- **認証方式:** `None`（公開読み取り専用・認証なし）
- **サポート窓口:** `info@sugu-kuru.co.jp` / `https://sugu-kuru.co.jp/contact`
- **ライセンス:** `Apache-2.0`
- **リポジトリ URL:** `https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp`

---

## 3. アイコン & スクリーンショット（512×512 + 5枚・横幅 1000px 以上 + 操作動画）

OS フレームやウィンドウ枠を含めず、MCP App / クライアント応答領域のみをクロップして同梱済みです。

- [x] **アプリアイコン (`512x512` PNG)**: [app-icon-512.png](./assets/app-icon-512.png)（プラグインロゴ [logo.png](../../plugins/japan-foreign-workforce-data/assets/logo.png) にも同期済）
- [x] **1. Pricing Simulator (`pricing-simulator.html`)**: [01-pricing-simulator.png](./assets/01-pricing-simulator.png)
- [x] **2. Market Map (`market-map.html`)**: [02-market-map.png](./assets/02-market-map.png)
- [x] **3. Gap Dashboard (`gap-dashboard.html`)**: [03-gap-dashboard.png](./assets/03-gap-dashboard.png)
- [x] **4. Strategy Command (`intel-command.html`)**: [04-intel-command.png](./assets/04-intel-command.png)
- [x] **5. Statistics Table (`stats-table.html`)**: [05-stats-table.png](./assets/05-stats-table.png)
- [x] **ヒーロー紹介動画 (`hero-video.mp4` 1920×1080)**: [hero-video.mp4](./assets/hero-video.mp4)
- [x] **操作ウォークスルー動画 (`workforce-walkthrough.mp4` / `.webm`)**: [workforce-walkthrough.mp4](./assets/workforce-walkthrough.mp4) / [workforce-walkthrough.webm](./assets/workforce-walkthrough.webm)

---

## 4. 申請前リリースゲート (`pnpm run release:check`)

- [x] `npx -y pnpm run typecheck` がエラーゼロで通過
- [x] `npx -y pnpm run build` が成功し、`dist/ui/*.html`・`dist/data/*`・`dist/data/submission/*` が揃うこと
- [x] `npx -y pnpm run test` の全テストがグリーン（`35/35` ファイル・`340/340` テスト合格）
- [x] `npx -y pnpm run ingest:validate` が正常終了（`16/16` データセット合格）
- [x] `npx -y pnpm run release:check`（公開エディション健全性チェック `123/123` 合格・失敗 `0`）
- [x] `& "C:\Program Files\Git\bin\bash.exe" scripts/leak-scan.sh --public-strict`（Windows Git Bash）でリーク・非公開URLゼロを確認
- [x] 全 29 ツールに `readOnlyHint: true`・`destructiveHint: false`・`idempotentHint: true`・`openWorldHint: false`・`_meta.a2ui`（`a2ui://workforce/surface/{toolName}`）および日英/略称/JIS `01`〜`47` 柔軟入力正規化が付与されていること
- [x] 全 5 UI リソースが `csp: {}`（外部ネットワーク通信ゼロ）かつライト／ダークテーマ両対応であること

---

## 5. Cloud Run デプロイ＆エンドポイント疎通確認

```powershell
.\deploy\deploy-cloudrun.ps1 -ProjectId sugukurucorpsite -Target public
```

- [x] `japan-foreign-workforce-data` が `MCP_EDITION=public`・`--min-instances=1`・`--allow-unauthenticated` でデプロイ済み
- [x] `GET /health` が `200 OK` かつ `edition: "public"`, `service: "japan-foreign-workforce-data"` を返却
- [x] `GET /docs`, `GET /docs/claude-code`, `GET /docs/claude-api`, `GET /privacy`, `GET /terms` が `200 OK`（Antigravity / Claude Code / Claude API / A2UI `v1.0` 記載・日英対応・リークゼロ）かつ `GET /assets/hero-video.mp4` が `200` / `206` Byte-Range を返却
- [x] `GET /.well-known/mcp.json` が `200 OK`（`Access-Control-Allow-Origin: *`, `ui_resources` 5件, `a2ui_endpoints.version: "1.0"`）を返却
- [x] `GET /a2ui/catalog` ＆ `POST /a2ui/surface` が `200 OK`（A2UI `v1.0` `application/a2ui+json`）を返却
- [x] `GET /.well-known/openai-apps-challenge` が `200 OK` で有効なチャレンジトークンを返却
- [x] `OPTIONS /mcp` ＆ `OPTIONS /a2ui/surface` ＆ `GET /a2ui/catalog`（無認証 `public` モードでオープン CORS + `Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`）と `POST /mcp`（ステートレス単発実行 ＆ ステートフル `initialize` → `tools/list` 29件 → `resources/list` → `tools/call`）、単独 `GET /mcp`（即時 `405` / ブラウザ HTML `302 -> /docs`）が本番疎通済み

---

## 6. 各ディレクトリ提出ステータス（最終送信は人間承認）

- [ ] **Antigravity Marketplace (`Antigravity Plugin Interest Form`)**: Page 1〜4 入力＆ `Yes` 選択・下書き保存済み（[antigravity-marketplace-submission.md](./antigravity-marketplace-submission.md) に従い、ご本人確認の上で最終「送信」をクリック）
- [ ] **Claude Connectors Directory (`claude.ai/directory/manage`)**: [claude-connectors-submission.md](./claude-connectors-submission.md) に従い提出
- [ ] **OpenAI Platform Dashboard (`platform.openai.com`)**: [chatgpt-apps-submission.md](./chatgpt-apps-submission.md) に従い組織確認・提出
