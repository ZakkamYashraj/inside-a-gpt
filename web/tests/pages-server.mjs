// Serves dist/ the way GitHub Pages serves a project site: only under
// /inside-a-gpt/, static files only, and without the isolation headers.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const PREFIX = "/inside-a-gpt/";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

// With --test-files, the browser test can also read the golden data and the
// float32 model. Neither is part of the published site.
const mounts = process.argv.includes("--test-files")
  ? { "__test__/golden/": join(root, "../fixtures/golden"), "__test__/build/": join(root, "../export/build") }
  : {};

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (!path.startsWith(PREFIX)) return response.writeHead(404).end("Not found");
  let rest = path.slice(PREFIX.length) || "index.html";
  let base = join(root, "dist");
  for (const [mount, directory] of Object.entries(mounts)) {
    if (rest.startsWith(mount)) [base, rest] = [directory, rest.slice(mount.length)];
  }
  const file = normalize(join(base, rest));
  try {
    if (!file.startsWith(base + sep) || !statSync(file).isFile()) throw new Error("missing");
  } catch {
    return response.writeHead(404).end("Not found");
  }
  response.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    "Content-Length": statSync(file).size,
  });
  createReadStream(file).pipe(response);
}).listen(process.env.PORT ?? 4173, "127.0.0.1");
