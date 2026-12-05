/**
 * PII ガード（NFKC 正規化・再帰走査・非誤検知）のテスト。
 * Unit tests for PII guard (NFKC normalization, recursive value scan, non-false-positives).
 */

import { describe, expect, it } from "vitest";
import { containsPii, containsPiiInValue, detectPiiInText } from "../../src/security/pii-guard.js";

describe("containsPii / detectPiiInText", () => {
  it("全角数字・全角英字（NFKC 正規化後）の PII を検知する", () => {
    expect(containsPii("０９０－１２３４－５６７８")).toBe(true);
    expect(containsPii("＋８１－９０－１２３４－５６７８")).toBe(true);
    expect(containsPii("ａｂ１２３４５６７８ｃｄ")).toBe(true);
    expect(containsPii("１２３４－５６７８－９０１２")).toBe(true);
  });

  it("小文字のパスポート番号・在留カード番号を検知する", () => {
    const resPassport = detectPiiInText("ab1234567");
    expect(resPassport.detected).toBe(true);
    expect(resPassport.reason).toContain("passportNumber");

    const resCard = detectPiiInText("xy12345678zw");
    expect(resCard.detected).toBe(true);
    expect(resCard.reason).toContain("residenceCardNumber");
  });

  it("ハイフン・スペース区切りの 12 桁マイナンバーを検知する", () => {
    expect(containsPii("123456789012")).toBe(true);
    expect(containsPii("1234-5678-9012")).toBe(true);
    expect(containsPii("1234 5678 9012")).toBe(true);
    expect(containsPii("1234−5678−9012")).toBe(true); // U+2212 minus sign
  });

  it("+81 国際電話番号・国内電話番号・メールアドレスを検知する", () => {
    expect(containsPii("+81-90-1234-5678")).toBe(true);
    expect(containsPii("+81 3 1234 5678")).toBe(true);
    expect(containsPii("090-1234-5678")).toBe(true);
    expect(containsPii("tanaka.taro@sugukuru.example.jp")).toBe(true);
  });

  it("インドネシア 16 桁 NIK を検知する", () => {
    const res = detectPiiInText("NIK: 3201234567890123");
    expect(res.detected).toBe(true);
    expect(res.reason).toContain("indonesianNik");
  });

  it("13 桁法人番号や 0003448237 形式の 10 桁 e-Stat statsDataId を誤検知しない", () => {
    // 13-digit NTA Corporate Numbers
    expect(containsPii("1234567890123")).toBe(false);
    expect(containsPii("9010001123456")).toBe(false);

    // 10-digit e-Stat statsDataIds starting with 000
    expect(containsPii("0003448237")).toBe(false);
    expect(containsPii("0004019123")).toBe(false);
    expect(containsPii("statsDataId=0003448237")).toBe(false);

    // Normal Japanese prefecture / industry inputs
    expect(containsPii("鹿児島県 農業 2026年")).toBe(false);
  });
});

describe("containsPiiInValue", () => {
  it("ネストされたオブジェクト・配列内の PII を再帰的に検知する", () => {
    const resObj = containsPiiInValue({
      prefecture: "熊本県",
      nested: {
        items: [{ note: "連絡先 test@example.com" }],
      },
    });
    expect(resObj.detected).toBe(true);
    expect(resObj.reason).toContain('at "nested"');

    const resArray = containsPiiInValue({
      cropTypes: ["キャベツ", "3201234567890123"],
    });
    expect(resArray.detected).toBe(true);
    expect(resArray.reason).toContain("[1]");
  });

  it("循環参照やプリミティブ値でも無限ループせず安全に動作する", () => {
    const cyclic: Record<string, unknown> = { prefecture: "宮崎県" };
    cyclic.self = cyclic;

    expect(containsPiiInValue(cyclic).detected).toBe(false);
    expect(containsPiiInValue(12345).detected).toBe(false);
    expect(containsPiiInValue(1 / 3).detected).toBe(false);
    expect(containsPiiInValue(null).detected).toBe(false);
  });

  it("不可視文字・Unicode ダッシュ・括弧付き電話番号を検知する", () => {
    expect(containsPii("090\u200B-1234\u2060-5678")).toBe(true);
    expect(containsPii("1234\u00AD5678\uFEFF9012")).toBe(true);
    expect(containsPii("090\u30FC1234\u30FC5678")).toBe(true);
    expect(containsPii("03(1234)5678")).toBe(true);
    expect(containsPii("(03) 1234-5678")).toBe(true);
    expect(containsPii("+81(0)90-1234-5678")).toBe(true);
  });

  it("数値/BigInt・オブジェクトキー内の PII を検知し、キー文字列をエラー理由にエコーしない", () => {
    expect(containsPiiInValue({ num: 123456789012 }).detected).toBe(true);
    expect(containsPiiInValue({ nik: 3201234567890123n }).detected).toBe(true);

    const keyPii = containsPiiInValue({ "secret.user@example.com": "value" });
    expect(keyPii.detected).toBe(true);
    expect(keyPii.reason).toContain("in object key");
    expect(keyPii.reason).not.toContain("secret.user@example.com");
  });

  it("過度に深いネストを安全側（detected: true）で拒否する", () => {
    let deep: Record<string, unknown> = { ok: "愛知県" };
    for (let i = 0; i < 40; i++) {
      deep = { child: deep };
    }
    const res = containsPiiInValue(deep);
    expect(res.detected).toBe(true);
    expect(res.reason).toContain("depth");
  });
});
