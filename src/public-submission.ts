import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Hono } from "hono";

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
const allowedFiles = new Set<string>(["index.html", ...assetTypes.keys()]);

async function readSubmissionBytes(file: string): Promise<Buffer> {
  if (!allowedFiles.has(file)) {
    const err = new Error(`Disallowed submission file: ${file}`) as NodeJS.ErrnoException;
    err.code = "ENOENT";
    throw err;
  }

  try {
    return await readFile(new URL(`./data/submission/${file}`, import.meta.url));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    return await readFile(resolve(process.cwd(), "docs/submission/assets", file));
  }
}

async function serveSubmissionFile(file: string, contentType: string): Promise<Response> {
  try {
    const bytes = await readSubmissionBytes(file);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": contentType,
        "cache-control": contentType === "image/png" ? "public, max-age=3600" : "no-cache",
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

export function registerPublicSubmissionRoutes(app: Hono): void {
  app.get("/docs", () => serveSubmissionFile("index.html", "text/html; charset=utf-8"));
  app.get("/favicon.ico", () => serveSubmissionFile("app-icon-512.png", "image/png"));
  app.get("/assets/:file", (c) => {
    const file = c.req.param("file");
    const type = assetTypes.get(file);
    return type ? serveSubmissionFile(file, type) : c.notFound();
  });
}
