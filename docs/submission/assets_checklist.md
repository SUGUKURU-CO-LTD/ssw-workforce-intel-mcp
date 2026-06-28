# Anthropic Connectors Directory 申請アセット準備ガイド

本リポジトリ (`ssw-workforce-intel-mcp`) を Anthropic Connectors Directory に申請するにあたり、必要となる提出アセットとチェックリストです。

---

## 1. 申請基本情報

- **コネクタ名 (Name)**: `ssw-workforce-intel-mcp` (または `Workforce Intelligence MCP`)
- **説明 (Description)**:
  - 特定技能在留外国人の労働市場データおよび地域別需給ギャップ分析を提供するMCPサーバー。e-Statなどの公的データを基盤とします。
  - MCP server providing workforce and labor market analysis for Specified Skilled Workers (SSW) in Japan, powered by official e-Stat demographics.
- **カテゴリ**: `Data & Analytics` / `Government & Public Data`
- **リポジトリURL**: `https://github.com/sugukurukabe/ssw-workforce-intel-mcp` (仮)
- **ライセンス**: Apache-2.0

---

## 2. 準備するアセット (docs/submission/)

### 📷 スクリーンショット (3〜5枚)
- **要件**:
  - 横幅 1000px 以上
  - 枠線やOSフレームを含めず、MCP Client/App 応答のレンダリング結果部分のみをクロップ
- **推奨撮影画面**:
  1. `ui://ssw-workforce-intel-mcp/market-map.html` の市場マップ表示画面
  2. `ui://ssw-workforce-intel-mcp/gap-dashboard.html` の棒グラフ表示画面
  3. `ui://ssw-workforce-intel-mcp/intel-command.html` の戦略司令塔画面
  4. `intel_find_underserved_regions` または `intel_get_ssw_stats` のツール実行結果（マークダウンテキスト応答）

### 📝 例示プロンプト (3例)
Claude等に入力して本サーバーの能力をアピールするための推奨プロンプト例です。

1. **特定技能の地域需給ギャップ調査**:
   > 「農業分野で登録支援機関が手薄な（需給ギャップが大きい）都道府県を上から5つ探して、ギャップスコアとその要因を教えてください。」
2. **特定技能分野の横断比較**:
   > 「介護、外食、素形材産業の3分野について、全国の在留者数と競合密度を比較表にまとめてください。」
3. **戦略的な支部進出シグナルの検出**:
   > 「特定技能の受け入れ見込み数（枠）に十分な余裕があり、かつ支援機関が極端に不足している地域（支部候補地）を推薦してください。」

---

## 3. 申請前のセルフチェックリスト

- [ ] リポジトリの公開範囲が **Public** になっていること
- [ ] 機密情報（社内コードネーム、`.env`、APIキー等）のリークが一切ないこと（`./scripts/leak-scan.sh` が `SUCCESS` になること。除外キーワード一覧は同スクリプト内 `KEYWORDS` 配列を参照）
- [ ] ツールに適切な `title` と `readOnlyHint: true` などのアノテーションが付与されていること
- [ ] テスト (`pnpm test`) がすべてグリーンで通過すること
