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

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname, host } = new URL(request.url);
    if (host !== `127.0.0.1:${server.port}` || request.method !== "GET") {
      return new Response(null, { status: 403 });
    }
    const headers = {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
    };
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
    assert.equal((await fetch(new URL("unknown", server.url))).status, 404);
    assert.equal((await fetch(server.url, { method: "POST" })).status, 403);
    console.log("Passed loopback pages, redirect, cache and refusal checks");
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
