import { strict as assert } from "node:assert";

const html = await Bun.file(
  new URL("../fixtures/page.html", import.meta.url),
).text();
const links = `<nav>
  <a href="/lagoon">Lagoon</a><a href="/reef">Reef</a>
  <a href="/redirect">Redirect</a><a href="/reef" target="_blank">New tab</a>
  <a href="/slow">Slow page</a><a href="fishkit-invalid://deny">Denied scheme</a>
</nav>
<p id="storage">Storage unavailable</p>
<script>
  try {
    const count = Number(localStorage.getItem("fishkit.visits") || 0) + 1;
    localStorage.setItem("fishkit.visits", String(count));
    document.getElementById("storage").textContent = "Visits in this profile: " + count;
  } catch {}
</script>`;
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

export function startServer() {
  const ledger = new Map<string, number>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname, host, searchParams } = new URL(request.url);
      const port = server.port;
      const allowed =
        host === `127.0.0.1:${port}` || host === `localhost:${port}`;
      if (!allowed || request.method !== "GET")
        return new Response(null, { status: 403 });
      const headers = {
        "Cache-Control": "no-store",
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
      };
      const run = searchParams.get("run") || "";
      const record = () => {
        if (!run) return;
        const key = `${run}:${pathname}`;
        ledger.set(key, (ledger.get(key) || 0) + 1);
      };
      if (pathname === "/guard/ledger") {
        return new Response(JSON.stringify(Object.fromEntries(ledger)), {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
          },
        });
      }
      if (pathname === "/guard/control.js") {
        record();
        return new Response('document.documentElement.dataset.control = "1";', {
          headers: { ...headers, "Content-Type": "text/javascript" },
        });
      }
      if (pathname === "/guard/ad.js") {
        record();
        return new Response('document.documentElement.dataset.ad = "1";', {
          headers: { ...headers, "Content-Type": "text/javascript" },
        });
      }
      if (pathname === "/guard/pixel.png") {
        record();
        return new Response(pixel, {
          headers: { ...headers, "Content-Type": "image/png" },
        });
      }
      if (pathname === "/guard/redirect") {
        record();
        return new Response(null, {
          status: 302,
          headers: {
            ...headers,
            Location: `/guard/?run=${encodeURIComponent(run)}`,
          },
        });
      }
      if (pathname === "/guard/" || pathname === "/guard/slow") {
        record();
        if (pathname === "/guard/slow") await Bun.sleep(500);
        const query = encodeURIComponent(run);
        const guard = `<!doctype html><title>Guard</title>
<div id="control">control</div><div class="cosmetic-ad" id="cosmetic">cosmetic</div>
<img id="pixel" src="/guard/pixel.png?run=${query}" width="1" height="1">
<script src="/guard/control.js?run=${query}"></script>
<script src="/guard/ad.js?run=${query}"></script>`;
        return new Response(guard, {
          headers: {
            ...headers,
            "Content-Security-Policy":
              "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
          },
        });
      }
      if (pathname === "/ext/allowed" || pathname === "/ext/denied") {
        record();
        const name = pathname === "/ext/allowed" ? "Allowed" : "Denied";
        const query = encodeURIComponent(run);
        return new Response(
          `<!doctype html><title>${name}</title>
<h1>${name}</h1><p>Run ${query}</p>`,
          { headers },
        );
      }
      if (pathname === "/download") {
        record();
        return new Response("Caught in a FishKit net.\n", {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": 'attachment; filename="fishkit-catch.txt"',
          },
        });
      }
      if (pathname === "/challenge") {
        if (!request.headers.get("Authorization")) {
          return new Response(null, {
            status: 401,
            headers: {
              "Cache-Control": "no-store",
              "WWW-Authenticate": 'Basic realm="FishKit"',
            },
          });
        }
        record();
        return new Response(
          `<!doctype html><title>Challenged</title>\n<h1>Challenged</h1>`,
          { headers },
        );
      }
      if (pathname === "/capture") {
        record();
        return new Response(
          `<!doctype html><title>Capture</title>\n<h1>Capture</h1>\n<script>\n  navigator.mediaDevices?.getUserMedia({ video: true }).catch(() => {});\n</script>`,
          { headers },
        );
      }
      if (pathname === "/redirect") {
        return new Response(null, {
          status: 302,
          headers: { ...headers, Location: "/reef" },
        });
      }
      if (!["/", "/lagoon", "/reef", "/slow"].includes(pathname))
        return new Response(null, { status: 404 });
      if (pathname === "/slow") await Bun.sleep(3000);
      const name = pathname === "/reef" ? "Reef" : "Lagoon";
      return new Response(
        html
          .replaceAll("{{name}}", name)
          .replace("{{color}}", name === "Reef" ? "9e4271" : "257179")
          .replace("{{links}}", links),
        { headers },
      );
    },
  });
  return server;
}

