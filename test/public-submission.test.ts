import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { registerPublicSubmissionRoutes } from "../src/public-submission.js";

function createSubmissionApp(): Hono {
  const testApp = new Hono();
  registerPublicSubmissionRoutes(testApp);
  return testApp;
}

describe("public submission routes (src/public-submission.ts)", () => {
  const testApp = createSubmissionApp();
  const heroDiskBytes = readFileSync(resolve(process.cwd(), "docs/submission/assets/hero-video.mp4"));
  const total = heroDiskBytes.byteLength;

  it("GET /assets/hero-video.mp4 が 200, Content-Length, Accept-Ranges, CORS ヘッダーを返す", async () => {
    const res = await testApp.request("/assets/hero-video.mp4");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("content-length")).toBe(String(total));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const aceh = res.headers.get("access-control-expose-headers") ?? "";
    expect(aceh).toContain("Content-Length");
    expect(aceh).toContain("Content-Range");
    expect(aceh).toContain("Accept-Ranges");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");

    const body = Buffer.from(await res.arrayBuffer());
    expect(body.byteLength).toBe(total);
  });

  it("HEAD /assets/hero-video.mp4 が 200 と Content-Length のみ（空ボディ）、Range 付き HEAD で 206/416（空ボディ）を返す", async () => {
    const res = await testApp.request("/assets/hero-video.mp4", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("content-length")).toBe(String(total));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect((await res.arrayBuffer()).byteLength).toBe(0);

    const rangeHead = await testApp.request("/assets/hero-video.mp4", {
      method: "HEAD",
      headers: { Range: "bytes=0-1023" },
    });
    expect(rangeHead.status).toBe(206);
    expect(rangeHead.headers.get("content-range")).toBe(`bytes 0-1023/${total}`);
    expect(rangeHead.headers.get("content-length")).toBe("1024");
    expect((await rangeHead.arrayBuffer()).byteLength).toBe(0);

    const badRangeHead = await testApp.request("/assets/hero-video.mp4", {
      method: "HEAD",
      headers: { Range: "bytes=999999999-" },
    });
    expect(badRangeHead.status).toBe(416);
    expect(badRangeHead.headers.get("content-range")).toBe(`bytes */${total}`);
    expect((await badRangeHead.arrayBuffer()).byteLength).toBe(0);
  });

  it("GET /assets/hero-video.mp4 が RFC 9110 Range (start-end / start- / -suffixLen) で 206 Partial Content を返す", async () => {
    const r1 = await testApp.request("/assets/hero-video.mp4", {
      headers: { Range: "bytes=0-1023" },
    });
    expect(r1.status).toBe(206);
    expect(r1.headers.get("content-range")).toBe(`bytes 0-1023/${total}`);
    expect(r1.headers.get("content-length")).toBe("1024");
    expect(r1.headers.get("accept-ranges")).toBe("bytes");
    expect(Buffer.from(await r1.arrayBuffer()).equals(heroDiskBytes.subarray(0, 1024))).toBe(true);

    const openStart = total - 256;
    const r2 = await testApp.request("/assets/hero-video.mp4", {
      headers: { Range: `bytes=${openStart}-` },
    });
    expect(r2.status).toBe(206);
    expect(r2.headers.get("content-range")).toBe(`bytes ${openStart}-${total - 1}/${total}`);
    expect(r2.headers.get("content-length")).toBe("256");
    expect(Buffer.from(await r2.arrayBuffer()).equals(heroDiskBytes.subarray(openStart))).toBe(true);

    const r3 = await testApp.request("/assets/hero-video.mp4", {
      headers: { Range: "bytes=-512" },
    });
    expect(r3.status).toBe(206);
    expect(r3.headers.get("content-range")).toBe(`bytes ${total - 512}-${total - 1}/${total}`);
    expect(r3.headers.get("content-length")).toBe("512");
    expect(Buffer.from(await r3.arrayBuffer()).equals(heroDiskBytes.subarray(total - 512))).toBe(
      true,
    );

    const clampStart = total - 10;
    const r4 = await testApp.request("/assets/hero-video.mp4", {
      headers: { Range: `bytes=${clampStart}-${total + 999}` },
    });
    expect(r4.status).toBe(206);
    expect(r4.headers.get("content-range")).toBe(`bytes ${clampStart}-${total - 1}/${total}`);
    expect(r4.headers.get("content-length")).toBe("10");
  });

  it("GET /assets/hero-video.mp4 が不正/範囲外 Range に 416 Range Not Satisfiable を返す", async () => {
    for (const badRange of [
      `bytes=${total}-`,
      "bytes=999999999-",
      "bytes=200-100",
      "bytes=invalid",
      "bytes=-0",
      "bytes=-",
    ]) {
      const res = await testApp.request("/assets/hero-video.mp4", {
        headers: { Range: badRange },
      });
      expect(res.status, badRange).toBe(416);
      expect(res.headers.get("content-range"), badRange).toBe(`bytes */${total}`);
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
    }
  });

  it("OPTIONS /assets/hero-video.mp4 が 204 と Range 対応 CORS ヘッダーを返す", async () => {
    const res = await testApp.request("/assets/hero-video.mp4", { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("GET");
    expect(res.headers.get("access-control-allow-methods")).toContain("HEAD");
    expect(res.headers.get("access-control-allow-methods")).toContain("OPTIONS");
    const allowHeaders = res.headers.get("access-control-allow-headers") ?? "";
    expect(allowHeaders).toContain("Range");
    expect(allowHeaders).toContain("If-Range");
    const exposeHeaders = res.headers.get("access-control-expose-headers") ?? "";
    expect(exposeHeaders).toContain("Content-Length");
    expect(exposeHeaders).toContain("Content-Range");
    expect(exposeHeaders).toContain("Accept-Ranges");
    expect(res.headers.get("access-control-max-age")).toBe("86400");
  });

  it("GET /assets/workforce-walkthrough.mp4 が 200 video/mp4 を返す", async () => {
    const res = await testApp.request("/assets/workforce-walkthrough.mp4");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("GET / HEAD /docs, /docs/claude-code, /docs/claude-api（末尾スラッシュ含む）が 200 text/html; charset=utf-8 を返す", async () => {
    for (const route of [
      "/docs",
      "/docs/",
      "/docs/claude-code",
      "/docs/claude-code/",
      "/docs/claude-api",
      "/docs/claude-api/",
    ] as const) {
      const getRes = await testApp.request(route);
      expect(getRes.status, route).toBe(200);
      expect(getRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
      const html = await getRes.text();
      expect(html).toContain("/assets/hero-video.mp4");
      expect(html).toContain('id="claude-code"');
      expect(html).toContain('id="claude-api"');
      expect(html).toContain("mcp-client-2025-11-20");
      expect(html).toContain("claude mcp add --transport http");

      const headRes = await testApp.request(route, { method: "HEAD" });
      expect(headRes.status, `HEAD ${route}`).toBe(200);
      expect(headRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(Number(headRes.headers.get("content-length"))).toBeGreaterThan(0);
      expect((await headRes.arrayBuffer()).byteLength).toBe(0);
    }
  });
});
