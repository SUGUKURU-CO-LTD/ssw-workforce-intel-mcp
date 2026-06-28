/**
 * アルファベット氏名の完全正規化処理
 * 1. 大文字に統一
 * 2. 全角英数字を半角に変換
 * 3. 連続するスペースや記号を徹底的に排除・トリミング
 */
export function normalizeEnglishName(rawName: string): string {
  if (!rawName) return "";
  return rawName
    .toUpperCase()
    // 全角英数字・全角スペースを半角に置換
    .replace(/[\uFF21-\uFF5A\uFF01-\uFF3A]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)
    )
    .replace(/　/g, " ")
    // アルファベットとスペース以外の記号（カンマ、ドット等）を排除
    .replace(/[^A-Z\s]/g, "")
    // 連続するスペースを半角スペース1個に統合
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 企業・農家名などの表記揺れパターンを事前にクリアする前処理
 * 「(株)」や「(有)」、特殊記号、スペースの除去
 */
export function sanitizeClientName(name: string): string {
  if (!name) return "";
  return name
    .replace(/\(Ref\)/gi, "") // 参照マークの除去
    .replace(/[\(\)（）]/g, "") // カッコの除去
    .replace(/(株|有限会社|有|株式会社|合同会社|合名会社)/g, "") // 会社法人の略称・正式名称をトリム
    .replace(/[\s　]+/g, "") // スペース除去
    .toUpperCase()
    .trim();
}

/**
 * スペースを完全に排除した超厳密比較用ハッシュキー生成（"MUHAMMAD SULAIMAN DERMAWAN" -> "MUHAMMADSULAIMANDERMAWAN"）
 */
export function generateStrictSearchKey(normalizedName: string): string {
  if (!normalizedName) return "";
  return normalizedName.replace(/\s/g, "");
}
