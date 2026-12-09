import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Context, Hono } from "hono";

const imageFiles = [
  "app-icon-512.png",
  "01-pricing-simulator.png",
  "02-market-map.png",
  "03-gap-dashboard.png",
  "04-intel-command.png",
  "05-stats-table.png",
];
const assetTypes = new Map(imageFiles.map((name) => [name, "image/png"]));
assetTypes.set("workforce-walkthrough.webm", "video/webm");
assetTypes.set("workforce-walkthrough.mp4", "video/mp4");
assetTypes.set("hero-video.mp4", "video/mp4");
const allowedFiles = new Set<string>(["index.html", ...assetTypes.keys()]);
const assetCache = new Map<string, Buffer>();

async function readSubmissionBytes(file: string): Promise<Buffer> {
  if (!allowedFiles.has(file)) {
    const err = new Error(`Disallowed submission file: ${file}`) as NodeJS.ErrnoException;
    err.code = "ENOENT";
    throw err;
  }

  const cached = assetCache.get(file);
  if (cached) {
    return cached;
  }

  let loaded: Buffer;
  try {
    loaded = await readFile(new URL(`./data/submission/${file}`, import.meta.url));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    loaded = await readFile(resolve(process.cwd(), "docs/submission/assets", file));
  }
  assetCache.set(file, loaded);
  return loaded;
}

type ParsedByteRange =
  | { ok: true; start: number; end: number }
  | { ok: false };

function parseByteRange(rangeHeader: string, total: number): ParsedByteRange {
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) {
    return { ok: false };
  }
  const [, startStr = "", endStr = ""] = match;
  if ((startStr === "" && endStr === "") || total === 0) {
    return { ok: false };
  }

  if (startStr === "") {
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) {
      return { ok: false };
    }
    const start = Math.max(0, total - suffixLen);
    return { ok: true, start, end: total - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= total) {
    return { ok: false };
  }

  if (endStr === "") {
    return { ok: true, start, end: total - 1 };
  }

  const rawEnd = Number(endStr);
  if (!Number.isSafeInteger(rawEnd) || rawEnd < start) {
    return { ok: false };
  }
  return { ok: true, start, end: Math.min(rawEnd, total - 1) };
}

async function serveHtmlSubmissionFile(c: Context, file: string): Promise<Response> {
  try {
    const bytes = await readSubmissionBytes(file);
    const isHead = c.req.method === "HEAD";
    return new Response(isHead ? null : new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-length": String(bytes.byteLength),
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
        "access-control-allow-origin": "*",
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new Response("Not Found", { status: 404 });
    }
    throw error;
  }
}

async function serveAssetFile(c: Context, file: string, contentType: string): Promise<Response> {
  try {
    const bytes = await readSubmissionBytes(file);
    const total = bytes.byteLength;
    const isHead = c.req.method === "HEAD";
    const baseHeaders: Record<string, string> = {
      "content-type": contentType,
      "accept-ranges": "bytes",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "Content-Length, Content-Range, Accept-Ranges",
    };

    const rangeHeader = c.req.header("range");
    if (rangeHeader !== undefined) {
      const parsed = parseByteRange(rangeHeader, total);
      if (!parsed.ok) {
        return new Response(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            "content-range": `bytes */${total}`,
          },
        });
      }
      const slice = bytes.subarray(parsed.start, parsed.end + 1);
      return new Response(isHead ? null : new Uint8Array(slice), {
        status: 206,
        headers: {
          ...baseHeaders,
          "content-range": `bytes ${parsed.start}-${parsed.end}/${total}`,
          "content-length": String(slice.byteLength),
        },
      });
    }

    return new Response(isHead ? null : new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...baseHeaders,
        "content-length": String(total),
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new Response("Not Found", { status: 404 });
    }
    throw error;
  }
}

export function registerPublicSubmissionRoutes(app: Hono): void {
  for (const docsRoute of [
    "/docs",
    "/docs/",
    "/docs/claude-code",
    "/docs/claude-code/",
    "/docs/claude-api",
    "/docs/claude-api/",
  ] as const) {
    app.on(["GET", "HEAD"], docsRoute, (c) => serveHtmlSubmissionFile(c, "index.html"));
  }
  app.on(["GET", "HEAD"], "/favicon.ico", (c) =>
    serveAssetFile(c, "app-icon-512.png", "image/png"),
  );
  app.options("/assets/:file", () =>
    new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, If-Range, Content-Type, Accept",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
        "Access-Control-Max-Age": "86400",
      },
    }),
  );
  app.on(["GET", "HEAD"], "/assets/:file", (c) => {
    const file = c.req.param("file");
    const type = assetTypes.get(file);
    return type ? serveAssetFile(c, file, type) : c.notFound();
  });
}
