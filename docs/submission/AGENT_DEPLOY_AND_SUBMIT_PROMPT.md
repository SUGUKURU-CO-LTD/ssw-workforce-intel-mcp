# End-to-End Deploy & Directory Submission Runbook (`/goal` Agent Prompt)

以下のプロンプト（または手順）を `/goal` コマンドで実行すると、プリフライト検証から Cloud Run デプロイ、ライブ HTTP 検証、アセット準備（512×512 アイコン＋1000px以上スクリーンショット5枚）、および **Claude Connectors Directory (`claude.ai/directory/manage`)** / **OpenAI Platform (`platform.openai.com`)** へのブラウザ申請準備（ログイン・本人確認・最終送信時は人間承認のため一時停止）までを一気通貫で実施できます。

---

## Copy-Paste `/goal` Prompt

```text
/goal c:\Users\USER\ssw-workforce-intel-mcp を公開エディション（MCP_EDITION=public）として Cloud Run にデプロイし、Claude Connectors Directory と OpenAI ChatGPT Apps Directory の同時提出準備・申請入力を完了してください。

【統一ブランド情報（厳守）】
- Display Name (アプリ / コネクタ名): 日本の外国人雇用・賃金と単価データ
- English Subtitle (レビュアー向け副題): Japan Foreign Workforce Wage & Pricing Data
- Slug / Cloud Run Service Name: japan-foreign-workforce-data
- Short Summary (122文字): 全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data.
- 命名規約チェック: Display Name は末尾に "MCP"・"プラグイン"・"コネクタ" を含めず、"公式" も含めないこと。

【フェーズ 1: ローカル・プリフライト検証（すべて exit 0 必須）】
1. 以下を順番に実行し、1件でも失敗したら原因を修正して再検証する:
   - npx -y pnpm run typecheck
   - npx -y pnpm run build
   - npx -y pnpm run test -- --no-color (34/34 ファイル・331/331 テスト合格)
   - npx -y pnpm run ingest:validate (16/16 データセット合格)
   - npx -y pnpm run release:check (118/118 合格)
   - Windows Git Bash: `& "C:\Program Files\Git\bin\bash.exe" scripts/leak-scan.sh --public-strict` (Linux/macOS: `bash scripts/leak-scan.sh --public-strict`。社内名称・非公開URLゼロを確認)

【フェーズ 2: Google Cloud Run デプロイ (`japan-foreign-workforce-data`)】
1. `gcloud auth list` および `gcloud config get-value project` で認証済み GCP プロジェクトを確認する（未ログインや ProjectId 不明の場合はユーザーに確認して一時停止）。
2. OpenAI Platform 側でドメイン検証トークン（`OPENAI_APPS_CHALLENGE`）が既に発行されている場合は `-OpenAiChallengeToken` として渡し、未発行の場合はまずトークンなしでデプロイし、フェーズ 5 でトークン取得後に環境変数反映のため再デプロイする:
   ```powershell
   .\deploy\deploy-cloudrun.ps1 -ProjectId <GCP_PROJECT_ID> -Target public [-OpenAiChallengeToken "<TOKEN>"]
   ```
3. `--min-instances=1`・`--allow-unauthenticated`・`MCP_EDITION=public` でデプロイされた本番 URL (`https://japan-foreign-workforce-data-...a.run.app`) を取得する。

【フェーズ 3: ライブ HTTP, MCP & A2UI v1.0 プロトコル疎通確認】
デプロイ済み本番 URL に対して実通信テストを実行し、全項目 200 OK / 期待レスポンスを確認する:
1. `GET /health` -> `200`, `edition: "public"`, `service: "japan-foreign-workforce-data"`, `mcpReady: true`
2. `GET /.well-known/mcp.json` -> `200`, `Access-Control-Allow-Origin: *`, `name: "japan-foreign-workforce-data"`, `title: "日本の外国人雇用・賃金と単価データ"`, `title_en: "Japan Foreign Workforce Wage & Pricing Data"`, `privacy_policy: "/privacy"`, `terms_of_service: "/terms"`, 5 `ui_resources`, `a2ui_resources`, `a2ui_endpoints` (`version: "1.0"`)
3. `GET /a2ui/catalog` & `POST /a2ui/surface` -> `200`, `version: "1.0"`, `application/a2ui+json`
4. `GET /.well-known/openai-apps-challenge` -> トークン設定時は `200`（トークン文字列完全一致）、未設定時は `404`
5. `GET /docs`, `GET /privacy` & `GET /terms` -> `200 text/html`, `<html lang="ja">`, 日本語セクションが先頭・English セクションが2番目
6. `OPTIONS /mcp` & `OPTIONS /a2ui/surface` (`Origin: https://claude.ai`, `https://chatgpt.com`, および第三者埋め込み Origin) -> `204` + `Access-Control-Allow-Origin` + `Access-Control-Expose-Headers: Mcp-Session-Id, MCP-Protocol-Version`。単独 `GET /mcp` -> 即時 `405`（`Accept: text/html` は `302 -> /docs`）。
7. `POST /mcp`（ステートレス単発実行 + ステートフル `initialize` -> `tools/list` 29ツール全件 `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` + 日英/略称/JIS `01`〜`47` 入力 + 5ポジティブテスト + 3ネガティブテスト）:
   - docs/submission/openai-app-manifest.json の `reviewTestCases.positive` (5件) が `isError` なしで成功すること
   - `reviewTestCases.negative` (3件: PII入力拒否・`expectedAnnualStandbyDays: 252`・未知産業エラー) がすべて `isError: true` で安全拒否されること
   - レスポンスに社内固有名称が一切含まれないこと

