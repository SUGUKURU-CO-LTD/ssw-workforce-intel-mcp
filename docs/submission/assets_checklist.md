# Simultaneous Directory Submission Checklist (Claude Connectors & ChatGPT Apps)

本リポジトリを **Anthropic Claude Connectors Directory** および **OpenAI ChatGPT Apps Directory** へ同時申請するための統括チェックリストです。

---

## 1. パッケージ別ガイド & マニフェスト

- **Anthropic Claude Connectors Directory:** [claude-connectors-submission.md](file:///c:/Users/USER/ssw-workforce-intel-mcp/docs/submission/claude-connectors-submission.md)
- **OpenAI ChatGPT Apps Directory:** [chatgpt-apps-submission.md](file:///c:/Users/USER/ssw-workforce-intel-mcp/docs/submission/chatgpt-apps-submission.md)
- **OpenAI 機械可読マニフェスト:** [openai-app-manifest.json](file:///c:/Users/USER/ssw-workforce-intel-mcp/docs/submission/openai-app-manifest.json)
- **自動デプロイ・提出ランブック (`/goal` 用):** [AGENT_DEPLOY_AND_SUBMIT_PROMPT.md](file:///c:/Users/USER/ssw-workforce-intel-mcp/docs/submission/AGENT_DEPLOY_AND_SUBMIT_PROMPT.md)
- **Privacy Policy:** [PRIVACY.md](file:///c:/Users/USER/ssw-workforce-intel-mcp/PRIVACY.md) (`GET /privacy` でも同内容を配信)
- **Cloud Run デプロイスクリプト:** [deploy-cloudrun.ps1](file:///c:/Users/USER/ssw-workforce-intel-mcp/deploy/deploy-cloudrun.ps1)

---

## 2. 公開基本メタデータ (Public Edition: `MCP_EDITION=public`)

- **公開アプリ / コネクタ名:** `日本の外国人雇用・賃金と単価データ` *(末尾 `"MCP"` / `"プラグイン"` / `"コネクタ"` なし・`"公式"` なし)*
- **英語サブタイトル:** `Japan Foreign Workforce Wage & Pricing Data`
- **スラッグ / サービス名:** `japan-foreign-workforce-data`
- **ワンライナー（120文字 <= OpenAI 160文字 & Claude 200文字共通）:**
  `全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data.`
- **カテゴリ:** `Data & Analytics` / `Government & Public Data`
- **認証方式:** `None`（公開読み取り専用・認証なし）
- **ライセンス:** `Apache-2.0`
- **リポジトリ URL:** `https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp`

---

## 3. アイコン & スクリーンショット準備 (512x512 + 5枚・横幅 1000px 以上)

OS フレームやウィンドウ枠を含めず、MCP App / クライアント応答領域のみをクロップして用意します。

- [ ] **アプリアイコン (`512x512` PNG)**: `日本の外国人雇用・賃金と単価データ` を表す清潔で視認性の高いスクエアアイコン
- [ ] **1. Pricing Simulator (`pricing-simulator.html`)**: `intel_simulate_dispatch_unit_economics` 実行結果（令和8年度最低賃金判定・賃金ベンチマーク比較バー・月次収支スタック・派遣法第23条第5項マージン率）
- [ ] **2. Market Map (`market-map.html`)**: `intel_find_underserved_regions` 実行結果（47都道府県インラインSVGカルトグラム・ギャップスコア凡例）
- [ ] **3. Gap Dashboard (`gap-dashboard.html`)**: `intel_compare_prefectures` 実行結果（インラインSVG横棒グラフ比較）
- [ ] **4. Strategy Command (`intel-command.html`)**: `intel_find_branch_candidates_v2` / `intel_get_quota_status` 実行結果（19分野セレクタ・KPI・ランキング）
- [ ] **5. Statistics Table (`stats-table.html`)**: `intel_get_ssw_stats` 実行結果（ソート対応47都道府県テーブル・公的出典フッター）

---

## 4. 申請前リリースゲート (`pnpm run release:check`)

デプロイおよび申請提出前に、以下すべてがグリーン（終了コード `0`）であることを確認してください。

- [ ] `npx -y pnpm run typecheck` がエラーゼロで通過すること
- [ ] `npx -y pnpm run build` が成功し、`dist/ui/*.html`・`dist/data/*` が揃うこと
- [ ] `npx -y pnpm test` の全テストがグリーンであること
- [ ] `npx -y pnpm run ingest:validate` が正常終了すること
- [ ] `npx -y pnpm run release:check`（ビルド・テスト・公的データ検証・公開エディション健全性チェック）が通過すること
- [ ] `bash scripts/leak-scan.sh --public-strict` が `🎉 SUCCESS: No leaks found!` で終了すること（社内コードネーム・社内契約データ・外部 CDN URL の混入ゼロ確認）
- [ ] 全 29 ツールに `readOnlyHint: true` および `destructiveHint: false` が明示されていること
- [ ] 全 5 UI リソースが `csp: {}`（外部ネットワーク通信ゼロ）かつライト／ダークテーマ両対応であること

---

## 5. Cloud Run デプロイ＆エンドポイント疎通確認

```powershell
.\deploy\deploy-cloudrun.ps1 -ProjectId <YOUR_GCP_PROJECT_ID> -Target public -OpenAiChallengeToken "<TOKEN>"
```

- [ ] `japan-foreign-workforce-data` が `MCP_EDITION=public`・`--min-instances=1`・`--allow-unauthenticated` でデプロイ済みであること（自動スキャナの `<10s` タイムアウト回避）
- [ ] `GET /health` が `200 OK` かつ `edition: "public"`, `service: "japan-foreign-workforce-data"`, `mcpReady: true` を返すこと
- [ ] `GET /privacy` および `GET /terms` が `200 OK` の HTML（日本語優先＋Englishセクション）を返すこと
- [ ] `GET /.well-known/mcp.json` が `200 OK` で `name: "japan-foreign-workforce-data"`, `title: "日本の外国人雇用・賃金と単価データ"`, `title_en: "Japan Foreign Workforce Wage & Pricing Data"`, `privacy_policy: "/privacy"`, `terms_of_service: "/terms"`, 5つの `ui_resources` を含むこと
- [ ] `GET /.well-known/openai-apps-challenge` が `OPENAI_APPS_CHALLENGE` 設定時に `200`（トークン一致）、未設定時に `404` を返すこと
- [ ] `OPTIONS /mcp` が `Origin: https://claude.ai` および `Origin: https://chatgpt.com` に対して `204` + CORS ヘッダ（`Access-Control-Expose-Headers: Mcp-Session-Id`）を返すこと
- [ ] 5つのポジティブテストケースと 3つのネガティブ／安全性テストケース（PII 拒否・`expectedAnnualStandbyDays: 252`・未知産業エラー）がすべて期待どおり動作すること

---

## 6. 同時申請提出チェック

- [ ] **Claude Connectors Directory (`claude.ai/directory/manage`)**: `日本の外国人雇用・賃金と単価データ` (`japan-foreign-workforce-data`)・`/mcp`・`/privacy`・`/terms`・512x512アイコン・5枚スクリーンショット・3プロンプトを入力して提出
- [ ] **OpenAI Platform Dashboard (`platform.openai.com`)**: 組織／本人確認＆`/.well-known/openai-apps-challenge`検証完了後、`日本の外国人雇用・賃金と単価データ`（`"MCP"` なし）・`csp: {}` 注記・5ポジティブ＋3ネガティブテスト手順を入力して提出
