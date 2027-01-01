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

// A two-second 8 kHz mono silence WAV: enough of a playable resource for
// WebKit to report a playing media element without shipping a binary.
function wav(): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate * 2 * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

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
      if (pathname === "/sleep/pixel.png") {
        await Bun.sleep(3000);
        return new Response(pixel, {
          headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
        });
      }
      if (pathname === "/sleep") {
        record();
        return new Response(
          `<!doctype html><title>Sleep Probe Page</title>
<body style="margin:0;background:#123456;color:#fff">
<h1 id="heading">Content survives sleep</h1>
<input id="field" type="text" value="">
<div style="height:3000px">Tall spacer</div>
<img src="/sleep/pixel.png" width="1" height="1" alt="">
</body>`,
          {
            headers: {
              ...headers,
              "Content-Security-Policy": headers[
                "Content-Security-Policy"
              ].replace("img-src data:", "img-src 'self'"),
            },
          },
        );
      }
      if (pathname === "/wake") {
        record();
        const delay = Math.max(0, Number(searchParams.get("delay") || 1200));
        const slow = Math.max(0, Number(searchParams.get("slow") || 0));
        const bg = searchParams.get("bg") || "#123456";
        if (slow > 0) await Bun.sleep(slow);
        return new Response(
          `<!doctype html><title>Wake Probe Page</title>
<body style="margin:0;background:#ffffff;color:#111">
<h1 id="heading">Wake probe</h1>
<div id="content" style="display:none;background:${bg};color:#fff;height:3000px">Painted content</div>
<script>
  setTimeout(function () {
    document.body.style.background = ${JSON.stringify(bg)};
    document.body.style.color = "#fff";
    document.getElementById("content").style.display = "block";
    document.documentElement.dataset.painted = "1";
  }, ${delay});
</script>
</body>`,
          { headers },
        );
      }
      if (pathname === "/blank") {
        record();
        const delay = Math.max(0, Number(searchParams.get("delay") || 1200));
        const bg = searchParams.get("bg") || "#123456";
        return new Response(
          `<!doctype html><title>Blank Probe Page</title>
<body style="margin:0;background:#ffffff;color:#ffffff">
<div id="content" style="display:none;background:${bg};color:#fff;height:3000px">Painted content</div>
<script>
  setTimeout(function () {
    document.body.style.background = ${JSON.stringify(bg)};
    document.body.style.color = "#fff";
    document.getElementById("content").style.display = "block";
    document.documentElement.dataset.painted = "1";
  }, ${delay});
</script>
</body>`,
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
      // Inline octet-stream: the linked-.exe shape (Content-Disposition
      // inline, unrenderable MIME) that must download, not fail the page.
      if (pathname === "/download-inline") {
        record();
        return new Response("Inline octet-stream payload.\n", {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/octet-stream",
            "Content-Disposition": 'inline; filename="fishkit-inline.bin"',
          },
        });
      }
      // Trickled body: first chunk lands immediately, the rest after a
      // pause, so probes can observe progress mid-flight and cancel it.
      if (pathname === "/download-slow") {
        record();
        const first = new Uint8Array(8192).fill(97);
        const rest = new Uint8Array(24576).fill(98);
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(first);
            setTimeout(() => {
              controller.enqueue(rest);
              controller.close();
            }, 2500);
          },
        });
        return new Response(stream, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "application/octet-stream",
            "Content-Disposition": 'attachment; filename="fishkit-slow.bin"',
            "Content-Length": String(first.length + rest.length),
          },
        });
      }
      if (pathname === "/challenge") {
        if (!request.headers.get("Authorization")) {
          return new Response(
            `<!doctype html><title>Authentication required</title>`,
            {
              status: 401,
              headers: {
                ...headers,
                "WWW-Authenticate": 'Basic realm="FishKit"',
              },
            },
          );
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
      // F20: the geolocation fixture — a getCurrentPosition call that asks
      // WebKit for the origin's geolocation permission, the macOS 27
      // delegate surface both hosts grant and count.
      if (pathname === "/geo") {
        record();
        return new Response(
          `<!doctype html><title>Geo</title>\n<h1>Geo</h1>\n<script>\n  navigator.geolocation?.getCurrentPosition(() => { document.documentElement.dataset.geo = "position"; }, () => { document.documentElement.dataset.geo = "error"; });\n</script>`,
          { headers },
        );
      }
      // F18: the media fixture. A muted looping video the playback poll can
      // ask for its state, and ?fs=1 requests element fullscreen once the
      // metadata lands — WebKit then flips the page's fullscreenState, the
      // observation point NSH's frame uses for page fullscreen.
      if (pathname === "/media.wav") {
        record();
        return new Response(wav(), {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "audio/wav",
            "Content-Security-Policy": "default-src 'none'; media-src 'self'",
          },
        });
      }
      if (pathname === "/media") {
        record();
        const fullscreen = searchParams.get("fs") === "1";
        const pausedSibling = searchParams.get("paused") === "1";
        return new Response(
          `<!doctype html><title>Media</title>\n<h1>Media</h1>\n<video id="player" muted loop playsinline src="/media.wav"></video>\n${pausedSibling ? '<video id="paused" muted loop playsinline src="/media.wav"></video>\n' : ""}<script>\n  const player = document.getElementById("player");\n  player.play().catch(() => {});\n${pausedSibling ? '  const paused = document.getElementById("paused");\n  paused.addEventListener("pause", () => { document.documentElement.dataset.paused = "1"; });\n  paused.play().then(() => setTimeout(() => paused.pause(), 150)).catch(() => {});\n' : ""}${fullscreen ? '\n  const goFullscreen = () => player.requestFullscreen().catch(() => {});\n  if (player.readyState >= 1) goFullscreen();\n  else player.addEventListener("loadedmetadata", goFullscreen);' : ""}\n</script>`,
          {
            headers: {
              ...headers,
              "Content-Security-Policy":
                "default-src 'none'; media-src 'self'; script-src 'unsafe-inline'",
            },
          },
        );
      }
      // Glance promotion fixture: a scrollable page with silent looping media
      // and a load counter so the probe can prove Open in Tab adopts the live
      // page instead of reloading it.
      if (pathname === "/promote") {
        record();
        return new Response(
          `<!doctype html><title>Promote Probe Page</title>
<link rel="icon" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=">
<body style="margin:0;background:#123456;color:#fff">
<h1 id="heading">Promote me</h1>
<video id="player" muted loop playsinline src="/media.wav"></video>
<div style="height:3000px">Tall spacer</div>
<script>
  const loads = Number(sessionStorage.getItem("promoteLoads") || 0) + 1;
  sessionStorage.setItem("promoteLoads", String(loads));
  document.documentElement.dataset.loads = String(loads);
  const player = document.getElementById("player");
  player.play().catch(() => {});
</script>
</body>`,
          {
            headers: {
              ...headers,
              "Content-Security-Policy":
                "default-src 'none'; media-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'",
            },
          },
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
      const inline = await fetch(
        `http://127.0.0.1:${server.port}/download-inline`,
      );
      assert.equal(inline.status, 200);
      assert(
        (inline.headers.get("Content-Disposition") ?? "").includes("inline"),
      );
      assert(
        (inline.headers.get("Content-Type") ?? "").includes(
          "application/octet-stream",
        ),
      );
      assert((await inline.text()).includes("Inline octet-stream payload."));
      const challenge = await fetch(
        `http://127.0.0.1:${server.port}/challenge`,
      );
      assert.equal(challenge.status, 401);
      assert(
        (await challenge.text()).includes(
          "<title>Authentication required</title>",
        ),
      );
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
      const geo = await fetch(`http://127.0.0.1:${server.port}/geo?run=g`);
      assert.equal(geo.status, 200);
      assert((await geo.text()).includes("getCurrentPosition"));
      const media = await fetch(
        `http://127.0.0.1:${server.port}/media?fs=1&run=m`,
      );
      assert.equal(media.status, 200);
      const mediaText = await media.text();
      assert(mediaText.includes('src="/media.wav"'));
      assert(mediaText.includes("requestFullscreen"));
      const plainMedia = await fetch(
        `http://127.0.0.1:${server.port}/media?run=m`,
      );
      assert(!(await plainMedia.text()).includes("requestFullscreen"));
      const pausedMedia = await fetch(
        `http://127.0.0.1:${server.port}/media?paused=1&run=m`,
      );
      assert.equal(pausedMedia.status, 200);
      const pausedText = await pausedMedia.text();
      assert(pausedText.includes('id="paused"'));
      assert(pausedText.includes("paused.pause()"));
      assert(pausedText.includes('dataset.paused = "1"'));
      const mediaSound = await fetch(
        `http://127.0.0.1:${server.port}/media.wav`,
      );
      assert.equal(mediaSound.status, 200);
      assert.equal(mediaSound.headers.get("Content-Type"), "audio/wav");
      const sound = Buffer.from(await mediaSound.arrayBuffer());
      assert(sound.subarray(0, 4).toString() === "RIFF");
      assert(sound.subarray(8, 12).toString() === "WAVE");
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
