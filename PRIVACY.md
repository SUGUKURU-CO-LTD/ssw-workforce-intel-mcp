# プライバシーポリシー / Privacy Policy

**サービス名 / Service:** 日本の外国人雇用・賃金と単価データ (Japan Foreign Workforce Wage & Pricing Data) (`japan-foreign-workforce-data` / `ssw-workforce-intel-mcp`)\
**最終更新日 / Last Updated:** 2026-12-09\
**ライセンス / License:** Apache-2.0

---

## 日本語版 (Japanese Version)

### 1. 概要および適用範囲
**日本の外国人雇用・賃金と単価データ (Japan Foreign Workforce Wage & Pricing Data)**（`japan-foreign-workforce-data` / `ssw-workforce-intel-mcp`）は、日本の特定技能（SSW）労働市場統計、令和8年度（FY2026）地域別最低賃金コンプライアンス判定、公的賃金ベンチマーク、および派遣・支援事業の単価・収支シミュレーションを提供する、読み取り専用の Model Context Protocol (MCP) サーバー、MCP Apps スイート、および A2UI `v1.0` サービスです。

本プライバシーポリシーは、**Anthropic Software Directory Policy**、**OpenAI App Directory Privacy Guidelines**、および **Antigravity Marketplace Plugin Guidelines** に準拠して策定されています。