if (import.meta.main) {
  const server = startServer();
  if (process.argv.includes("--test")) {
    try {
      for (const path of ["lagoon", "reef", "redirect"]) {
        const response = await fetch(new URL(path, server.url));
        assert.equal(response.status, 200);
        assert.equal(response.redirected, path === "redirect");
        assert.equal(response.headers.get("Cache-Control"), "no-store");
        const text = await response.text();
        assert(
          text.includes(
            `<title>${path === "lagoon" ? "Lagoon" : "Reef"}</title>`,
          ),
        );
        assert(!text.includes("{{"));
        assert(text.includes("fishkit.visits"));
        assert(text.includes(path === "lagoon" ? "%23257179" : "%239e4271"));
      }
      const local = await fetch(`http://localhost:${server.port}/guard/?run=t`);
      assert.equal(local.status, 200);
      const page = await local.text();
      assert(page.includes("cosmetic-ad") && page.includes("/guard/ad.js"));
      const allowed = await fetch(
        `http://127.0.0.1:${server.port}/ext/allowed?run=ext`,
      );
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("Cache-Control"), "no-store");
      const allowedText = await allowed.text();
      assert(allowedText.includes("<title>Allowed</title>"));
      assert(allowedText.includes("Run ext"));
      assert(!allowedText.includes("{{"));
      const denied = await fetch(
        `http://127.0.0.1:${server.port}/ext/denied?run=ext`,
      );
      assert((await denied.text()).includes("<title>Denied</title>"));
      const download = await fetch(`http://127.0.0.1:${server.port}/download`);
      assert.equal(download.status, 200);
      assert(
        (download.headers.get("Content-Disposition") ?? "").includes(
          "fishkit-catch.txt",
        ),
      );
      assert((await download.text()).includes("Caught in a FishKit net."));
      const challenge = await fetch(
        `http://127.0.0.1:${server.port}/challenge`,
      );
      assert.equal(challenge.status, 401);
      assert(
        (challenge.headers.get("WWW-Authenticate") ?? "").includes("FishKit"),
      );
      const answered = await fetch(
        `http://127.0.0.1:${server.port}/challenge`,
        { headers: { Authorization: "Basic ZmlzaGtpdDpuZXQ=" } },
      );
      assert.equal(answered.status, 200);
      assert((await answered.text()).includes("<title>Challenged</title>"));
      const capture = await fetch(`http://127.0.0.1:${server.port}/capture`);
      assert.equal(capture.status, 200);
      assert((await capture.text()).includes("getUserMedia"));
      assert.equal(
        (await fetch(new URL("/ext/absent", server.url))).status,
        404,
      );
      const ledger = await (
        await fetch(new URL("/guard/ledger", server.url))
      ).json();
      assert.equal(ledger["t:/guard/"], 1);
      await fetch(new URL("/guard/control.js?run=t", server.url));
      await fetch(new URL("/guard/ad.js?run=t", server.url));
      await fetch(new URL("/guard/pixel.png?run=t", server.url));
      const after = await (
        await fetch(new URL("/guard/ledger", server.url))
      ).json();
      assert.equal(after["t:/guard/control.js"], 1);
      assert.equal(after["t:/guard/ad.js"], 1);
      assert.equal(after["t:/guard/pixel.png"], 1);
      assert.equal((await fetch(new URL("unknown", server.url))).status, 404);
      assert.equal((await fetch(server.url, { method: "POST" })).status, 403);
      console.log("Passed loopback pages, guard ledger and refusal checks");
    } finally {
      await server.stop(true);
    }
  } else {
    console.log(
      `Open ${server.url} in a test tab. Stops in 15 minutes or on Ctrl-C.`,
    );
    const timer = setTimeout(stop, 15 * 60_000);
    function stop() {
      clearTimeout(timer);
      void server.stop(true);
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
}