【フェーズ 4: 公開用ビジュアルアセット生成（512x512 アイコン + 1000px以上スクリーンショット5枚）】
1. 512x512 PNG アプリアイコンを生成・保存する（例: `docs/submission/assets/app-icon-512.png`）。
2. `src/ui/`（またはビルド済み `dist/ui/`）の 5 つの HTML (`pricing-simulator.html`, `market-map.html`, `gap-dashboard.html`, `intel-command.html`, `stats-table.html`) に実ツール結果 JSON を注入してヘッドレスブラウザでレンダリングし、OS ウィンドウ枠なし・横幅 `>= 1000px` で 5 枚のクリーンな PNG スクリーンショットを保存する（例: `docs/submission/assets/01-pricing-simulator.png` 〜 `05-stats-table.png`）。
3. 画像解像度（512x512 および横幅 >= 1000px）と表示内容（文字化け・途切れ・古いブランド名の残存がないこと）を目視確認する。

【フェーズ 5: Claude Connectors & OpenAI Platform ブラウザ提出】
※ 認証・本人確認・2FA・課金/組織設定・最終 Submit ボタンの押下は自動突破せず、必ずユーザーに明示報告して一時停止すること。
1. **Claude Connectors Directory (`https://claude.ai/directory/manage`)**:
   - 未ログインの場合はログイン画面で一時停止し、ユーザーにログイン完了を依頼する。
   - フォーム入力（`docs/submission/claude-connectors-submission.md` 準拠）:
     - Connector Name: `日本の外国人雇用・賃金と単価データ`
     - Slug: `japan-foreign-workforce-data`
     - Short Summary: 122文字共通ワンライナー
     - Full Description: 日本語優先＋`--- [English Overview for Reviewers & Global Users] ---`
     - MCP Server URL: `https://<CLOUD_RUN_URL>/mcp`
     - Auth: `None`
     - Privacy Policy: `https://<CLOUD_RUN_URL>/privacy`
     - Terms of Use: `https://<CLOUD_RUN_URL>/terms`
     - 5枚スクリーンショット＋3つの Showcase Prompts を入力し、インスペクタで 29 ツールと 5 UI を確認。
   - **最終「Submit」直前で一時停止**し、ユーザーの最終確認を得てから提出する。
2. **OpenAI Platform (`https://platform.openai.com/`)**:
   - 未ログインまたは組織本人確認（Organization / Identity Verification）が未完了の場合は、そこでクリーンに一時停止してユーザーへ案内する。
   - ドメイン検証トークンが発行された場合は、Cloud Run に `-OpenAiChallengeToken "<TOKEN>"` で再デプロイし、`GET https://<CLOUD_RUN_URL>/.well-known/openai-apps-challenge` が `200` で一致することを確認してから検証を実行する。
   - `docs/submission/chatgpt-apps-submission.md` および `docs/submission/openai-app-manifest.json` に従い、App Name (`日本の外国人雇用・賃金と単価データ`)・122文字 Short Summary・日英 Full Description・`csp: {}` 注記・5ポジティブ＋3ネガティブテスト手順・512x512 アイコン・5枚スクリーンショットを入力する。
   - **最終「Submit」直前で一時停止**し、ユーザーの最終確認を得てから提出する。
3. **Antigravity Marketplace (`Antigravity Plugin Interest Form`)**:
   - `plugins/japan-foreign-workforce-data/`（`plugin.json`, `mcp_config.json` [`"serverUrl"` + 5 `eager: true` ツール], `skills/`, `rules/AGENTS.md`, `assets/logo.png`）が GitHub `main` に公開されていることを確認する。
   - `docs/submission/antigravity-marketplace-submission.md` に従い 4 ページを入力し、**最終「送信」直前で一時停止**してユーザー確認後に提出する。
```