### 2. 入力データと運用ログ
- **入力データ:** 都道府県や業種などの集計条件を使用します。個人情報を入力しないでください。検知対象に一致する個人情報は拒否します。
- **本番の運用ログ:** Google Cloud Loggingに記録される時刻、応答ステータス、IPアドレス、ランダムなセッション識別子などを、アクセス頻度の制御、稼働監視、障害調査に使用します。当社の権限を持つ運用担当者とGoogle Cloudが必要な範囲で取り扱い、本番プロジェクトでは30日間保持されます。
- **利用者による管理:** MCPクライアントから `DELETE /mcp` を送信するとメモリ上のセッションを終了できます。記録の確認・削除のご相談は[お問い合わせ窓口](https://sugu-kuru.co.jp/contact)へご連絡ください。
- **AI 学習への非利用:** 本サーバーで処理されるクエリや入力値が、運営者による AI / 機械学習モデルの学習に利用されることは一切ありません。
- **Cookie・外部トラッキングの排除:** `/mcp` エンドポイント、Stateless A2UI `v1.0` エンドポイント（`/a2ui/catalog`, `/a2ui/surface`, `/a2ui/action`）、`/.well-known/mcp.json`、および 5 つの自己完結型 MCP App UI（すべて厳格な `csp: {}` 設定）は、Cookie や外部アナリティクスを一切使用せず、外部ネットワークへの通信を行いません。
- **読み取り専用ツールおよびプラグイン安全保証:** 全 29 ツールはすべて `readOnlyHint: true`、`destructiveHint: false`、`idempotentHint: true`、`openWorldHint: false`（公開エディション／外部ゲートウェイ未接続時）として実装されており、外部アカウントの変更や書き込み操作は一切行いません。また、無断データ持ち出しフック・ローカル設定の上書き・無許可のバイナリ実行も行いません。

### 3. ローカル NFKC PII ガードによる自動入力拒否
AI プロンプト等を通じた個人情報の誤送信を防ぐため、すべてのツール入力は実行前にサーバー内の NFKC 正規化済み PII ガード（`containsPiiInValue`）によってローカル検証されます。以下のパターンが文字列・配列・ネストされたオブジェクト内のいずれかに検出された場合、処理や保存を行わず即座に `isError: true`（`"PII detected in input"`）を返却して拒否します。
- 在留カード番号（英字2桁＋数字8桁＋英字2桁）
- パスポート番号（英字2桁＋数字7桁）
- マイナンバー（個人番号・12桁）
- インドネシア NIK（16桁）
- 電話番号（日本国内形式および `+81` 国際形式）
- メールアドレス

### 4. 利用する公的統計データソース
本サーバーの分析・試算は、すべて集計済みの非個人識別・政府公式統計および法定算定式に基づきます。
- **出入国在留管理庁（ISA）:** 特定技能在留外国人数統計（2026年6月末現在）、令和6〜10年度 受入れ見込数（2026年1月23日閣議決定・19分野）、登録支援機関登録簿、在留審査処理期間、特定技能評価試験実施状況
- **厚生労働省（MHLW）:** 令和8年度（FY2026）都道府県別地域別最低賃金、賃金構造基本統計調査（令和7年/2025年まで収録）、一般職業紹介状況
- **農林水産省（MAFF）:** 2025年農林業センサス、令和6年（2024年）生産農業所得統計
- **e-Stat（政府統計の総合窓口）:** 運営者が `ESTAT_APP_ID` を設定した場合のみ、公開統計テーブルを集計単位で取得
- **国際交流基金（JPF）・全国農業会議所（NCA）:** JFT-Basic および農業技能測定試験（ASAT）の公表合格率ベンチマーク
- **インドネシア移住労働者保護省（KP2MI / SISKOP2MI）:** 公表されている送出機関・供給枠に関する集計統計

### 5. セッション管理（ステートレス対応・4時間TTL）およびキャッシュ
- **ステートレス実行＆インメモリセッション TTL（4時間）:** `POST /mcp` はセッション状態を残さないステートレス単発実行（zero-persistence stateless）と、任意の `Mcp-Session-Id` によるメモリ上のみの一時セッションの両方に対応しています。一時セッションはサーバーの揮発性メモリ上でのみ管理され、無通信状態が **4時間** 継続すると 5 分間隔のリーパー処理により自動破棄されます。
- **集計統計キャッシュ:** インメモリ LRU キャッシュ（最大 500 件・TTL 24時間）は公的統計の集計結果のみを保持し、ユーザー識別子や PII は保持しません。
- **レート制限および CORS / Origin 検証:** 悪用防止のためメモリ上で IP ごとのスライディングウィンドウ・レート制限を実施します。無認証の公開エディション（`MCP_EDITION=public`）では `/mcp` および `/a2ui/*` でサードパーティの埋め込み・MCP クライアント向けにオープン CORS を許可し、認証付きモード（Bearer トークン設定時または非公開エディション）では `Origin` ヘッダ許可リスト検証（`403 forbidden_origin`）を厳格に適用します。

### 6. 免責事項およびお問い合わせ先
- **法的助言の非該当:** 本サーバーが出力する最低賃金判定、労働者派遣法第23条第5項マージン率、休業手当試算（労基法第12条・第26条）、補助金情報等は公的統計に基づく参考試算であり、社会保険労務士法・行政書士法・弁護士法に基づく個別具体的な法的助言または申請代行を構成するものではありません。
- **プライバシー・セキュリティお問い合わせ:** `info@sugu-kuru.co.jp`\
- **リポジトリ:** https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp

---

## English Version (For Directory Reviewers & International Users)

### 1. Overview & Scope
**日本の外国人雇用・賃金と単価データ (Japan Foreign Workforce Wage & Pricing Data)** (`japan-foreign-workforce-data` / `ssw-workforce-intel-mcp`) is a read-only Model Context Protocol (MCP) server, MCP Apps suite, and A2UI `v1.0` (`application/a2ui+json`) service providing aggregated Japanese labor market statistics, Specified Skilled Worker (SSW / 特定技能) capacity benchmarks, FY2026 prefectural minimum wage compliance checks, and service/dispatch unit-economics simulations.

This Privacy Policy is designed in alignment with the **Anthropic Software Directory Policy**, **OpenAI App Directory Privacy Guidelines**, and **Antigravity Marketplace Plugin Guidelines**.

### 2. Query inputs and operational logs
- **Query inputs:** Use aggregate inputs such as prefecture and industry. Do not enter personal information. The server rejects inputs matching recognized personal information patterns.
- **Production operational logs:** Google Cloud Logging may record request time, response status, client IP address, and randomly generated session identifiers for rate limiting, monitoring, and incident investigation. Authorized operations staff and Google Cloud handle these records as needed. The production project retains these logs for 30 days.
- **User controls:** An MCP client can send `DELETE /mcp` to close its in-memory session. For access or deletion requests, use our [support contact](https://sugu-kuru.co.jp/contact).
- **No Model Training:** Queries and inputs processed by this server are never used by the operator to train machine learning or AI models.
- **No Tracking or Cookies:** The MCP endpoint (`/mcp`), stateless A2UI `v1.0` endpoints (`/a2ui/catalog`, `/a2ui/surface`, `/a2ui/action`), discovery endpoint (`/.well-known/mcp.json`), and all 5 self-contained MCP App UIs (`csp: {}`) set zero tracking cookies, zero analytics pixels, and make zero outbound requests to third-party ad or telemetry networks.
- **Read-Only & Plugin Safety Guarantees:** Every tool exposed by this server is strictly read-only (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false` in the public/gateway-free edition). No external account mutations, database writes, unscoped egress hooks, local customization overrides, or silent binary/host modifications are performed.

### 3. Local NFKC PII Guard (Automatic Input Rejection)
To prevent accidental submission of sensitive personal data through AI prompts, every tool input is validated locally **before execution** via a recursive NFKC-normalized PII guard (`containsPiiInValue`):
- **Residence Card Numbers (在留カード番号):** `[A-Za-z]{2}\d{8}[A-Za-z]{2}`
- **Passport Numbers (旅券番号):** `[A-Za-z]{2}\d{7}`
- **Japanese MyNumber (個人番号・12桁):** 12-digit patterns (with or without hyphens/spaces)
- **Indonesian NIK (16桁):** 16-digit national identification numbers
- **Phone Numbers (電話番号):** Domestic and `+81` international Japanese phone formats
- **Email Addresses (メールアドレス):** Standard RFC-style email patterns

If any matching pattern is detected in any string, array, or nested object field, the request is **immediately rejected locally** with `isError: true` (`"PII detected in input"`), and the input payload is neither processed nor persisted.

### 4. Official Public Data Sources Only
All labor market benchmarks and pricing calculations rely solely on **aggregated, non-PII official public statistics** and statutory formulas:
- **Immigration Services Agency of Japan (ISA / 出入国在留管理庁):** SSW resident statistics (2026-06-30), FY2024–2028 19-field acceptance targets (Cabinet Decision of 2026-01-23), Registered Support Organization registry, COE processing times, and SSW skills evaluation exam statistics.
- **Ministry of Health, Labour and Welfare (MHLW / 厚生労働省):** FY2026 (令和8年度) regional minimum wages across all 47 prefectures, Basic Survey on Wage Structure (through 2025 / 令和7年), and Employment Referral Statistics.
- **Ministry of Agriculture, Forestry and Fisheries (MAFF / 農林水産省):** 2025 Census of Agriculture and Forestry and 2024 (令和6年) Agricultural Output Statistics.
- **e-Stat (Portal Site of Official Statistics of Japan):** Optional live public statistical queries when `ESTAT_APP_ID` is configured by the operator.
- **Japan Foundation (JPF / 国際交流基金) & National Chamber of Agriculture (NCA / 全国農業会議所):** Aggregated JFT-Basic and ASAT pass-rate benchmarks.
- **KP2MI / SISKOP2MI (Indonesia):** Publicly published aggregate Indonesian migrant worker agency counts and sending-capacity statistics.

### 5. Stateless Execution, Ephemeral Session Lifecycle & Caching
- **Stateless Execution & In-Memory Session TTL (4 Hours):** `POST /mcp` supports both zero-persistence stateless single-request execution and optional memory-only `Mcp-Session-Id` sessions. Ephemeral sessions are held exclusively in server volatile memory and automatically evicted after **4 hours** of inactivity by a background session reaper (running every 5 minutes). Active SSE streams are tracked in memory and cleaned up immediately upon disconnect or shutdown.
- **Aggregate Statistical Cache:** An in-memory LRU cache (max 500 entries, 24h TTL) caches **public aggregate statistical outputs only** (never user identities or PII). Optional operator-configured `GCS_CACHE_BUCKET` stores only these same public statistical aggregates.
- **Rate Limiting & CORS / Origin Policy:** Per-IP sliding-window rate limiting (in memory only) protects service availability. In unauthenticated `MCP_EDITION=public` mode, `/mcp` and `/a2ui/*` enable open CORS (`Access-Control-Allow-Origin` reflects `Origin` or `*`, exposing `Mcp-Session-Id, MCP-Protocol-Version`) to support third-party client hosts and embeds; in authenticated (Bearer token) or private mode, strict `ALLOWED_ORIGINS` allowlist verification (`403 forbidden_origin`) is enforced.

### 6. Optional Operator-Configured Integrations
When deployed by an independent operator:
- `ESTAT_APP_ID`: Queries public, non-PII aggregate tables from the official e-Stat API.
- `PUBLIC_MCP_JP_GATEWAY_URL`: Optional gateway for public subsidy (J-Grants) and corporate registry queries (no PII transmitted).
- `SLACK_WEBHOOK_URL`: Optional operational health notifications (e.g., upstream public API fetch failures); never transmits user queries or PII.

In the **Public Directory Edition (`MCP_EDITION=public`)**, authentication is disabled (public read-only), no internal corporate contract datasets are loaded, and only public benchmarks are served.

### 7. Statutory Disclaimer & Contact
- **Informational Purpose Only:** Outputs—including minimum wage compliance checks, statutory dispatch margin rates (Worker Dispatch Act Art. 23(5)), standby allowance estimates (Labor Standards Act Art. 12/26), and subsidy references—are informational estimates based on public statistics and do **not** constitute legal, tax, labor-and-social-security attorney (社会保険労務士), or administrative scrivener (行政書士) advice.
- **Contact / Vulnerability & Privacy Inquiries:** `info@sugu-kuru.co.jp`\
- **Project Repository:** https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp
