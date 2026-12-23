// Static fixture server for NSH manual checks; replaces `python3 -m
// http.server`. Usage: bun serve-fixtures.ts [port] [directory].
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const port = Number(process.argv[2] ?? 8371);
const directory = path.resolve(process.argv[3] ?? "fixtures");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

Bun.serve({
  port,
  async fetch(request) {
    const url = new URL(request.url);
    let file = path.normalize(
      path.join(directory, decodeURIComponent(url.pathname)),
    );
    if (!file.startsWith(directory))
      return new Response("forbidden", { status: 403 });
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) file = path.join(file, "index.html");
    const body = await readFile(file).catch(() => null);
    if (!body) return new Response("not found", { status: 404 });
    return new Response(body, {
      headers: {
        "content-type": types[path.extname(file)] ?? "application/octet-stream",
      },
    });
  },
});
console.log(`serving ${directory} at http://127.0.0.1:${port}/`);
