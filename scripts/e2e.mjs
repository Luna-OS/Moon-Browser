// End-to-end smoke test: starts the built Luma (npm run build first)
// with a fresh profile, drives it like a user and checks the results in the
// main process. Needs a display (xvfb-run on Linux CI).
//
//   node scripts/e2e.mjs [--screenshots dir]
import { _electron as electron } from "playwright-core";
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { existsSync, readdirSync } from "node:fs";
import { access, cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const shotsArg = process.argv.indexOf("--screenshots");
const shotsDir = shotsArg > 0 ? resolve(process.argv[shotsArg + 1]) : null;

const PAGES = {
  "/": `<!doctype html><title>Moon test page</title><body style="font:16px sans-serif;padding:2rem">
    <h1>Hello from the test server</h1><p>The moon is a loyal companion.</p>
    <a id="link" href="/second">Second page</a>
    <a id="blank" href="/second" target="_blank">New tab</a>
    <a id="internal" href="moon://settings/">Sneaky settings link</a></body>`,
  "/second": `<!doctype html><title>Second page</title><body style="padding:2rem"><h1>Second</h1></body>`,
  "/folder-page": `<!doctype html><title>From a folder</title><body style="padding:2rem"><h1>Kept in a folder</h1></body>`,
  "/permissions": `<!doctype html><title>Permissions page</title><body style="padding:2rem"><h1>May I?</h1></body>`,
  // A stand-in for an AI assistant's website: a message box in a form. Sending
  // the form would change the title, which Luma must never do by itself.
  "/assistant": `<!doctype html><title>Test assistant</title><body style="font:15px sans-serif;margin:0;padding:1.25rem;background:#faf9fc">
    <h1 style="font-size:1.1rem">Test assistant</h1><p>How can I help?</p>
    <input type="search" placeholder="Search chats" style="width:100%;box-sizing:border-box;margin-bottom:.75rem">
    <form onsubmit="document.title='SUBMITTED';return false">
      <textarea id="composer" rows="9" placeholder="Message" style="width:100%;box-sizing:border-box"></textarea>
      <button>Send</button></form>
    <p><button id="signin" onclick="window.open('/signin', 'signin', 'width=420,height=520')">Continue with an account</button>
      <a id="source" href="/second" target="_blank">A source</a></p>
    <script>addEventListener("message", (e) => { document.body.dataset.signedIn = e.data; });</script></body>`,
  // Something to hide, under a policy that lets no foreign style or script in.
  "/parts": `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'unsafe-inline'; require-trusted-types-for 'script'"><title>Parts of a page</title><body style="margin:0;font:16px sans-serif">
    <p id="story">The moon rises over the well-known hills.</p>
    <main><section class="promo x9f3k2"><div><b>Buy now</b></div></section><section class="promo"><p>Second</p></section></main></body>`,
  "/song": `<!doctype html><title>Moon song</title><body><audio id="song" src="/tone.wav" loop></audio></body>`,
  // The window a sign-in opens: it reports back to the page that opened it, and closes.
  "/signin": `<!doctype html><title>Sign-in window</title><body style="padding:2rem"><h1>Signing in…</h1>
    <script>setTimeout(() => { opener?.postMessage("yes", "*"); setTimeout(() => close(), 300); }, 600);</script></body>`,
  // A page for the API assistant to read and act on.
  "/lantern": `<!doctype html><title>Moon lantern</title><body style="font:16px sans-serif;padding:2rem">
    <h1>The moon lantern</h1><p id="story">A paper lantern waits by the window for the moon to rise.</p>
    <label>Password <input type="password" id="secret" value="hunter2-do-not-read"></label>
    <p><button id="light" onclick="document.body.dataset.lantern='lit';this.textContent='The lantern is lit'">Light the lantern</button></p></body>`,
  // Luma Shield's test rules (below) block, hide and run a scriptlet here.
  "/shield": `<!doctype html><title>Shield test page</title><body style="padding:2rem">
    <div id="sponsored" class="luma-sponsored">Sponsored</div>
    <div id="banner" class="luma-ad-banner">Ad</div>
    <p id="story">The moon rises.</p>
    <script>fetch("/shield-ad.js").then((r) => r.text(), () => "blocked").then((t) => { document.body.dataset.ad = t; });</script></body>`,
  "/shield-ad.js": "window.adLoaded = true;",
  // A $redirect rule swaps this ad SDK for a stand-in, which has to arrive
  // and run, past the page's own script policy.
  "/shield-redirect": `<!doctype html><title>Shield redirect page</title>
    <meta http-equiv="Content-Security-Policy" content="script-src 'self' 'unsafe-inline'">
    <body><script src="/shield-sdk.js"></script>
    <script>document.body.dataset.sdk = window.lumaSdk || "missing";</script></body>`,
  "/shield-sdk.js": "window.lumaSdk = 'real';",
  // Pop-ups: an ad ($popup rule), one that gets there through a redirect,
  // and an ordinary one.
  "/shield-popups": `<!doctype html><title>Shield popup page</title><body>
    <button id="ad" onclick="window.open('/shield-popad')">Ad</button>
    <button id="hop" onclick="window.open('/shield-hop')">Hop</button>
    <button id="fine" onclick="window.open('/second')">Fine</button></body>`,
  "/shield-popad": `<!doctype html><title>Ad pop-up</title><body>Ad</body>`,
  "/shield-danger": `<!doctype html><title>Dangerous page</title><body><h1>Should not load</h1></body>`,
  // A shop whose pay button sits in a payment provider's frame (another
  // site), which opens the payment window — as Apple Pay and Google Pay do
  // through Stripe or Adyen — and waits for word from it.
  "/shop": `<!doctype html><title>Shop</title><body style="padding:2rem"><h1>Checkout</h1>
    <iframe id="provider" src="PROVIDER/pay-button" width="420" height="160" style="border:0"></iframe>
    <script>addEventListener("message", (e) => { if (e.data === "paid") document.title = "Paid"; });</script></body>`,
  "/pay-button": `<!doctype html><body style="margin:0"><button id="pay" style="width:400px;height:120px"
    onclick="setTimeout(() => window.open('/pay-window', 'pay', 'width=500,height=500'), 300)">Pay</button></body>`,
  "/pay-window": `<!doctype html><title>Payment window</title><body><h1>Paying…</h1>
    <script>setTimeout(() => window.opener?.parent.postMessage("paid", "*"), 300);</script></body>`,
  // A video page with a player from another site, whose play button opens an
  // ad on a third site (as video hosts embedded on streaming sites do), and
  // whose own link opens the player's site.
  "/watch": `<!doctype html><title>Watch page</title><body style="margin:0">
    <iframe id="player" src="PROVIDER/player" width="600" height="300" style="border:0"></iframe></body>`,
  "/player": `<!doctype html><body style="margin:0">
    <button id="play" style="width:600px;height:150px" onclick="window.open('http://win-big.example/')">Play</button>
    <button id="own" style="width:600px;height:150px" onclick="window.open('/second')">Own</button></body>`,
  // Links to an app, as "Open in Discord" does it: in a new window.
  "/app-links": `<!doctype html><title>App links</title><body style="margin:0">
    <a id="blank" target="_blank" href="moontest://one" style="display:block;width:300px;height:80px">One</a>
    <button id="open" onclick="window.open('moontest://two')" style="width:300px;height:80px">Two</button></body>`,
  "/signup": `<!doctype html><title>Sign up</title><body style="font:16px sans-serif;padding:2rem">
    <form><input id="name" name="email"><br><br><input id="pw" type="password" name="password"><br><br><input id="again" type="password" name="repeat"></form></body>`,
  // A sign-in form: sending it goes on to the next page, as sign-ins do.
  "/login": `<!doctype html><title>Login page</title><body style="font:16px sans-serif;padding:2rem">
    <form id="form" onsubmit="location.href='/second';return false">
      <input id="user" name="user" autocomplete="username" placeholder="Name">
      <input id="pw" name="pw" type="password" placeholder="Password">
      <button>Sign in</button></form></body>`,
  "/dialogs": `<!doctype html><title>Dialog test page</title><body style="font:16px sans-serif;padding:2rem">
    <h1>Pages ask questions</h1><p>alert(), confirm() and prompt() answer here.</p></body>`,
};

// A site's two-factor setup: a QR code beside "authenticator app", and the
// field for the first code; then its sign-in asking for a code.
{
  const QRCode = require("qrcode");
  const qr = await QRCode.toDataURL(
    "otpauth://totp/Moon%20Bank:luna@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Moon%20Bank",
    { width: 240, margin: 2 },
  );
  PAGES["/2fa-setup"] =
    `<!doctype html><title>2FA setup</title><body style="font:16px sans-serif;padding:2rem">
    <h1>Turn on two-factor authentication</h1><p>Scan this QR code with your authenticator app.</p>
    <img id="qr" src="${qr}" width="240" height="240" alt="QR code">
    <p><label>Code <input id="otp" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label></p></body>`;
  PAGES["/2fa-login"] =
    `<!doctype html><title>2FA login</title><body style="font:16px sans-serif;padding:2rem">
    <h1>Enter your code</h1><div id="boxes">${[0, 1, 2, 3, 4, 5].map((i) => `<input id="d${i}" maxlength="1" inputmode="numeric">`).join("")}</div></body>`;
}

/**
 * A small stand-in for Anthropic's Messages API (Luma is pointed at it with
 * MOON_AI_BASE_URL): it answers like a model that reads the page, clicks
 * the "Light the lantern" button it found there, and reports. Asked about
 * tabs, it lists them and groups two of them (or closes them, asked to close).
 */
const AI_KEY = "sk-ant-api03-e2e-test-key-0123456789abcdef";
/** The requests it got: their headers and bodies. */
const aiRequests = [];
function answerAsClaude(req, res) {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = JSON.parse(raw);
    aiRequests.push({ headers: req.headers, body });
    // The SDK sends the key as a bearer token (x-api-key with older API versions).
    const key =
      req.headers["x-api-key"] ?? String(req.headers.authorization).replace(/^Bearer /, "");
    if (key !== AI_KEY) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "authentication_error", message: "invalid x-api-key" },
        }),
      );
      return;
    }
    // What the tools answered so far decides the next step.
    const results = body.messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((b) => b.type === "tool_result")
      .map((b) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));
    // What the chat began with decides what it is about.
    const first = body.messages.find((m) => m.role === "user")?.content;
    const asked = Array.isArray(first)
      ? first.map((b) => (b.type === "text" ? b.text : "")).join(" ")
      : String(first);
    /** @type {{ text: string, tool?: { name: string, input: object } }} */
    let turn;
    if (/\btabs\b/i.test(asked)) {
      const closing = /\bclose\b/i.test(asked);
      if (results.length === 0) {
        turn = { text: "I'll look at your tabs first.", tool: { name: "list_tabs", input: {} } };
      } else if (results.length === 1) {
        // The two pages of the test, by their titles in what list_tabs said.
        const ids = ["Moon lantern", "Second page"]
          .map((title) => new RegExp(`^\\[(\\d+)\\][^“\\n]*“${title}”`, "m").exec(results[0])?.[1])
          .filter(Boolean)
          .map(Number);
        turn =
          ids.length < 2
            ? { text: "I can't find the two tabs." }
            : closing
              ? { text: "", tool: { name: "close_tabs", input: { tab_ids: ids } } }
              : {
                  text: "",
                  tool: {
                    name: "group_tabs",
                    input: { tab_ids: ids, name: "Reading", color: "cyan" },
                  },
                };
      } else {
        turn = { text: closing ? "I left the tabs open." : "Done: both are in **Reading**." };
      }
    } else if (results.length === 0) {
      turn = { text: "I'll read the page first.", tool: { name: "read_page", input: {} } };
    } else if (results.length === 1) {
      const ref = /\[(e\d+)\] button "Light the lantern"/.exec(results[0])?.[1];
      turn = ref
        ? { text: "", tool: { name: "click", input: { ref } } }
        : { text: "I can't find the lantern's button." };
    } else {
      turn = { text: "Done: **the lantern is lit**." };
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({
      type: "message_start",
      message: {
        id: `msg_e2e_${aiRequests.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    });
    let index = 0;
    if (turn.text) {
      send({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      // In pieces, as a model's words arrive.
      for (const piece of turn.text.match(/.{1,9}/gs))
        send({ type: "content_block_delta", index, delta: { type: "text_delta", text: piece } });
      send({ type: "content_block_stop", index: index++ });
    }
    if (turn.tool) {
      send({
        type: "content_block_start",
        index,
        content_block: {
          type: "tool_use",
          id: `toolu_e2e_${aiRequests.length}`,
          name: turn.tool.name,
          input: {},
        },
      });
      const json = JSON.stringify(turn.tool.input);
      for (const piece of json.match(/.{1,5}/gs))
        send({
          type: "content_block_delta",
          index,
          delta: { type: "input_json_delta", partial_json: piece },
        });
      send({ type: "content_block_stop", index: index++ });
    }
    send({
      type: "message_delta",
      delta: { stop_reason: turn.tool ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 20 },
    });
    send({ type: "message_stop" });
    res.end();
  });
}

/** The request headers the test page last came with. */
let pageHeaders = {};
const server = createServer((req, res) => {
  if (req.url === "/") pageHeaders = req.headers;
  if (req.method === "POST" && req.url?.startsWith("/v1/messages")) {
    answerAsClaude(req, res);
    return;
  }
  // For the extension's declarativeNetRequest rules.
  const dnr = {
    "/dnr-blocked": "not blocked",
    "/dnr-dynamic": "not blocked",
    "/dnr-echo": String(req.headers["x-moon-dnr"] ?? "none"),
    "/dnr-old": "old",
    "/dnr-new": "new",
  }[req.url ?? ""];
  if (dnr) {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(dnr);
    return;
  }
  // An article for the reader view: long enough to count, with a script
  // and a handler that must not reach moon://reader.
  if (req.url === "/article") {
    const para =
      "<p>The full moon rises as the sun sets, and for a night the whole of its face is lit. People have watched it for thousands of years, and named each one: the wolf moon, the snow moon, the harvest moon.</p>";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><title>Moon notes</title><nav>Menu Home About</nav><article><h1>Moon notes</h1>${para.repeat(12)}<p onclick="steal()">Last words.</p><script>window.stolen = 1</script></article><footer>Footer links</footer>`,
    );
    return;
  }
  // A light page whose text field is black on black, as on sites with a
  // half-done dark mode, and a dark part with a see-through list: for dark
  // websites, readable typing and readable lists.
  if (req.url === "/form") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><title>Form</title><body style="background:#fff;color:#000"><p>Sign up</p><input id="f" style="color:#000;background:#000"><div style="background:#141030;color-scheme:dark"><select id="s" style="background:rgba(185,174,251,.07);color:#fbf7f0"><option>Deutschland<option>Frankreich</select></div></body>',
    );
    return;
  }
  if (req.url === "/tone.wav") {
    // Ten seconds of a quiet tone.
    const samples = 80_000;
    const wav = Buffer.alloc(44 + samples);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + samples, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(samples, 40);
    for (let i = 0; i < samples; i++) wav[44 + i] = 128 + Math.round(20 * Math.sin(i / 3));
    res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length });
    res.end(wav);
    return;
  }
  if (req.url === "/shield-hop") {
    res.writeHead(302, { location: "/shield-popad?via=hop" });
    res.end();
    return;
  }
  if (req.url === "/tool.exe") {
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="tool.exe"',
    });
    res.end("MZ not really a program");
    return;
  }
  // The payment provider is the same server under another name: another site.
  const body = PAGES[req.url ?? "/"]?.replace(
    "PROVIDER",
    `http://localhost:${server.address().port}`,
  );
  res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
  res.end(body ?? "not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = await mkdtemp(join(tmpdir(), "moon-e2e-"));
if (shotsDir) await mkdir(shotsDir, { recursive: true });

// Luma Shield with a few test rules, cached in the profile as if its lists
// had just been downloaded (with the current list selection, so it doesn't
// fetch the real ones during the test).
{
  const shield = { exports: {} };
  process.dlopen(shield, join(root, "out", "native", "shield.node"));
  const config = await readFile(join(root, "src", "main", "adblock-config.ts"), "utf8");
  const mirror = /const MIRROR =\s*"([^"]+)"/.exec(config)[1];
  const lists = [
    ...config.matchAll(/url: (?:`\$\{MIRROR\}([^`]+)`|"([^"]+)")(,\s*annoyance: true)?/g),
  ]
    .filter((m) => !m[3])
    .map((m) => (m[1] ? mirror + m[1] : m[2]));
  lists.push(/MOON_FIXES_ID = "([^"]+)"/.exec(config)[1]);
  const engine = shield.exports.Engine.parse([
    {
      text: [
        "/shield-ad.js",
        "/shield-danger$document",
        "127.0.0.1##.luma-sponsored",
        "##.luma-ad-banner",
        "127.0.0.1##+js(set, lumaShieldTest, yes)",
        "/shield-sdk.js$script,redirect=luma-sdk-stand-in.js",
      ].join("\n"),
      trusted: true,
    },
  ]);
  const resources = shield.exports.convertResources(
    JSON.stringify({
      scriptlets: [
        {
          name: "set-constant.js",
          aliases: ["set.js"],
          body: "function setConstant(name, value) { window[name] = value; }",
          dependencies: [],
        },
      ],
      redirects: [
        {
          name: "luma-sdk-stand-in.js",
          aliases: [],
          body: "window.lumaSdk = 'stand-in';",
          contentType: "application/javascript",
        },
      ],
    }),
  );
  const dir = join(profile, "adblock");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "shield.bin"), engine.serialize());
  await writeFile(join(dir, "shield-resources.json"), resources);
  // The pop-up rules' engine ($popup rules as $document ones; popup-filters.ts).
  const popups = shield.exports.Engine.parse([{ text: "/shield-popad$document", trusted: true }]);
  await writeFile(join(dir, "shield-popups.bin"), popups.serialize());
  await writeFile(join(dir, "shield-meta.json"), JSON.stringify({ updatedAt: Date.now(), lists }));
}

// A small Chrome extension, installed the way the Chrome Web Store installs
// them: Extensions/<id>/<version>_0 in the profile.
const EXTENSION_ID = "cbjmnpnjdiaanhmjfcndgpnieioncein";
await cp(
  join(root, "scripts", "fixtures", "test-extension"),
  join(profile, "Extensions", EXTENSION_ID, "1.0.0_0"),
  { recursive: true },
);
// The same package under another ID: its key doesn't match, so it must not load.
const IMPOSTOR_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
await cp(
  join(root, "scripts", "fixtures", "test-extension"),
  join(profile, "Extensions", IMPOSTOR_ID, "1.0.0_0"),
  { recursive: true },
);

// A fake Comet profile to import from, where Comet keeps it: under
// %LOCALAPPDATA% on Windows, under $XDG_CONFIG_HOME on Linux, under
// ~/Library/Application Support on macOS (with $HOME pointing here).
const config = await mkdtemp(join(tmpdir(), "moon-e2e-config-"));
const cometUserData =
  process.platform === "win32"
    ? join(config, "Perplexity", "Comet", "User Data")
    : process.platform === "darwin"
      ? join(config, "Library", "Application Support", "Comet")
      : join(config, "Comet");
const configEnv =
  process.platform === "win32"
    ? { LOCALAPPDATA: config }
    : process.platform === "darwin"
      ? { HOME: config }
      : { XDG_CONFIG_HOME: config };
/** The modifier of browser shortcuts: Cmd on macOS, Ctrl elsewhere. */
const MOD = process.platform === "darwin" ? "meta" : "control";
const comet = join(cometUserData, "Default");
await mkdir(comet, { recursive: true });
await writeFile(
  join(cometUserData, "Local State"),
  JSON.stringify({ profile: { info_cache: { Default: { name: "Luna" } } } }),
);
await writeFile(
  join(comet, "Bookmarks"),
  JSON.stringify({
    roots: {
      bookmark_bar: {
        type: "folder",
        name: "Bookmarks bar",
        children: [
          { type: "url", name: "Perplexity", url: "https://www.perplexity.ai/" },
          {
            type: "folder",
            name: "Anime",
            children: [
              { type: "url", name: "Crunchyroll", url: "https://www.crunchyroll.com/" },
              {
                type: "folder",
                name: "New",
                children: [{ type: "url", name: "From a folder", url: `${base}/folder-page` }],
              },
            ],
          },
        ],
      },
      other: {
        type: "folder",
        name: "Other bookmarks",
        children: [{ type: "url", name: "Docs", url: "https://docs.example/" }],
      },
    },
  }),
);
// Bookmarks in the Google Account (Chrome 128 and newer keep them in a file of
// their own): the Anime folder again, with a folder inside.
await writeFile(
  join(comet, "AccountBookmarks"),
  JSON.stringify({
    roots: {
      bookmark_bar: {
        type: "folder",
        name: "Bookmarks bar",
        children: [
          {
            type: "folder",
            name: "Anime",
            children: [
              { type: "url", name: "Crunchyroll", url: "https://www.crunchyroll.com/" },
              {
                type: "folder",
                name: "Movie night",
                children: [{ type: "url", name: "Your Name", url: "https://movies.example/" }],
              },
            ],
          },
        ],
      },
      other: { type: "folder", name: "Other bookmarks", children: [] },
      synced: { type: "folder", name: "Mobile bookmarks", children: [] },
    },
  }),
);
{
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(comet, "History"));
  db.exec(
    "CREATE TABLE urls (id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER)",
  );
  const chromeNow = (BigInt(Date.now()) + 11_644_473_600_000n) * 1000n;
  db.prepare(
    "INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, 4, 1, ?, 0)",
  ).run("https://comet.example/moon", "From Comet", chromeNow);
  db.close();
}

let failures = 0;
/** MOON_E2E_ONLY="open tabs": just the checks with this in their name (those that stand alone). */
const only = process.env.MOON_E2E_ONLY;

async function check(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.log(
      `  ✗ ${name}\n      ${String(err?.message ?? err)
        .split("\n")
        .join("\n      ")}`,
    );
  }
}

async function waitFor(fn, what, timeout = 15_000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

/**
 * A DNS server's answer to `query`: moon-dns.test (and nothing under it)
 * is 127.0.0.1, every other name doesn't exist.
 */
function dnsAnswer(query) {
  let i = 12;
  const labels = [];
  while (query[i]) {
    labels.push(query.subarray(i + 1, i + 1 + query[i]).toString());
    i += query[i] + 1;
  }
  const type = query.readUInt16BE(i + 1);
  const known = labels.join(".").toLowerCase() === "moon-dns.test";
  const header = Buffer.from(query.subarray(0, 12));
  header[2] = 0x80 | (query[2] & 0x01);
  header[3] = known ? 0x80 : 0x83; // NXDOMAIN for the rest
  const a = known && type === 1;
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(a ? 1 : 0, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);
  const record = a
    ? Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1])
    : Buffer.alloc(0);
  return Buffer.concat([header, query.subarray(12, i + 5), record]);
}

// On Linux, a stand-in for Windows' webauthn.dll (scripts/fixtures/webauthn)
// takes the part of Windows Hello, so extensions' navigator.credentials is
// tested end to end.
let webauthnMock = null;
if (process.platform === "linux") {
  const { execFileSync } = await import("node:child_process");
  const fixture = join(root, "scripts", "fixtures", "webauthn");
  try {
    const lib = join(profile, "libwebauthn-mock.so");
    execFileSync("cc", ["-shared", "-fPIC", "-I", fixture, "-o", lib, join(fixture, "mock.c")]);
    webauthnMock = lib;
  } catch (err) {
    console.log(`  (no WebAuthn stand-in: ${err.message})`);
  }
}

const args = [root];
/**
 * On Linux, Chromium's sandbox needs a user who isn't root and a kernel that
 * plays along: MOON_E2E_SANDBOX=1 says so (as on CI). Without it, the service
 * workers of extensions lack the APIs Luma adds, and what needs them is left
 * out below. Luma itself always runs in the sandbox.
 */
const sandboxed = process.platform !== "linux" || process.env.MOON_E2E_SANDBOX === "1";
if (!sandboxed) args.push("--no-sandbox");
// A stand-in camera and microphone, as CI machines have none (pages still
// have to be allowed to use them).
args.push("--use-fake-device-for-media-stream");
// The API key of Luma AI is encrypted with the Keychain on macOS; a test
// run must not stop at a Keychain question nobody is there to answer.
if (process.platform === "darwin") args.push("--use-mock-keychain");
/**
 * Starts Luma. Playwright runs `evaluate` through Node's debugger, which cuts
 * in anywhere — in the middle of a function of Luma's that is just running.
 * A key pressed that way arrived while a tab was still being removed, and the
 * wrong one ended up in front; no real key press can do that. So everything
 * waits for its own turn of the event loop, as real input does.
 */
async function launch(options) {
  const started = await electron.launch({ chromiumSandbox: sandboxed, ...options });
  const evaluate = started.evaluate.bind(started);
  started.evaluate = (fn, arg) =>
    evaluate(
      (api, [source, value]) =>
        new Promise((done, failed) => {
          setImmediate(async () => {
            try {
              done(await (0, eval)(`(${source})`)(api, value));
            } catch (err) {
              failed(err);
            }
          });
        }),
      [String(fn), arg],
    );
  return started;
}

const app = await launch({
  executablePath: require("electron"),
  args,
  env: {
    ...process.env,
    ...(webauthnMock ? { MOON_WEBAUTHN_LIBRARY: webauthnMock } : {}),
    MOON_BROWSER_PROFILE: profile,
    // "Claude (API key)" talks to the stand-in above instead of Anthropic.
    MOON_AI_BASE_URL: base,
    ...configEnv,
  },
});

/** The URLs and titles of all tabs, straight from the main process. */
const tabs = () =>
  app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter(
        (wc) =>
          !wc.getURL().startsWith("moon://ui") && wc.getType() !== "remote" && !wc.isDestroyed(),
      )
      .map((wc) => ({ url: wc.getURL(), title: wc.getTitle() })),
  );

/**
 * Presses keys the way the OS delivers them. (Playwright's own keyboard
 * goes through DevTools and skips the path browser shortcuts listen on.)
 */
const press = (keyCode, modifiers = []) =>
  app.evaluate(
    ({ webContents }, [key, mods]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith("moon://ui"));
      wc.sendInputEvent({ type: "keyDown", keyCode: key, modifiers: mods });
      wc.sendInputEvent({ type: "keyUp", keyCode: key, modifiers: mods });
    },
    [keyCode, modifiers],
  );

async function shot(name) {
  if (!shotsDir) return;
  const { execFileSync } = await import("node:child_process");
  try {
    execFileSync("python3", [
      "-c",
      `from PIL import ImageGrab; ImageGrab.grab(xdisplay="${process.env.DISPLAY}").save("${join(shotsDir, name)}.png")`,
    ]);
  } catch {
    // No screen grabber (Windows, macOS): the window is put together from
    // its parts — the browser UI, and over it the pages on show, which are
    // views of their own that a screenshot of the UI leaves out.
    const page = app.windows().find((p) => p.url().startsWith("moon://ui"));
    const file = join(shotsDir, `${name}.png`);
    try {
      const parts = await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(
          (w) => !w.isDestroyed() && w.webContents.getURL().startsWith("moon://ui"),
        );
        const png = (image) => `data:image/png;base64,${image.toPNG().toString("base64")}`;
        const views = [];
        for (const view of win.contentView.children) {
          if (!view.webContents || view.webContents.isDestroyed() || !view.getVisible()) continue;
          const image = await view.webContents.capturePage();
          if (!image.isEmpty()) views.push({ rect: view.getBounds(), url: png(image) });
        }
        return { ui: png(await win.webContents.capturePage()), views };
      });
      const dataUrl = await page.evaluate(async ({ ui, views }) => {
        const load = (url) =>
          new Promise((done, fail) => {
            const image = new Image();
            image.onload = () => done(image);
            image.onerror = fail;
            image.src = url;
          });
        const base = await load(ui);
        const canvas = document.createElement("canvas");
        canvas.width = base.width;
        canvas.height = base.height;
        const scale = base.width / window.innerWidth;
        const context = canvas.getContext("2d");
        context.drawImage(base, 0, 0);
        for (const view of views) {
          const { x, y, width, height } = view.rect;
          context.drawImage(
            await load(view.url),
            x * scale,
            y * scale,
            width * scale,
            height * scale,
          );
        }
        return canvas.toDataURL("image/png");
      }, parts);
      await writeFile(file, Buffer.from(dataUrl.split(",")[1], "base64"));
    } catch {
      await page?.screenshot({ path: file });
    }
  }
}

console.log("Luma end-to-end test");
try {
  // Tabs are pages too; the browser UI is the one on moon://ui.
  const ui = await waitFor(
    () => app.windows().find((p) => p.url().startsWith("moon://ui")),
    "the UI page",
  );
  await ui.waitForLoadState("domcontentloaded");

  /**
   * Types an address into the address bar and opens it. Focused, the bar
   * shows the tab's whole address first; typing starts once it has.
   */
  const goTo = async (url) => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await new Promise((r) => setTimeout(r, 200));
    await box.fill(url);
    await waitFor(
      async () => (await box.inputValue()).startsWith(url),
      `${url} in the address bar`,
    );
    await box.press("Enter");
  };

  await check("the browser UI shows a tab", async () => {
    await waitFor(() => ui.locator('[role="tab"]').count(), "a tab in the tab strip");
  });

  await check("the first tab shows the new tab page", async () => {
    await waitFor(
      async () => (await tabs()).some((t) => t.url === "moon://newtab/"),
      "moon://newtab/",
    );
    await waitFor(async () => (await tabs()).some((t) => t.title === "New tab"), "its title");
  });
  await new Promise((r) => setTimeout(r, 800));
  await shot("01-new-tab");

  await check("typing an address opens the page", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/`);
    await box.press("Enter");
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Moon test page"),
      "the test page",
    );
  });
  await new Promise((r) => setTimeout(r, 500));
  await shot("02-web-page");

  await check("a Chrome extension loads and its content script runs", async () => {
    await waitFor(
      () =>
        app.evaluate(
          ({ session }, id) => !!session.defaultSession.extensions.getExtension(id),
          EXTENSION_ID,
        ),
      "the extension to load",
    );
    const loaded = await app.evaluate(({ session }) =>
      session.defaultSession.extensions.getAllExtensions().map((e) => e.id),
    );
    if (loaded.join() !== EXTENSION_ID) throw new Error(`loaded: ${loaded.join()}`);
    await waitFor(
      () =>
        app.evaluate(({ webContents }) => {
          const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
          return wc.executeJavaScript(
            "document.documentElement.dataset.moonExtension === 'content-script' && document.documentElement.dataset.moonPong === 'yes'",
          );
        }),
      "the content script and its answer from the service worker",
    );
  });

  /** The pop-up window's bounds while it shows, else null. */
  const popupBounds = () =>
    app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && w.webContents.getURL().endsWith("/popup.html"),
      );
      return win?.isVisible() ? win.getBounds() : null;
    });

  /** Evaluates `code` in the extension's pop-up. */
  const inPopup = (code) =>
    app.evaluate(
      ({ webContents }, js) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().endsWith("/popup.html"))
          ?.executeJavaScript(js),
      code,
    );
  const extensionButton = () =>
    waitFor(async () => {
      const box = await ui
        .getByRole("button", { name: "Moon test extension", exact: true })
        .boundingBox()
        .catch(() => null);
      return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, "the extension button");

  /** Fetches paths from the test page; each gives its text or "blocked". */
  const fetchFromPage = (paths) =>
    app.evaluate(({ webContents }, list) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
      return wc.executeJavaScript(
        `Promise.all(${JSON.stringify(list)}.map((p) => fetch(p).then((r) => r.text(), () => "blocked")))`,
      );
    }, paths);

  await check("the extension's declarativeNetRequest rules apply", async () => {
    const [blocked, echo, redirected, free] = await fetchFromPage([
      "/dnr-blocked",
      "/dnr-echo",
      "/dnr-old",
      "/second",
    ]);
    if (blocked !== "blocked") throw new Error(`block rule: ${blocked}`);
    if (echo !== "on") throw new Error(`header rule: ${echo}`);
    if (redirected !== "new") throw new Error(`redirect rule: ${redirected}`);
    if (!free.includes("Second")) throw new Error(`unmatched request: ${free}`);
  });

  await check("the extension's toolbar button opens its pop-up", async () => {
    const button = await extensionButton();
    await ui.mouse.click(button.x, button.y);
    // The pop-up asks chrome.tabs which tab is active and shows its title.
    await waitFor(
      () =>
        inPopup("document.getElementById('tab').textContent").then(
          (title) => title === "Moon test page",
        ),
      "the pop-up to name the active tab",
    );
    // …in a window that shows (sized to its page, or measured where
    // Chromium doesn't report the size, as under this test's DevTools link).
    const bounds = await waitFor(() => popupBounds(), "the pop-up window to show");
    if (bounds.width < 100 || bounds.height < 30)
      throw new Error(`pop-up size ${JSON.stringify(bounds)}`);
    // Extension pages get chrome.* functions, never the raw IPC bridge
    // behind them (it would let them act with another extension's ID).
    const bridge = await inPopup("typeof globalThis.electron + '/' + typeof chrome.tabs.query");
    if (bridge !== "undefined/function") throw new Error(`the pop-up sees ${bridge}`);
    // `browser` is the same object as `chrome` (Chromium's own `browser`
    // lacks everything added to `chrome`; NordPass uses `browser`).
    const alias = await inPopup("globalThis.browser === chrome && typeof browser.contextMenus");
    if (alias !== "object") throw new Error(`browser namespace: ${alias}`);
    // chrome.privacy answers instead of never resolving.
    const privacy = await inPopup(
      "chrome.privacy.services.passwordSavingEnabled.get({}).then((r) => r.levelOfControl)",
    );
    if (privacy !== "not_controllable") throw new Error(`privacy: ${privacy}`);
    // WebAuthn in extension pages (NordPass sets up Windows Hello with it):
    // answered by the system's API — or its stand-in here on Linux.
    if (webauthnMock || process.platform === "win32") {
      const create = (rp, name) => `(async () => {
        const text = (b) => new TextDecoder().decode(b);
        const b64 = (u) => btoa(String.fromCharCode(...u)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
        try {
          const challenge = crypto.getRandomValues(new Uint8Array(32));
          const cred = await navigator.credentials.create({ publicKey: {
            rp: { ${rp ? `id: "${rp}", ` : ""}name: "Moon test" },
            user: { id: new Uint8Array([1, 2, 3]), name: "${name}", displayName: "Luna" },
            challenge, pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
          } });
          return JSON.stringify({
            real: cred instanceof PublicKeyCredential && cred.response instanceof AuthenticatorAttestationResponse,
            id: cred.id, clientData: text(cred.response.clientDataJSON),
            sent: text(cred.response.attestationObject), challenge: b64(challenge),
          });
        } catch (e) { return "error:" + e.name; }
      })()`;
      // A web domain the extension has no host permission for: refused
      // before anything reaches the system.
      const foreign = await inPopup(create("evil.example", "luna"));
      if (foreign !== "error:SecurityError") throw new Error(`foreign RP ID: ${foreign}`);
      const available = await inPopup(
        "PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()",
      );
      if (typeof available !== "boolean") throw new Error(`isUVPAA gave ${available}`);
      if (webauthnMock) {
        const made = JSON.parse(await inPopup(create(null, "luna")));
        const origin = `chrome-extension://${EXTENSION_ID}`;
        const clientData = JSON.stringify({
          type: "webauthn.create",
          challenge: made.challenge,
          origin,
          crossOrigin: false,
        });
        if (!made.real || made.id !== "AQIDBA" || made.clientData !== clientData)
          throw new Error(`created ${JSON.stringify(made)}`);
        // What Windows got: the extension's origin as RP ID, the same client data.
        if (!made.sent.includes(`;rp=v1:${origin}|Moon test|`) || !made.sent.includes(clientData))
          throw new Error(`sent ${made.sent}`);
        const cancelled = await inPopup(create(null, "!cancel"));
        if (cancelled !== "error:NotAllowedError") throw new Error(`cancelled: ${cancelled}`);
        // A Windows that refuses Chrome's options at once gets the older ones.
        const retried = await inPopup(create(null, "?refuse"));
        if (!retried.startsWith("{") || !JSON.parse(retried).sent.includes(";opt=v4,"))
          throw new Error(`retried: ${retried}`);
        if (!made.sent.includes(";opt=v8,t=300000,"))
          throw new Error(`not Chrome's options: ${made.sent}`);
        const got = await inPopup(`navigator.credentials
          .get({ publicKey: { challenge: new Uint8Array(32), allowCredentials: [{ type: "public-key", id: new Uint8Array([1, 2, 3, 4]) }] } })
          .then((c) => [c.response instanceof AuthenticatorAssertionResponse, new TextDecoder().decode(c.response.signature), new Uint8Array(c.response.userHandle).join()].join("|"))`);
        if (
          !got.startsWith(`true|hwnd=`) ||
          !got.includes(`;rp=${origin};`) ||
          !got.includes(",allow=v1:01020304/public-key/0,lbo=0,") ||
          !got.endsWith("|85")
        )
          throw new Error(`assertion: ${got}`);
      }
    }
    // The worker's messages reach the open pop-up; one nobody listens for
    // (checked on the extensions page below) is only noise.
    const heard = await inPopup(`new Promise((resolve) => {
      chrome.runtime.onMessage.addListener((m) => { if (m && m.broadcast) resolve(true); });
      chrome.runtime.sendMessage("broadcast").catch(() => null);
      setTimeout(() => resolve(false), 5000);
    })`);
    if (heard !== true) throw new Error("the pop-up didn't hear its service worker");
    await inPopup(`chrome.runtime.sendMessage("unheard").catch(() => null).then(() => true)`);
    // chrome.identity, which Luma adds itself.
    const redirect = await inPopup("chrome.identity.getRedirectURL('done')");
    if (redirect !== `https://${EXTENSION_ID}.chromiumapp.org/done`)
      throw new Error(`identity.getRedirectURL gave ${redirect}`);
    // Extensions can group tabs (chrome.tabs.group, chrome.tabGroups).
    const color = await inPopup(`chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => chrome.tabs.group({ tabIds: [tab.id] }))
      .then((id) => chrome.tabGroups.update(id, { title: "From the extension" }))
      .then((group) => chrome.tabGroups.move(group.id, { index: -1 }))
      .then((group) => group.color)`);
    if (typeof color !== "string") throw new Error(`tabGroups gave ${color}`);
    // Dynamic declarativeNetRequest rules, added and removed at run time.
    const added = await inPopup(`chrome.declarativeNetRequest
      .updateDynamicRules({ addRules: [{ id: 9, action: { type: "block" }, condition: { urlFilter: "/dnr-dynamic" } }] })
      .then(() => chrome.declarativeNetRequest.getDynamicRules())
      .then((rules) => rules.map((r) => r.id).join())`);
    if (added !== "9") throw new Error(`dynamic rules: ${added}`);
    if ((await fetchFromPage(["/dnr-dynamic"]))[0] !== "blocked")
      throw new Error("the dynamic rule didn't block");
    await inPopup("chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9] })");
    if ((await fetchFromPage(["/dnr-dynamic"]))[0] !== "not blocked")
      throw new Error("the removed rule still blocks");
    await waitFor(
      () =>
        ui
          .locator("[data-group-chip]")
          .textContent()
          .then((t) => t.includes("From the extension")),
      "the extension's group in the tab strip",
    );
    const groupId = Number(await ui.locator("[data-group-chip]").getAttribute("data-group-chip"));
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupAction", groupId: group, action: "ungroup" }),
      groupId,
    );
    // A second click on the button closes the pop-up.
    await ui.mouse.click(button.x, button.y);
    await waitFor(() => popupBounds().then((b) => b === null), "the pop-up to close");
  });

  await check("an extension's keyboard shortcuts run its commands", async () => {
    // The pop-up just closed: the focus coming back to the window would close
    // the next one, too, if it were open already.
    await waitFor(
      () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getFocusedWindow()?.webContents.getURL().startsWith("moon://ui"),
        ),
      "the focus back in the window",
      2_000,
    ).catch(() => null);
    // Its own command; the worker notes it with the tab and the keys it got.
    if (sandboxed) await press("K", ["alt", "shift"]);
    // The toolbar button's: the pop-up opens, and reads the note.
    await press("Y", [MOD, "shift"]);
    await waitFor(() => popupBounds(), "the pop-up to open by its shortcut");
    const note = sandboxed
      ? await waitFor(
          () => inPopup("chrome.storage.local.get('command').then((r) => r.command)"),
          "the command to reach the service worker",
        )
      : {
          command: "count",
          url: `${base}/`,
          keys: await inPopup(
            "chrome.commands.getAll().then((l) => l.map((c) => c.name + '=' + c.shortcut))",
          ),
        };
    const mac = process.platform === "darwin";
    const keys = [
      `_execute_action=${mac ? "⇧⌘Y" : "Ctrl+Shift+Y"}`,
      `count=${mac ? "⌥⇧K" : "Alt+Shift+K"}`,
      // Luma keeps its own keys.
      "taken=",
    ];
    if (note.command !== "count" || note.url !== `${base}/` || note.keys.join() !== keys.join())
      throw new Error(JSON.stringify(note));
    await inPopup("window.close()").catch(() => null);
    await waitFor(() => popupBounds().then((b) => b === null), "the pop-up to close");
  });

  await check("an extension asks for more access once, then copies and pastes", async () => {
    const button = await extensionButton();
    await ui.mouse.click(button.x, button.y);
    await waitFor(() => inPopup("document.readyState === 'complete'"), "the pop-up");
    const clipboard = {
      permissions: ["clipboardRead", "clipboardWrite"],
    };
    const holds = () => inPopup(`chrome.permissions.contains(${JSON.stringify(clipboard)})`);
    if ((await holds()) !== false) throw new Error("optional permissions held from the start");
    const copy = (text) =>
      inPopup(`(() => {
        const field = document.body.appendChild(document.createElement("textarea"));
        field.value = ${JSON.stringify(text)};
        field.select();
        const copied = document.execCommand("copy");
        field.remove();
        return copied;
      })()`);
    const systemClipboard = () => app.evaluate(({ clipboard: c }) => c.readText());
    if ((await copy("not yet")) !== false) throw new Error("copied without the permission");
    // The pop-up asks (as NordPass does before copying) and waits for the
    // answer: it stays open while the question is in the window.
    await inPopup(
      `chrome.permissions.request(${JSON.stringify(clipboard)}).then((r) => { window.granted = r; }); true`,
    );
    const dialog = ui.getByRole("alertdialog");
    await waitFor(() => dialog.isVisible(), "the permission question");
    const text = await dialog.textContent();
    if (!text.includes("asks for more access") || !text.includes("Change what you copy and paste"))
      throw new Error(`question: ${text}`);
    await dialog.getByRole("button", { name: "Allow" }).click();
    await waitFor(() => inPopup("window.granted === true"), "the pop-up to hear the answer");
    if ((await holds()) !== true) throw new Error("not held after Allow");
    // Asked again (before every copy): granted at once, no question.
    await inPopup(
      `chrome.permissions.request(${JSON.stringify(clipboard)}).then((r) => { window.again = r; }); true`,
    );
    await waitFor(() => inPopup("window.again === true"), "the second answer");
    if (await dialog.isVisible()) throw new Error("asked a second time");
    // Copying now works, in the pop-up…
    if ((await copy("copied in the pop-up")) !== true) throw new Error("copy refused");
    await waitFor(
      async () => (await systemClipboard()) === "copied in the pop-up",
      "the pop-up's copy on the clipboard",
    );
    // …and in an offscreen document, where NordPass copies, and it reads
    // the clipboard back there (to clear it later).
    const offscreen = (message) =>
      inPopup(`chrome.offscreen.hasDocument()
        .then((has) => has || chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["CLIPBOARD"], justification: "test" }))
        .then(() => chrome.runtime.sendMessage(${JSON.stringify({ target: "offscreen", ...message })}))`);
    const copied = await offscreen({ copy: "copied offscreen" });
    if (copied?.copied !== true) throw new Error(`offscreen copy: ${JSON.stringify(copied)}`);
    await waitFor(
      async () => (await systemClipboard()) === "copied offscreen",
      "the offscreen copy on the clipboard",
    );
    await waitFor(
      async () => (await offscreen({ paste: true }))?.text === "copied offscreen",
      "the offscreen document to read the clipboard",
    );
    // Kept for the next start, given up on request.
    await waitFor(async () => {
      const prefs = JSON.parse(await readFile(join(profile, "extensions.json"), "utf8"));
      return prefs.granted?.[EXTENSION_ID]?.permissions?.includes("clipboardWrite");
    }, "the allowed permissions in extensions.json");
    const removed = await inPopup(
      `chrome.permissions.remove({ permissions: ["clipboardRead"] }).then(() => chrome.permissions.contains({ permissions: ["clipboardRead"] }))`,
    );
    if (removed !== false) throw new Error("clipboardRead still held after remove()");
    const required = await inPopup(
      `chrome.permissions.remove({ permissions: ["storage"] }).then(() => "removed", (e) => e.message)`,
    );
    if (required !== "You cannot remove required permissions.")
      throw new Error(`removing a required permission: ${required}`);
    await ui.mouse.click(button.x, button.y);
    await waitFor(() => popupBounds().then((b) => b === null), "the pop-up to close");
  });

  await check("an extension's pop-up stays on screen near its edge", async () => {
    // The window low on the screen, as with a button low in a side bar or
    // a taskbar at the side: under the button there is no room.
    const main = (op = {}) =>
      app.evaluate(({ BrowserWindow, screen }, op) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith("moon://ui"),
        );
        if (op.set) win.setBounds(op.set);
        return {
          bounds: win.getBounds(),
          work: screen.getDisplayMatching(win.getBounds()).workArea,
        };
      }, op);
    const { bounds: before, work } = await main();
    // The button 20px above the bottom of the screen.
    const { y: buttonY } = await extensionButton();
    const y = Math.round(
      work.y +
        work.height -
        20 -
        buttonY -
        (before.height - (await ui.evaluate(() => window.innerHeight))),
    );
    await main({ set: { x: work.x, y, width: before.width, height: before.height } });
    try {
      const button = await extensionButton();
      await ui.mouse.click(button.x, button.y);
      const popup = await waitFor(() => popupBounds(), "the pop-up window to show");
      await waitFor(
        async () => {
          const b = await popupBounds();
          return (
            b &&
            b.x >= work.x &&
            b.y >= work.y &&
            b.x + b.width <= work.x + work.width &&
            b.y + b.height <= work.y + work.height
          );
        },
        `the pop-up on screen (at ${JSON.stringify(popup)}, screen ${JSON.stringify(work)})`,
      );
      await ui.mouse.click(button.x, button.y);
      await waitFor(() => popupBounds().then((b) => b === null), "the pop-up to close");
    } finally {
      await main({ set: before });
    }
  });

  await check("the extensions menu lists the extension and pins it", async () => {
    await ui.getByRole("button", { name: "Extensions", exact: true }).click();
    const menu = ui.getByRole("menu", { name: "Extensions" });
    await waitFor(() => menu.isVisible(), "the extensions menu");
    // The test page is on 127.0.0.1, which the extension may read.
    await waitFor(() => menu.getByText("Full access").isVisible(), "the Full access group");
    await new Promise((r) => setTimeout(r, 500));
    await shot("04-extensions-menu");
    await menu.getByRole("button", { name: "Unpin Moon Test Extension" }).click();
    await waitFor(
      async () =>
        (await ui.getByRole("button", { name: "Moon test extension", exact: true }).count()) === 0,
      "the button to leave the toolbar",
    );
    await menu.getByRole("button", { name: "Pin Moon Test Extension" }).click();
    await ui.keyboard.press("Escape");
    await extensionButton();
  });

  await check("an extension can open its side panel", async () => {
    const button = await extensionButton();
    await ui.mouse.click(button.x, button.y);
    await waitFor(() => inPopup("!!chrome.sidePanel"), "the pop-up again");
    await inPopup("chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().endsWith("/popup.html"))
        ?.destroy(),
    );
    // Until the toolbar knows, a click would count as closing the pop-up.
    await waitFor(
      async () => !(await ui.locator(`[data-extension="${EXTENSION_ID}"][aria-pressed]`).count()),
      "the button to be up again",
    );
    // Now the button opens the side panel instead of the pop-up.
    await ui.mouse.click(button.x, button.y);
    await waitFor(
      () =>
        app.evaluate(({ webContents }) =>
          webContents.getAllWebContents().some((w) => w.getURL().endsWith("/panel.html")),
        ),
      "the side panel page",
    );
    await waitFor(
      () => ui.getByRole("button", { name: "Close side panel" }).isVisible(),
      "the side panel's title bar",
    );
    await new Promise((r) => setTimeout(r, 600));
    await shot("05-side-panel");
    await ui.getByRole("button", { name: "Close side panel" }).click();
    await waitFor(
      () =>
        app.evaluate(({ webContents }) =>
          webContents.getAllWebContents().every((w) => !w.getURL().endsWith("/panel.html")),
        ),
      "the side panel to close",
    );
  });

  await check("tracking parameters are removed before a page loads", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/second?id=7&utm_source=newsletter&fbclid=abc`);
    await box.press("Enter");
    await waitFor(
      async () => (await tabs()).some((t) => t.url === `${base}/second?id=7`),
      "the cleaned address",
    );
    await app.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url);
      wc.navigationHistory.goBack();
    }, `${base}/second?id=7`);
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Moon test page"),
      "back on the test page",
    );
  });

  await check("Luma Shield blocks requests, hides elements and runs scriptlets", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/shield`);
    await box.press("Enter");
    const state = () =>
      app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Shield test page");
        return wc?.executeJavaScript(`({
          ad: document.body.dataset.ad,
          sponsored: getComputedStyle(document.getElementById("sponsored")).display,
          banner: getComputedStyle(document.getElementById("banner")).display,
          story: getComputedStyle(document.getElementById("story")).display,
          scriptlet: window.lumaShieldTest,
        })`);
      });
    const result = await waitFor(async () => {
      const s = await state();
      return s && s.ad && s.sponsored === "none" && s.banner === "none" && s.scriptlet ? s : null;
    }, "Shield on the test page");
    if (result.ad !== "blocked") throw new Error(`the ad script loaded: ${result.ad}`);
    if (result.story === "none") throw new Error("Shield hid the page's own text");
    if (result.scriptlet !== "yes") throw new Error(`scriptlet: ${result.scriptlet}`);
  });

  await check("a Luma Shield $redirect rule's stand-in arrives and runs", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/shield-redirect`);
    await box.press("Enter");
    const sdk = await waitFor(
      () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getTitle() === "Shield redirect page")
            ?.executeJavaScript("document.body.dataset.sdk"),
        ),
      "the redirect page",
    );
    // Before: Chromium refused the redirect to a data: URL ("missing").
    if (sdk !== "stand-in") throw new Error(`the SDK script: ${sdk}`);
  });

  await check("Ctrl+O opens a PDF from the computer in the built-in viewer", async () => {
    const pdf = join(root, "scripts", "fixtures", "moon.pdf");
    await app.evaluate(({ dialog }, path) => {
      globalThis.__openDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, pdf);
    try {
      await press("O", [MOD]);
      await waitFor(
        async () => (await tabs()).some((t) => t.url.endsWith("/moon.pdf")),
        "a tab with the PDF",
      );
      // Chromium's PDF viewer runs as a frame of its own inside the tab.
      await waitFor(
        () =>
          app.evaluate(({ webContents }) => {
            const wc = webContents
              .getAllWebContents()
              .find((w) => w.getURL().endsWith("/moon.pdf"));
            return wc?.mainFrame.framesInSubtree.some((f) =>
              f.url.startsWith("chrome-extension://"),
            );
          }),
        "the PDF viewer",
      );
    } finally {
      await app.evaluate(({ dialog }) => {
        dialog.showOpenDialog = globalThis.__openDialog;
      });
    }
    await press("W", [MOD]);
    await waitFor(
      async () => !(await tabs()).some((t) => t.url.endsWith("/moon.pdf")),
      "the PDF tab closed",
    );
  });

  await check("Luma Shield stops ad pop-ups, also through a redirect", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/shield-popups`);
    await box.press("Enter");
    const click = (id) =>
      app.evaluate(
        ({ webContents }, id) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getTitle() === "Shield popup page")
            ?.executeJavaScript(`document.getElementById("${id}").click()`, true),
        id,
      );
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Shield popup page"),
      "the pop-up page",
    );
    await click("ad");
    await click("hop");
    await click("fine");
    // The ordinary pop-up opens; by then the others had their chance.
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Second page"),
      "the ordinary pop-up",
    );
    await new Promise((r) => setTimeout(r, 1500));
    const open = await tabs();
    if (open.some((t) => t.url.includes("/shield-popad") || t.url.includes("/shield-hop")))
      throw new Error(`an ad pop-up stayed: ${JSON.stringify(open.map((t) => t.url))}`);
    // Back to one tab on the pop-up page.
    await press("W", [MOD]);
    await waitFor(
      async () => !(await tabs()).some((t) => t.title === "Second page"),
      "the pop-up closed",
    );
  });

  await check("Luma Shield stops a page on its lists before it loads", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/shield-danger`);
    await box.press("Enter");
    await ui.getByText("Luma Shield blocked this page").waitFor({ timeout: 15_000 });
    if ((await tabs()).some((t) => t.title === "Dangerous page"))
      throw new Error("the page loaded");
    // Back to the test page for the checks after this one.
    await box.click();
    await box.fill(`${base}/`);
    await box.press("Enter");
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Moon test page"),
      "back on the test page",
    );
  });

  await check("the tab strip shows the page title", async () => {
    await waitFor(
      async () =>
        (await ui.locator('[role="tab"][aria-selected="true"]').getAttribute("title")) ===
        "Moon test page",
      "tab title",
    );
  });

  await check("web pages get no internal API", async () => {
    const hasApi = await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
      return wc.executeJavaScript(
        "typeof window.moon + typeof window.moonUI + typeof require + typeof process",
      );
    });
    if (hasApi !== "undefinedundefinedundefinedundefined") throw new Error(`page sees: ${hasApi}`);
  });

  await check("pages see Chrome's window.chrome and one consistent Chromium", async () => {
    const page = JSON.parse(
      await app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
        return wc.executeJavaScript(`JSON.stringify({
          chrome: Object.keys(window.chrome),
          app: typeof chrome.app.getDetails + " " + chrome.app.isInstalled,
          loadTimes: typeof chrome.loadTimes().requestTime,
          csi: chrome.csi().tran,
          ua: navigator.userAgent,
          brands: navigator.userAgentData.brands
            .map((b) => '"' + b.brand + '";v="' + b.version + '"')
            .join(", "),
          platform: navigator.userAgentData.platform,
          fedcm: "IdentityCredential" in window,
        })`);
      }),
    );
    // Google's sign-in turns a Chrome with an empty window.chrome away.
    if (page.chrome.join() !== "loadTimes,csi,app") throw new Error(`chrome: ${page.chrome}`);
    // csi's transition: 15 for a new page, 6 after going back or forward.
    if (page.app !== "function false" || page.loadTimes !== "number" || ![6, 15].includes(page.csi))
      throw new Error(`chrome's members: ${JSON.stringify(page)}`);
    if (page.fedcm) throw new Error("FedCM is offered, with nothing behind it");
    // What the page was requested with is what its scripts read.
    const sent = pageHeaders;
    if (/Electron|moon/i.test(page.ua)) throw new Error(`user agent: ${page.ua}`);
    if (sent["user-agent"] !== page.ua)
      throw new Error(`header ${sent["user-agent"]} vs script ${page.ua}`);
    if (sent["sec-ch-ua"] !== page.brands)
      throw new Error(`Sec-CH-UA ${sent["sec-ch-ua"]} vs userAgentData ${page.brands}`);
    if (sent["sec-ch-ua-platform"] !== `"${page.platform}"` || sent["sec-ch-ua-mobile"] !== "?0")
      throw new Error(`platform hints: ${JSON.stringify(sent)}`);
  });

  await check("web pages cannot navigate to moon:// pages", async () => {
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
      return wc.executeJavaScript("document.getElementById('internal').click()");
    });
    await new Promise((r) => setTimeout(r, 800));
    const list = await tabs();
    if (list.some((t) => t.url.startsWith("moon://settings")))
      throw new Error("navigation to moon://settings was allowed");
  });

  await check("links with target=_blank open in a new tab", async () => {
    const before = (await tabs()).length;
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === "Moon test page");
      wc.focus();
      return wc.executeJavaScript("document.getElementById('blank').click()", true);
    });
    await waitFor(async () => (await tabs()).length === before + 1, "a second tab");
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Second page"),
      "the second page",
    );
  });

  await check("tabs can be grouped, named, collapsed and ungrouped", async () => {
    const tabId = (title) =>
      ui.locator(`[role="tab"][title="${title}"]`).getAttribute("data-tab-id").then(Number);
    const first = await tabId("Moon test page");
    const second = await tabId("Second page");
    await ui.evaluate((id) => window.moonUI.command({ type: "groupTab", tabId: id }), first);
    const chip = ui.locator("[data-group-chip]");
    await waitFor(() => chip.count().then((n) => n === 1), "the group's label");
    const groupId = Number(await chip.getAttribute("data-group-chip"));
    await ui.evaluate(
      ([id, group]) => window.moonUI.command({ type: "groupTab", tabId: id, groupId: group }),
      [second, groupId],
    );
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupUpdate", groupId: group, title: "Moon work" }),
      groupId,
    );
    await waitFor(() => chip.textContent().then((t) => t.includes("Moon work")), "the group name");
    await new Promise((r) => setTimeout(r, 400));
    await shot("03-tab-group");
    // Collapsing hides the group's tabs and shows a tab outside it (a new
    // one when every tab is in the group, like Chrome).
    const shown = (title) => ui.locator(`[role="tab"][title="${title}"]`).count();
    await chip.click();
    await waitFor(
      async () => (await shown("Moon test page")) === 0 && (await shown("Second page")) === 0,
      "the group's tabs to hide",
    );
    const active = await ui.locator('[role="tab"][aria-selected="true"]').getAttribute("title");
    if (active === "Moon test page" || active === "Second page")
      throw new Error(`the active tab ${active} is hidden in the collapsed group`);
    await chip.click();
    await waitFor(
      async () => (await shown("Moon test page")) === 1 && (await shown("Second page")) === 1,
      "the group to open again",
    );
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupAction", groupId: group, action: "ungroup" }),
      groupId,
    );
    await waitFor(() => chip.count().then((n) => n === 0), "the group to go");
  });

  /** The titles of the tabs in the tab strip, left to right. */
  const stripOrder = () =>
    ui.locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute("title")));
  /** Drags with the mouse, in small steps, like a hand does. */
  const dragBy = async (locator, toX, toY) => {
    const box = await locator.boundingBox();
    await ui.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await ui.mouse.down();
    await ui.mouse.move(toX, toY, { steps: 15 });
    await ui.mouse.up();
  };

  /** The IDs of the tabs in the tab strip, left to right. */
  const stripIds = () =>
    ui.locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-tab-id")));

  await check("a tab can be dragged to another place", async () => {
    await ui.evaluate(() => window.moonUI.command({ type: "newTab" }));
    await waitFor(async () => (await stripIds()).length >= 3, "three tabs");
    const before = await stripIds();
    const all = ui.locator('[role="tab"]');
    const first = await all.first().boundingBox();
    await dragBy(all.last(), first.x + 4, first.y + first.height / 2);
    const expected = [before.at(-1), ...before.slice(0, -1)].join("|");
    await waitFor(
      async () => (await stripIds()).join("|") === expected,
      "the last tab in front",
    ).catch(async (err) => {
      throw new Error(`${err.message}: ${before.join("|")} → ${(await stripIds()).join("|")}`);
    });
  });

  await check("a whole tab group can be dragged", async () => {
    const order = await stripIds();
    const [a, b] = [Number(order[0]), Number(order[1])];
    await ui.evaluate((id) => window.moonUI.command({ type: "groupTab", tabId: id }), a);
    const chip = ui.locator("[data-group-chip]");
    await waitFor(() => chip.count().then((n) => n === 1), "the group's label");
    const groupId = Number(await chip.getAttribute("data-group-chip"));
    await ui.evaluate(
      ([id, group]) => window.moonUI.command({ type: "groupTab", tabId: id, groupId: group }),
      [b, groupId],
    );
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupUpdate", groupId: group, title: "Moon trip" }),
      groupId,
    );
    await waitFor(() => chip.textContent().then((t) => t.includes("Moon trip")), "the name");
    // By its label, behind the last tab: both tabs go along, in order.
    const last = await ui.locator('[role="tab"]').last().boundingBox();
    await dragBy(chip, last.x + last.width - 4, last.y + last.height / 2);
    const expected = [...order.slice(2), order[0], order[1]].join("|");
    await waitFor(async () => (await stripIds()).join("|") === expected, "the group at the end");
    if ((await chip.getAttribute("aria-expanded")) !== "true")
      throw new Error("dragging the label also collapsed the group");
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupAction", groupId: group, action: "ungroup" }),
      groupId,
    );
    await waitFor(() => chip.count().then((n) => n === 0), "the group to go");
  });

  await check("a whole tab group can move to a new window", async () => {
    const before = await stripIds();
    const urls = ["one", "two"].map((n) => `${base}/second?group=${n}`);
    for (const url of urls)
      await ui.evaluate(
        (u) => window.moonUI.command({ type: "openUrl", url: u, disposition: "background" }),
        url,
      );
    await waitFor(
      async () =>
        urls.every((u) => app.windows().some((p) => p.url() === u)) &&
        (await stripIds()).length === before.length + 2,
      "the two tabs",
    );
    const [a, b] = (await stripIds()).filter((id) => !before.includes(id)).map(Number);
    await ui.evaluate((id) => window.moonUI.command({ type: "groupTab", tabId: id }), a);
    const chip = ui.locator("[data-group-chip]");
    await waitFor(() => chip.count().then((n) => n === 1), "the group's label");
    const groupId = Number(await chip.getAttribute("data-group-chip"));
    await ui.evaluate(
      ([id, group]) => window.moonUI.command({ type: "groupTab", tabId: id, groupId: group }),
      [b, groupId],
    );
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupUpdate", groupId: group, title: "Moon move" }),
      groupId,
    );
    await waitFor(() => chip.textContent().then((t) => t.includes("Moon move")), "the name");
    // What a page holds goes along: nothing loads again.
    const pages = urls.map((u) => app.windows().find((p) => p.url() === u));
    for (const page of pages) await page.evaluate(() => (window.kept = "yes"));
    await chip.click({ button: "right" });
    await ui
      .getByRole("dialog", { name: "Edit tab group" })
      .getByRole("button", { name: "Move to new window" })
      .click();
    const other = await waitFor(
      () => app.windows().find((p) => p.url().startsWith("moon://ui") && p !== ui),
      "the new window",
    );
    await waitFor(
      async () =>
        (await other.locator("[data-group-chip]").textContent())?.includes("Moon move") &&
        (await other.locator('[role="tab"]').count()) === 2,
      "the group in the new window",
    );
    if ((await stripIds()).join() !== before.join())
      throw new Error(`left behind: ${(await stripIds()).join()}, before ${before.join()}`);
    await waitFor(() => chip.count().then((n) => n === 0), "the group to be gone here");
    for (const page of pages)
      if ((await page.evaluate(() => window.kept)) !== "yes")
        throw new Error("a page loaded again");
    await new Promise((r) => setTimeout(r, 400));
    await shot("03b-group-in-new-window");
    await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows().filter((w) =>
        w.webContents.getURL().startsWith("moon://ui"),
      );
      windows
        .sort((x, y) => x.id - y.id)
        .at(-1)
        .close();
    });
    await waitFor(() => other.isClosed(), "the new window to close");
  });

  await check("tabs can go on the left or right, with the toolbar in their bar", async () => {
    /** Where the page on show is: its left and right edges, in the window. */
    const page = () =>
      app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith("moon://ui"),
        );
        const shown = win.contentView.children.filter(
          (v) => v.getVisible() && v.webContents && !v.webContents.getURL().startsWith("moon://ui"),
        );
        if (!shown.length) return null;
        const rects = shown.map((v) => v.getBounds());
        return {
          left: Math.min(...rects.map((r) => r.x)),
          right: win.getContentSize()[0] - Math.max(...rects.map((r) => r.x + r.width)),
        };
      });
    await ui.evaluate(() => window.moonUI.command({ type: "tabLayout", vertical: true }));
    const bar = ui.locator(".mb-sidebar");
    await waitFor(() => bar.count().then((n) => n === 1), "the tab bar on the side");
    if ((await ui.locator(".mb-tabstrip").count()) !== 0)
      throw new Error("the tab strip at the top is still there");
    // The address bar and the buttons are in the bar now.
    if ((await bar.locator('[aria-label="Address and search bar"]').count()) !== 1)
      throw new Error("the address bar isn't in the tab bar");
    if ((await bar.locator('[aria-label="Menu"]').count()) !== 1)
      throw new Error("the menu button isn't in the tab bar");
    const width = Math.round((await bar.boundingBox()).width);
    await waitFor(async () => (await page())?.left === width, `the page to start at ${width}px`);
    // The last tab dragged above the first one.
    const before = await stripIds();
    const all = ui.locator('.mb-vtabs [role="tab"]');
    const first = await all.first().boundingBox();
    await dragBy(all.last(), first.x + first.width / 2, first.y + 3);
    const expected = [before.at(-1), ...before.slice(0, -1)].join("|");
    await waitFor(async () => (await stripIds()).join("|") === expected, "the last tab on top");
    // Back where it was, for the checks after this one.
    await ui.evaluate(
      ([id, index]) => window.moonUI.command({ type: "move", tabId: id, index }),
      [Number(before.at(-1)), before.length - 1],
    );
    await waitFor(async () => (await stripIds()).join("|") === before.join("|"), "the old order");
    await shot("04-tabs-on-the-left");
    // On the right: the page moves over to the left.
    await ui.evaluate(() => window.moonUI.command({ type: "tabLayout", right: true }));
    // There the window buttons (Windows, Linux) sit over the bar's top: it
    // grows by their room, so the page leaves as much as the bar now takes.
    await waitFor(async () => {
      const now = Math.round((await bar.boundingBox()).width);
      return now >= width && (await page())?.right === now;
    }, "the bar's width right of the page");
    await ui.evaluate(() => window.moonUI.command({ type: "tabLayout", right: false }));
    await waitFor(async () => (await page())?.left === width, "the bar back on the left");
    // Narrowed to its icons: the toolbar goes back to the top, the page grows.
    await bar.getByRole("button", { name: "Narrow the tab bar" }).click();
    await waitFor(() => bar.getAttribute("data-collapsed").then((v) => v !== null), "icons only");
    await waitFor(async () => (await page()).left < width, "the page to grow");
    if ((await bar.locator('[aria-label="Address and search bar"]').count()) !== 0)
      throw new Error("the narrow bar still holds the address bar");
    await ui.evaluate(() =>
      window.moonUI.command({ type: "tabLayout", vertical: false, collapsed: false }),
    );
    await waitFor(async () => (await ui.locator(".mb-tabstrip").count()) === 1, "the strip back");
    await waitFor(async () => (await page())?.left === 0, "the page from the left edge again");
  });

  await check("pages can't put a count on the taskbar icon", async () => {
    const quiet = await app.evaluate(async ({ webContents }) => {
      const tab = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("http://127.0.0.1"));
      return tab.executeJavaScript(
        "navigator.setAppBadge(120).then(() => !Function.prototype.toString.call(navigator.setAppBadge).includes('setAppBadge'))",
      );
    });
    if (quiet !== true) throw new Error("navigator.setAppBadge still reaches the app");
  });

  await check("notifications, camera and microphone are asked for, not 'blocked'", async () => {
    await press("T", [MOD]);
    await goTo(`${base}/permissions`);
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Permissions page"),
      "the permissions page",
    );
    const inPage = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().endsWith("/permissions"))
            .executeJavaScript(js, true),
        code,
      );
    const states = () =>
      inPage(`(async () => JSON.stringify([
        Notification.permission,
        ...(await Promise.all(["notifications", "camera", "microphone", "geolocation"].map(
          async (name) => (await navigator.permissions.query({ name })).state,
        ))),
      ]))()`).then((s) => JSON.parse(s));
    // Nobody decided yet: the page may ask (Electron alone says "denied").
    const before = await states();
    if (before.join() !== "default,prompt,prompt,prompt,prompt")
      throw new Error(`undecided: ${before}`);
    // It asks; allowed for now (not remembered), and the page sees it.
    const asked = inPage("Notification.requestPermission()");
    const bar = ui.getByRole("alert").filter({ hasText: "wants to show notifications" });
    await waitFor(() => bar.isVisible(), "the notification question");
    await bar.getByRole("checkbox").uncheck();
    await bar.getByRole("button", { name: "Allow" }).click();
    if ((await asked) !== "granted") throw new Error(`requestPermission gave ${await asked}`);
    const after = await states();
    if (after.join() !== "granted,granted,prompt,prompt,prompt")
      throw new Error(`after allowing: ${after}`);
  });

  await check("a blocked microphone can be allowed again from the site icon", async () => {
    // The same page (in front from the check before): it asks for the
    // microphone and is blocked, remembered for the site.
    const inPage = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().endsWith("/permissions"))
            .executeJavaScript(js, true),
        code,
      );
    const mic = () =>
      inPage("navigator.permissions.query({ name: 'microphone' }).then((s) => s.state)");
    const ask = () =>
      inPage(
        "navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => (s.getTracks().forEach((t) => t.stop()), 'ok'), (e) => e.name)",
      );
    const first = ask();
    const bar = ui.getByRole("alert").filter({ hasText: "wants to use your microphone" });
    await waitFor(() => bar.isVisible(), "the microphone question");
    await bar.getByRole("button", { name: "Block" }).click();
    if ((await first) !== "NotAllowedError") throw new Error(`blocked: ${await first}`);
    // Asked again: refused at once, and the site icon says so.
    if ((await ask()) !== "NotAllowedError") throw new Error("not blocked the second time");
    const icon = ui.getByRole("button", { name: /Blocked here: microphone/ });
    await waitFor(() => icon.isVisible(), "the site icon marking the blocked microphone");
    // Where the page tells people to look: the icon opens the site's
    // permissions, and Allow there holds.
    await icon.click();
    const panel = ui.getByRole("dialog", { name: "Site permissions" });
    await waitFor(() => panel.isVisible(), "the site permissions panel");
    await new Promise((r) => setTimeout(r, 400));
    await shot("09a-site-permissions");
    await panel
      .getByRole("radiogroup", { name: "Microphone" })
      .getByRole("radio", { name: "Allow" })
      .click();
    await waitFor(async () => (await mic()) === "granted", "the microphone allowed for the site");
    await waitFor(
      () =>
        panel
          .getByRole("radiogroup", { name: "Microphone" })
          .getByRole("radio", { name: "Allow" })
          .getAttribute("aria-checked")
          .then((v) => v === "true"),
      "the panel showing it allowed",
    );
    // The page tries again: no question, Luma lets it through (whether a
    // microphone is there is up to the machine).
    const again = await ask();
    if (again === "NotAllowedError") throw new Error("still blocked after allowing");
    if (await bar.isVisible()) throw new Error("asked again after allowing");
    // Where Windows or macOS keeps the microphone from Luma itself (CI
    // runners do), Luma says so and where to switch it on.
    const system = await app.evaluate(({ systemPreferences }) =>
      process.platform === "win32" || process.platform === "darwin"
        ? systemPreferences.getMediaAccessStatus("microphone")
        : "granted",
    );
    if (system === "denied" || system === "restricted") {
      const notice = ui
        .getByRole("alertdialog")
        .filter({ hasText: "doesn't let Luma use the microphone" });
      await waitFor(() => notice.isVisible(), "the notice about the system's setting");
      await notice.getByRole("button", { name: "Close" }).click();
      await waitFor(async () => !(await notice.isVisible()), "the notice closed");
    }
    if (!(await panel.isVisible())) {
      await ui.getByRole("button", { name: /Site permissions$/ }).click();
      await waitFor(() => panel.isVisible(), "the site permissions panel again");
    }
    // Back to asking, for the checks after this one.
    await panel
      .getByRole("radiogroup", { name: "Microphone" })
      .getByRole("radio", { name: "Ask" })
      .click();
    await waitFor(async () => (await mic()) === "prompt", "the microphone back to asking");
    await ui.keyboard.press("Escape");
  });

  await check("Ctrl+T opens a new tab and Ctrl+W closes it", async () => {
    const before = await ui.locator('[role="tab"]').count();
    await press("T", [MOD]);
    await waitFor(
      async () => (await ui.locator('[role="tab"]').count()) === before + 1,
      "one more tab",
    );
    await press("W", [MOD]);
    await waitFor(
      async () => (await ui.locator('[role="tab"]').count()) === before,
      "the tab closed",
    );
  });

  await check("the command palette finds a tab, a closed tab and a command", async () => {
    const open = (key) => press(key, [MOD, "shift"]);
    const palette = ui.locator(".mb-palette");
    const field = palette.locator("input");
    // A tab to find again, closed: "Recently closed" brings it back.
    await ui.evaluate(() =>
      window.moonUI.command({
        type: "openUrl",
        url: "moon://downloads",
        disposition: "foreground",
      }),
    );
    await waitFor(async () => (await ui.locator('[role="tab"]').count()) > 1, "the tab opened");
    const tabs = await ui.locator('[role="tab"]').count();
    await press("W", [MOD]);
    await waitFor(async () => (await ui.locator('[role="tab"]').count()) === tabs - 1, "closed");
    await open("P");
    await waitFor(() => palette.count().then((n) => n === 1), "the palette open");
    await field.fill("downloads");
    const closed = palette.locator(".mb-palette-row", { hasText: "moon://downloads" });
    await waitFor(() => closed.count().then((n) => n > 0), "the closed tab listed");
    await closed.first().click();
    await waitFor(async () => (await ui.locator('[role="tab"]').count()) === tabs, "reopened");
    await waitFor(() => palette.count().then((n) => n === 0), "the palette closed");
    // A command by its name: Escape closes, Ctrl+Shift+E searches only tabs.
    await open("E");
    await waitFor(() => palette.count().then((n) => n === 1), "the tab search open");
    await field.fill("zzzz-nothing");
    await waitFor(
      () =>
        palette
          .locator(".mb-palette-empty")
          .count()
          .then((n) => n === 1),
      "nothing found",
    );
    await field.press("Escape");
    await waitFor(() => palette.count().then((n) => n === 0), "closed by Escape");
    await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
  });

  await check(
    "the reader view shows an article alone, and it goes on the reading list",
    async () => {
      const readerPage = () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://reader/"))
            ?.executeJavaScript(
              `({ h1: document.querySelector("article h1")?.textContent, paras: document.querySelectorAll(".mb-reader-body p").length, unsafe: document.querySelectorAll(".mb-reader-body script, .mb-reader-body [onclick]").length, nav: document.body.innerText.includes("Footer links") })`,
            ),
        );
      await ui.evaluate(
        (url) => window.moonUI.command({ type: "openUrl", url, disposition: "foreground" }),
        `${base}/article`,
      );
      const button = ui.locator('[aria-label="Reader view"]');
      await waitFor(() => button.count().then((n) => n === 1), "the reader view button");
      await button.click();
      let article;
      await waitFor(async () => (article = await readerPage())?.paras >= 12, "the article");
      if (article.h1 !== "Moon notes") throw new Error(`title: ${article.h1}`);
      if (article.unsafe !== 0) throw new Error("a script or handler reached the reader view");
      if (article.nav) throw new Error("the page's footer came along");
      // The address bar shows the article's address, not moon://reader.
      const shown = await ui.locator('[aria-label="Address and search bar"]').inputValue();
      if (!shown.includes("/article")) throw new Error(`address bar: ${shown}`);
      await ui.evaluate(() => window.moonUI.command({ type: "readingAdd" }));
      // reading.list isn't the reader page's: the call is refused.
      const refused = await app.evaluate(async ({ webContents }) => {
        const wc = webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith("moon://reader/"));
        return wc
          .executeJavaScript("window.moon.invoke('reading.list').then(() => false, () => true)")
          .catch(() => true);
      });
      if (!refused) throw new Error("the reader page may list the reading list");
      await ui.evaluate(() =>
        window.moonUI.command({
          type: "openUrl",
          url: "moon://reading/",
          disposition: "foreground",
        }),
      );
      await waitFor(
        () =>
          app.evaluate(({ webContents }) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL().startsWith("moon://reading/"))
              ?.executeJavaScript("document.body.innerText.includes('Moon notes')"),
          ),
        "the article on the reading list",
      );
      await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
      // F9 again in the reader view: back to the page.
      const front = ui.locator('[role="tab"][aria-selected="true"]', { hasText: "Moon notes" });
      if ((await front.count()) === 0)
        await ui.locator('[role="tab"]', { hasText: "Moon notes" }).first().click();
      await waitFor(() => front.count().then((n) => n === 1), "the reader view's tab in front");
      await press("F9");
      await waitFor(
        () =>
          app.evaluate(({ webContents }) =>
            webContents.getAllWebContents().some((w) => w.getURL().endsWith("/article")),
          ),
        "back on the page",
      );
      await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
    },
  );

  await check("dark websites, readable typing and lists, and screenshots", async () => {
    const page = (code) =>
      app.evaluate(
        ({ webContents }, code) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().endsWith("/form"))
            ?.executeJavaScript(code),
        code,
      );
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "openUrl", url, disposition: "foreground" }),
      `${base}/form`,
    );
    await waitFor(async () => (await page("document.readyState")) === "complete", "the form");
    // Typing in a black-on-black field: Luma makes it readable.
    await page("document.getElementById('f').focus(); 1");
    await waitFor(
      async () =>
        (await page("document.getElementById('f').style.getPropertyPriority('color')")) ===
        "important",
      "readable colours in the field",
    );
    // An open list, which Chromium paints on white: Luma gives it the field's colour.
    if (process.platform !== "darwin") {
      const list = "document.getElementById('s')";
      await page(`${list}.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); 1`);
      const colour = await page(`getComputedStyle(${list}.options[1]).backgroundColor`);
      if (colour !== "rgb(32, 27, 62)") throw new Error(`the list is painted ${colour}`);
    }
    // Dark websites: the light page goes dark, and back.
    await ui.evaluate(() => window.moonUI.command({ type: "forceDark" }));
    await waitFor(
      async () =>
        String(await page("getComputedStyle(document.documentElement).filter")).includes("invert"),
      "the page shown dark",
    );
    await ui.evaluate(() => window.moonUI.command({ type: "forceDark" }));
    await waitFor(
      async () =>
        !String(await page("getComputedStyle(document.documentElement).filter")).includes("invert"),
      "the page light again",
    );
    // A screenshot of the whole page lands on the clipboard as a picture.
    await ui.evaluate(() => window.moonUI.command({ type: "screenshot", mode: "page" }));
    await waitFor(
      () =>
        app.evaluate(async ({ clipboard }) => {
          const items = await clipboard.read();
          return items.some((i) => i.types.includes("image/png"));
        }),
      "the screenshot on the clipboard",
    );
    await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
  });

  /** Runs code in the page whose address ends in `path`, or sends it input. */
  const onPage = (path, code) =>
    app.evaluate(
      ({ webContents }, [path, code]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().endsWith(path))
          ?.executeJavaScript(code, true),
      [path, code],
    );
  const inputOn = (path, events) =>
    app.evaluate(
      ({ webContents }, [path, events]) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith(path));
        for (const event of events) wc.sendInputEvent(event);
      },
      [path, events],
    );
  // The window's state as the interface gets it, kept up to date from here on.
  await ui.evaluate(() => {
    window.moonUI.onState((state) => (window.e2eState = state));
  });
  const windowState = () => ui.evaluate(() => window.e2eState);

  await check("parts of a website are hidden by hand, and shown again", async () => {
    const run = (command) => ui.evaluate((c) => window.moonUI.command(c), command);
    await run({ type: "openUrl", url: `${base}/parts`, disposition: "foreground" });
    await waitFor(
      async () => (await onPage("/parts", "document.readyState")) === "complete",
      "the page",
    );
    const picking = () => onPage("/parts", `document.documentElement.childElementCount > 2`);
    const displays = () =>
      onPage(
        "/parts",
        `[...document.querySelectorAll(".promo")].map((e) => getComputedStyle(e).display).join()`,
      );
    const key = (keyCode) =>
      inputOn("/parts", [
        { type: "keyDown", keyCode },
        { type: "keyUp", keyCode },
      ]);
    await run({ type: "hideElement" });
    await waitFor(picking, "the picker");
    const at = await onPage(
      "/parts",
      `(() => { const r = document.querySelector("b").getBoundingClientRect();
        return { x: Math.round(r.x + 6), y: Math.round(r.y + 6) }; })()`,
    );
    await inputOn("/parts", [
      { type: "mouseMove", ...at },
      { type: "mouseDown", button: "left", clickCount: 1, ...at },
      { type: "mouseUp", button: "left", clickCount: 1, ...at },
    ]);
    await new Promise((r) => setTimeout(r, 200));
    await shot("16-hide-part");
    await key("Return");
    await waitFor(async () => (await displays()) === "none,block", "the advert hidden, whole");
    await waitFor(
      async () => (await windowState())?.protection.hidden === 1,
      "Luma Shield to know of it",
    );
    // Escape changes nothing, and the page comes up again without the part.
    await run({ type: "hideElement" });
    await waitFor(picking, "the picker again");
    await key("Escape");
    await waitFor(async () => !(await picking()), "the picker gone");
    await run({ type: "reload" });
    await new Promise((r) => setTimeout(r, 400));
    await waitFor(async () => (await displays()) === "none,block", "it hidden after a reload");
    await ui.getByRole("button", { name: "Luma Shield" }).click();
    await shot("16b-hidden-parts");
    await ui.getByRole("button", { name: "Show again" }).click();
    await waitFor(async () => (await displays()) === "block,block", "everything back");
    await ui.keyboard.press("Escape");
  });

  await check("a page as a PDF, its address and its QR code", async () => {
    const run = (command) => ui.evaluate((c) => window.moonUI.command(c), command);
    await run({ type: "savePdf" });
    const file = await waitFor(
      async () => (await windowState())?.downloads.find((d) => d.filename.startsWith("Parts of")),
      "the PDF among the downloads",
    );
    try {
      if ((await readFile(file.path)).subarray(0, 5).toString() !== "%PDF-")
        throw new Error("that is no PDF");
    } finally {
      await rm(file.path, { force: true });
    }
    await run({ type: "copyAddress" });
    await waitFor(
      async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === `${base}/parts`,
      "the address on the clipboard",
    );
    await run({ type: "qrCode" });
    await ui.getByRole("img", { name: "QR code for this page" }).waitFor({ timeout: 5000 });
    await shot("16c-qr-code");
    await ui.keyboard.press("Escape");
  });

  await check("the media button pauses what plays in another tab", async () => {
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "openUrl", url, disposition: "background" }),
      `${base}/song`,
    );
    await waitFor(
      async () => (await onPage("/song", "document.readyState")) === "complete",
      "the song's page",
    );
    await onPage("/song", `document.getElementById("song").play().then(() => 1)`);
    const button = ui.getByRole("button", { name: "Playing in your tabs" });
    try {
      await button.waitFor({ timeout: 6000 });
    } catch {
      // A machine without sound: Chromium never calls the tab audible there.
      await app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith("/song"));
        wc.emit("audio-state-changed", { audible: true });
      });
      await button.waitFor({ timeout: 5000 });
    }
    await button.click();
    const panel = ui.getByRole("dialog", { name: "Playing in your tabs" });
    await panel.getByText("Moon song").waitFor({ timeout: 5000 });
    await shot("16d-media");
    await panel.getByRole("button", { name: "Pause", exact: true }).click();
    await waitFor(() => onPage("/song", `document.getElementById("song").paused`), "the pause");
    await panel.getByRole("button", { name: "Play", exact: true }).click();
    await waitFor(() => onPage("/song", `!document.getElementById("song").paused`), "it to go on");
    await panel.getByRole("button", { name: /Moon song/ }).click();
    await waitFor(async () => {
      const state = await windowState();
      return state.tabs.find((t) => t.id === state.activeId)?.title === "Moon song";
    }, "the song's tab in front");
    await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
    await waitFor(async () => (await windowState()).media.length === 0, "nothing left playing");
    await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
  });

  await check(
    "two-factor codes stay sealed with the passphrase, and show only unlocked",
    async () => {
      const inSettings = (code) =>
        app.evaluate(
          ({ webContents }, js) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL().startsWith("moon://authenticator"))
              .executeJavaScript(js),
          code,
        );
      await ui.evaluate(() =>
        window.moonUI.command({
          type: "openUrl",
          url: "moon://authenticator/",
          disposition: "foreground",
        }),
      );
      await waitFor(
        async () => (await inSettings("window.moon !== undefined").catch(() => false)) === true,
        "the two-factor page ready",
      );
      const secret = "JBSWY3DPEHPK3PXP";
      const link = `otpauth://totp/Moonbank:luna@example.com?secret=${secret}&issuer=Moonbank`;
      if ((await inSettings("window.moon.invoke('otp.create', 'short')")) === null)
        throw new Error("a short passphrase was taken");
      const made = await inSettings("window.moon.invoke('otp.create', 'moon over the lake')");
      if (made !== null) throw new Error(`setting up failed: ${made}`);
      const added = await inSettings(`window.moon.invoke('otp.add', ${JSON.stringify(link)})`);
      if (added.added !== 1) throw new Error(`not added: ${JSON.stringify(added)}`);
      // The card lists it with a six-digit code, and the secret never reaches the page.
      await waitFor(
        () =>
          inSettings(
            "(() => { const t = document.querySelector('[aria-label=\"Two-factor codes\"]')?.innerText ?? ''; return t.includes('Moonbank') && t.includes('••• •••') && !/\\d{3} \\d{3}/.test(t); })()",
          ),
        "the account with its code hidden",
      );
      // The code stays on one line, however narrow its tile.
      const lines = await inSettings(
        "(() => { const b = document.querySelector('[aria-label=\"Two-factor codes\"] li button.font-mono'); return b.getBoundingClientRect().height / parseFloat(getComputedStyle(b).lineHeight); })()",
      );
      if (lines > 1.5) throw new Error(`the code takes ${lines} lines`);
      // "Show codes" shows them.
      await inSettings(
        "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Show codes').click()",
      );
      await waitFor(
        () =>
          inSettings(
            "/\\d{3} \\d{3}/.test(document.querySelector('[aria-label=\"Two-factor codes\"]')?.innerText ?? '')",
          ),
        "the code shown",
      );
      await inSettings(
        "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Hide codes').click()",
      );
      const list = await inSettings("window.moon.invoke('otp.list')");
      if (JSON.stringify(list).includes(secret)) throw new Error("the secret reached the page");
      const onDisk = await readFile(join(profile, "authenticator.bin"), "latin1");
      if (onDisk.includes(secret) || onDisk.includes("Moonbank"))
        throw new Error("the secret is readable on disk");
      // Locked: no codes; a wrong passphrase doesn't open it, the right one does.
      await inSettings("window.moon.invoke('otp.lock')");
      if ((await inSettings("window.moon.invoke('otp.list')")).length)
        throw new Error("codes while locked");
      await waitFor(
        () => inSettings("!document.body.innerText.includes('Moonbank')"),
        "the codes hidden when locked",
      );
      if ((await inSettings("window.moon.invoke('otp.unlock', 'not the passphrase')")) === null)
        throw new Error("a wrong passphrase unlocked");
      if ((await inSettings("window.moon.invoke('otp.unlock', 'moon over the lake')")) !== null)
        throw new Error("the passphrase didn't unlock");
      if ((await inSettings("window.moon.invoke('otp.list')")).length !== 1)
        throw new Error("the account is gone after unlocking");
      await inSettings("window.moon.invoke('otp.lock')");
    },
  );

  await check(
    "a site's passkey goes to the system's authenticator, for its own site only",
    async () => {
      // Electron alone refuses passkeys; Luma answers. On Linux the stand-in
      // for Windows' API plays the system (macOS and Linux otherwise use
      // Luma's own passkeys, src/main/passkeys.test.ts).
      // Only with the stand-in: on real Windows, Windows Hello's own dialog
      // would wait for a person.
      if (!webauthnMock) return;
      const local = base.replace("127.0.0.1", "localhost");
      await press("T", [MOD]);
      await goTo(`${local}/second`);
      await waitFor(
        async () => (await tabs()).some((t) => t.url.startsWith(`${local}/second`)),
        "the page on localhost",
      );
      const inPage = (code) =>
        app.evaluate(
          ({ webContents }, [start, js]) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL().startsWith(start))
              .executeJavaScript(js, true),
          [`${local}/second`, code],
        );
      const create = (rp) => `(async () => {
      try {
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const cred = await navigator.credentials.create({ publicKey: {
          rp: { ${rp ? `id: "${rp}", ` : ""}name: "Moon test" },
          user: { id: new Uint8Array([1, 2, 3]), name: "luna", displayName: "Luna" },
          challenge, pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        } });
        const text = (b) => new TextDecoder().decode(b);
        return JSON.stringify({
          real: cred instanceof PublicKeyCredential,
          origin: JSON.parse(text(cred.response.clientDataJSON)).origin,
          sent: text(cred.response.attestationObject),
        });
      } catch (e) { return "error:" + e.name; }
    })()`;
      const foreign = await inPage(create("evil.example"));
      if (foreign !== "error:SecurityError") throw new Error(`another site's RP ID: ${foreign}`);
      const made = JSON.parse(await inPage(create(null)));
      if (!made.real || made.origin !== new URL(local).origin)
        throw new Error(`created ${JSON.stringify(made)}`);
      if (!made.sent.includes(";rp=v1:localhost|Moon test|")) throw new Error(`sent ${made.sent}`);
      // A password manager's own passkeys (NordPass wraps the prototype) are
      // asked first: Luma's mustn't hide them.
      const fromExtension = await inPage(
        "navigator.credentials.get({ publicKey: { challenge: new Uint8Array([42]) } }).then((c) => c.id, (e) => 'error:' + e.name)",
      );
      if (fromExtension !== "from-extension")
        throw new Error(`the extension's passkey didn't answer: ${fromExtension}`);
      await press("W", [MOD]);
    },
  );

  await check(
    "a site's two-factor setup is added with one click, and its codes fill in",
    async () => {
      const local = base.replace("127.0.0.1", "localhost");
      const inPage = (path, code) =>
        app.evaluate(
          ({ webContents }, [start, js]) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL().startsWith(start))
              .executeJavaScript(js, true),
          [`${local}${path}`, code],
        );
      await press("T", [MOD]);
      await goTo(`${local}/2fa-setup`);
      // Luma reads the QR code and asks; the vault (set up above) wants its passphrase.
      const add = ui.locator(".mb-dialog button", { hasText: "Add" });
      await waitFor(() => add.count().then((n) => n === 1), "the offer to add the account", 20_000);
      const text = await ui.locator(".mb-dialog").innerText();
      if (!text.includes("Moon Bank")) throw new Error(`the dialog says ${text}`);
      await add.click();
      const field = ui.locator(".mb-dialog input");
      await waitFor(() => field.count().then((n) => n === 1), "the passphrase");
      if ((await field.getAttribute("type")) !== "password")
        throw new Error("the passphrase shows");
      await field.fill("moon over the lake");
      await field.press("Enter");
      // The first code goes straight into the confirmation field.
      await waitFor(
        async () =>
          /^\d{6}$/.test(await inPage("/2fa-setup", "document.querySelector('#otp').value")),
        "the first code filled in",
      );
      await press("W", [MOD]);
      // Signing in later: the code fills in by itself (one box per digit here).
      await press("T", [MOD]);
      await goTo(`${local}/2fa-login`);
      await waitFor(
        async () => (await tabs()).some((t) => t.url.startsWith(`${local}/2fa-login`)),
        "the sign-in page",
      );
      await inPage("/2fa-login", "document.querySelector('#d0').focus()");
      await waitFor(
        async () =>
          /^\d{6}$/.test(
            await inPage(
              "/2fa-login",
              "[...document.querySelectorAll('#boxes input')].map((i) => i.value).join('')",
            ),
          ),
        "the code in the boxes",
      );
      await press("W", [MOD]);
    },
  );

  /** A real click on an element of the page at `path`, `down` pixels below its middle. */
  const realClick = (path, selector, down = 0) =>
    app.evaluate(
      async ({ webContents }, [url, sel, dy]) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url);
        const { x, y } = await wc.executeJavaScript(
          `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + 30), y: Math.round(r.y + r.height / 2) }; })()`,
        );
        for (const type of ["mouseDown", "mouseUp"])
          wc.sendInputEvent({ type, x, y: y + dy, button: "left", clickCount: 1 });
      },
      [`${base}${path}`, selector, down],
    );

  await check("a link to an app in a new window asks, then opens the app", async () => {
    await press("T", [MOD]);
    await goTo(`${base}/app-links`);
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "App links"),
      "the page with app links",
    );
    await app.evaluate(({ shell }) => {
      globalThis.openedApps = [];
      globalThis.realOpen = shell.openExternal;
      shell.openExternal = (url) => (globalThis.openedApps.push(url), Promise.resolve());
    });
    const bar = ui.getByRole("alert").filter({ hasText: "open an app" });
    // Without a click, nothing: a page can't start apps on its own.
    await app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url)
          .executeJavaScript("window.open('moontest://zero'); 0"),
      `${base}/app-links`,
    );
    await new Promise((r) => setTimeout(r, 500));
    if (await bar.count()) throw new Error("asked without a click");
    for (const [selector, url, answer] of [
      ["#blank", "moontest://one", "Block"],
      ["#open", "moontest://two", "Open app"],
    ]) {
      await realClick("/app-links", selector);
      await waitFor(() => bar.isVisible(), `the question for ${selector}`);
      await bar.getByRole("button", { name: answer }).click();
      await waitFor(async () => !(await bar.count()), "the question answered");
      const opened = await app.evaluate(() => globalThis.openedApps);
      if (opened.includes(url) !== (answer === "Open app"))
        throw new Error(`${selector}, ${answer}: opened ${JSON.stringify(opened)}`);
    }
    await app.evaluate(({ shell }) => {
      shell.openExternal = globalThis.realOpen;
    });
    await press("W", [MOD]);
  });

  await check("signing up offers a strong password, for both fields", async () => {
    await press("T", [MOD]);
    await goTo(`${base}/signup`);
    await waitFor(async () => (await tabs()).some((t) => t.title === "Sign up"), "the sign-up");
    const values = () =>
      app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL() === url)
            .executeJavaScript("[pw.value, again.value]"),
        `${base}/signup`,
      );
    // The offer opens under the field; its row is about 45 pixels below.
    await waitFor(async () => {
      await realClick("/signup", "#pw");
      await new Promise((r) => setTimeout(r, 700));
      await realClick("/signup", "#pw", 52);
      await new Promise((r) => setTimeout(r, 200));
      return !!(await values())[0];
    }, "the strong password filled in");
    const [pw, again] = await values();
    if (pw.length !== 20 || pw !== again) throw new Error(`filled ${pw} / ${again}`);
    await press("W", [MOD]);
  });

  await check("a site can be left alone when it isn't about two-factor codes", async () => {
    const vault = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://authenticator"))
            .executeJavaScript(`window.moon.invoke(${js})`),
        code,
      );
    await vault("'otp.lock'");
    const url = `${base.replace("127.0.0.1", "localhost")}/2fa-login`;
    await press("T", [MOD]);
    await goTo(url);
    await waitFor(async () => (await tabs()).some((t) => t.url === url), "the sign-in page");
    const focus = () =>
      app.evaluate(
        ({ webContents }, u) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL() === u)
            .executeJavaScript("document.activeElement.blur(); d0.focus(); 0", true),
        url,
      );
    const dialog = ui.locator(".mb-dialog");
    await waitFor(async () => {
      if (!(await dialog.count())) await focus();
      await new Promise((r) => setTimeout(r, 400));
      return (await dialog.count()) === 1;
    }, "the question for the passphrase");
    await dialog.getByText("Don't ask on this site again").click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await waitFor(async () => (await vault("'otp.status'")).muted === 1, "the site left alone");
    await focus();
    await new Promise((r) => setTimeout(r, 600));
    if (await dialog.count()) throw new Error("asked again on the same page");
    await vault("'otp.unmuteAll'");
    if ((await vault("'otp.status'")).muted !== 0) throw new Error("still left alone");
    await press("W", [MOD]);
  });

  /**
   * Closes the settings tab in front and waits until its page is gone: the
   * next check looking for one would find it while it is still closing.
   */
  const closeSettings = async () => {
    await ui.evaluate(() => window.moonUI.command({ type: "closeTab" }));
    await waitFor(
      () =>
        app.evaluate(
          ({ webContents }) =>
            !webContents.getAllWebContents().some((w) => w.getURL().startsWith("moon://settings")),
        ),
      "the settings tab closed",
    );
  };

  await check("settings can be searched", async () => {
    await ui.evaluate(() =>
      window.moonUI.command({
        type: "openUrl",
        url: "moon://settings/",
        disposition: "foreground",
      }),
    );
    const inSettings = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://settings"))
            .executeJavaScript(js),
        code,
      );
    await waitFor(
      async () =>
        (await inSettings("!!document.querySelector('input[type=search]')").catch(() => false)) ===
        true,
      "the settings search",
    );
    const visible = () =>
      inSettings(
        "[...document.querySelectorAll('section.mb-glass')].filter((s) => !s.hidden).map((s) => s.id).join(',')",
      );
    const all = await visible();
    await inSettings(`(() => {
      const f = document.querySelector('input[type=search]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, 'two-factor');
      f.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => (await visible()) !== all, "the search to filter");
    const found = (await visible()).split(",");
    if (!found.includes("two-factor") || found.length > 3)
      throw new Error(`searching "two-factor" shows ${found}`);
    await closeSettings();
  });

  await check("sync pairs a phone by QR code, and only that phone gets in", async () => {
    // The phone, written apart from Luma's own code: the protocol as documented.
    const settingsTab = () =>
      app.evaluate(({ webContents }) =>
        webContents.getAllWebContents().find((w) => w.getURL().startsWith("moon://settings")),
      );
    const inSettings = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://settings"))
            .executeJavaScript(js),
        code,
      );
    await ui.evaluate(() =>
      window.moonUI.command({
        type: "openUrl",
        url: "moon://settings/#sync",
        disposition: "foreground",
      }),
    );
    await waitFor(async () => !!(await settingsTab()), "the settings");
    await waitFor(
      async () => (await inSettings("window.moon !== undefined").catch(() => false)) === true,
      "the settings page ready",
    );
    await inSettings("window.moon.invoke('settings.set', { syncEnabled: true })");
    // Without a keyring to keep the keys encrypted (Linux CI), Luma doesn't pair at all.
    const status = await inSettings("window.moon.invoke('sync.status')");
    if (!status.canEncrypt) {
      if (await inSettings("window.moon.invoke('sync.pair')"))
        throw new Error("a pairing code without a keyring");
      const reached = await fetch("http://127.0.0.1:47913/luma-sync", { method: "POST" }).then(
        () => true,
        () => false,
      );
      if (reached) throw new Error("sync listens without a keyring");
      await inSettings("window.moon.invoke('settings.set', { syncEnabled: false })");
      await closeSettings();
      return;
    }
    let code;
    await waitFor(async () => {
      code = await inSettings("window.moon.invoke('sync.pair')");
      return !!code;
    }, "a pairing code");
    const pairing = JSON.parse(code.text.replace(/^luma-sync:/, ""));
    const url = (path) => `http://127.0.0.1:${pairing.port}${path}`;
    const post = (path, body, headers = {}) =>
      fetch(url(path), { method: "POST", body, headers }).then(async (r) => ({
        status: r.status,
        body: await r.text(),
      }));

    const secret = Buffer.from(pairing.secret, "base64url");
    const phone = createECDH("prime256v1");
    const phoneKey = phone.generateKeys().toString("base64url");
    const id = `phone-${randomUUID()}`;
    const proof = createHmac("sha256", secret)
      .update(`luma-pair|${id}|${phoneKey}`)
      .digest("base64url");
    // A wrong proof (someone who didn't see the code) uses the code up and is refused.
    const wrong = await post(
      "/luma-sync/pair",
      JSON.stringify({
        id,
        name: "Eve",
        key: phoneKey,
        proof: randomBytes(32).toString("base64url"),
      }),
    );
    if (wrong.status !== 403) throw new Error(`a wrong proof got ${wrong.status}`);
    await waitFor(async () => {
      code = await inSettings("window.moon.invoke('sync.pair')");
      return !!code;
    }, "a new pairing code");
    const fresh = JSON.parse(code.text.replace(/^luma-sync:/, ""));
    const secret2 = Buffer.from(fresh.secret, "base64url");
    const proof2 = createHmac("sha256", secret2)
      .update(`luma-pair|${id}|${phoneKey}`)
      .digest("base64url");
    const paired = post(
      "/luma-sync/pair",
      JSON.stringify({ id, name: "Test phone", key: phoneKey, proof: proof2 }),
    );
    // This computer asks first.
    const yes = ui.locator(".mb-dialog button", { hasText: "Sync" });
    await waitFor(() => yes.count().then((n) => n === 1), "the question before pairing");
    await yes.click();
    const answer = await paired;
    if (answer.status !== 200) throw new Error(`pairing got ${answer.status}`);
    const reply = JSON.parse(answer.body);
    const expected = createHmac("sha256", secret2).update(`luma-paired|${id}`).digest("base64url");
    if (reply.proof !== expected) throw new Error("the computer's proof doesn't match");
    const key = Buffer.from(
      hkdfSync(
        "sha256",
        phone.computeSecret(Buffer.from(fresh.key, "base64url")),
        secret2,
        "luma-sync-v1",
        32,
      ),
    );
    const seal = (text, direction = "to-computer") => {
      const nonce = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, nonce);
      c.setAAD(Buffer.from(`luma-sync-v1|${id}|${direction}`));
      const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
      return Buffer.concat([nonce, c.getAuthTag(), body]).toString("base64url");
    };
    const unseal = (sealed) => {
      const data = Buffer.from(sealed, "base64url");
      const d = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      d.setAAD(Buffer.from(`luma-sync-v1|${id}|to-phone`));
      d.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString("utf8");
    };
    const message = (extra = {}) =>
      JSON.stringify({
        v: 1,
        from: { id, name: "Test phone" },
        time: Date.now(),
        bookmarks: [
          { url: "https://phone.example/saved", title: "From the phone", addedAt: Date.now() },
        ],
        reading: [
          {
            url: "https://phone.example/read",
            title: "Read later",
            excerpt: "",
            addedAt: Date.now(),
            readAt: 0,
          },
        ],
        removed: { bookmarks: [], reading: [] },
        tabs: [{ url: "https://phone.example/tab", title: "Phone tab" }],
        ...extra,
      });
    const sealed = seal(message());
    const synced = await post("/luma-sync", sealed, { "x-luma-device": id });
    if (synced.status !== 200) throw new Error(`sync got ${synced.status}`);
    const back = JSON.parse(unseal(synced.body));
    if (!back.bookmarks.some((b) => b.url === "https://phone.example/saved"))
      throw new Error("the merged bookmarks lack the phone's");
    if (!Array.isArray(back.tabs)) throw new Error("no tabs came back");
    const bookmarks = await inSettings("window.moon.invoke('settings.get').then(() => 1)").then(
      () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://settings"))
            .executeJavaScript("window.moon.invoke('sync.status')"),
        ),
    );
    if (bookmarks.devices[0]?.tabs !== 1) throw new Error("the phone's tab isn't known here");
    // The palette lists the phone's tabs.
    await press("P", [MOD, "shift"]);
    await ui.locator(".mb-palette input").fill("Phone tab");
    await waitFor(
      () =>
        ui
          .locator(".mb-palette-row", { hasText: "phone.example/tab" })
          .count()
          .then((n) => n === 1),
      "the phone's tab in the palette",
    );
    await ui.locator(".mb-palette input").press("Escape");

    // Attacks: the same message again, a changed one, another device, an old one.
    const replay = await post("/luma-sync", sealed, { "x-luma-device": id });
    if (replay.status !== 403) throw new Error(`a replay got ${replay.status}`);
    const bytes = Buffer.from(seal(message()), "base64url");
    bytes[bytes.length - 1] ^= 1;
    const changed = await post("/luma-sync", bytes.toString("base64url"), { "x-luma-device": id });
    if (changed.status !== 403) throw new Error(`a changed message got ${changed.status}`);
    const stranger = await post("/luma-sync", seal(message()), {
      "x-luma-device": "phone-unknown-1",
    });
    if (stranger.status !== 403) throw new Error(`an unknown device got ${stranger.status}`);
    const old = await post("/luma-sync", seal(message({ time: Date.now() - 10 * 60_000 })), {
      "x-luma-device": id,
    });
    if (old.status !== 403) throw new Error(`an old message got ${old.status}`);
    const bounced = await post("/luma-sync", seal(message(), "to-phone"), { "x-luma-device": id });
    if (bounced.status !== 403) throw new Error(`a bounced message got ${bounced.status}`);

    // Removed here: the phone's device is gone, its messages refused.
    await inSettings(`window.moon.invoke('sync.remove', ${JSON.stringify(id)})`);
    const removed = await post("/luma-sync", seal(message()), { "x-luma-device": id });
    if (removed.status !== 403) throw new Error(`a removed device got ${removed.status}`);
    await inSettings("window.moon.invoke('settings.set', { syncEnabled: false })");
    await closeSettings();
  });

  await check("a bang opens its site in a new tab", async () => {
    // Record where new tabs start navigating: the bang's own address, before
    // the site gets to redirect it (Wikipedia jumps straight to an article).
    const url = await app.evaluate(async ({ app: electronApp, webContents }) => {
      const started = [];
      const onCreated = (_event, contents) =>
        contents.on("did-start-navigation", (details) => {
          if (details.isMainFrame) started.push(details.url);
        });
      electronApp.on("web-contents-created", onCreated);
      try {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith("moon://ui"));
        await wc.executeJavaScript(
          "window.moonUI.command({ type: 'navigate', input: 'full moon !w', disposition: 'background' })",
        );
        for (let i = 0; i < 60 && !started.some((u) => u.includes("wikipedia")); i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
      } finally {
        electronApp.off("web-contents-created", onCreated);
      }
      return started.find((u) => u.includes("wikipedia"));
    });
    if (url !== "https://en.wikipedia.org/w/index.php?search=full+moon") {
      throw new Error(`the Wikipedia tab started at ${url}`);
    }
  });

  await check("settings open and save through the internal API", async () => {
    await press(",", [MOD]);
    await waitFor(
      async () => (await tabs()).some((t) => t.url.startsWith("moon://settings")),
      "moon://settings",
    );
    const result = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://settings"));
      await new Promise((r) => setTimeout(r, 500));
      return wc.executeJavaScript(
        "window.moon.invoke('settings.set', { showHomeButton: true }).then(s => s.showHomeButton)",
      );
    });
    if (result !== true) throw new Error(`settings.set returned ${result}`);
    await waitFor(() => ui.getByRole("button", { name: "Home" }).isVisible(), "the home button");
  });
  await new Promise((r) => setTimeout(r, 600));
  await shot("06-settings");

  await check("internal pages may only use their own methods", async () => {
    const err = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://settings"));
      return wc.executeJavaScript(
        "window.moon.invoke('history.remove', ['x']).then(() => 'allowed', e => 'refused')",
      );
    });
    if (err !== "refused") throw new Error(`settings page could call history.remove (${err})`);
  });

  await check("history recorded the visit", async () => {
    const found = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://settings"));
      await wc.loadURL("moon://history/");
      await new Promise((r) => setTimeout(r, 500));
      return wc.executeJavaScript(
        "window.moon.invoke('history.query', { text: 'Moon test' }).then(list => list.length)",
      );
    });
    if (!found) throw new Error("the test page is not in the history");
  });
  await shot("07-history");

  await check("a search from the address bar shows up under History → Searches", async () => {
    const before = await stripIds();
    await ui.evaluate(() =>
      window.moonUI.command({
        type: "navigate",
        input: "luma moon e2e query",
        disposition: "background",
      }),
    );
    await waitFor(async () => (await stripIds()).length === before.length + 1, "the search's tab");
    for (const id of await stripIds())
      if (!before.includes(id))
        await ui.evaluate((tabId) => window.moonUI.command({ type: "close", tabId }), Number(id));
    const shown = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://history"));
      await wc.loadURL("moon://history/#searches");
      for (let i = 0; i < 40; i++) {
        const text = await wc.executeJavaScript("document.body.innerText");
        if (text.includes("luma moon e2e query")) return true;
        await new Promise((r) => setTimeout(r, 150));
      }
      return wc.executeJavaScript("document.body.innerText");
    });
    if (shown !== true) throw new Error(`not listed: ${String(shown).slice(0, 300)}`);
    // Removing it takes it off the list.
    const left = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://history"));
      return wc.executeJavaScript(`(async () => {
        const list = await window.moon.invoke("searches.query", { text: "luma moon e2e" });
        await window.moon.invoke("searches.remove", list.map((e) => e.time));
        return (await window.moon.invoke("searches.query", { text: "luma moon e2e" })).length;
      })()`);
    });
    if (left !== 0) throw new Error(`still there: ${left}`);
  });

  await check("bookmarks and history import from Comet", async () => {
    const result = await app.evaluate(async ({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://history"));
      await wc.loadURL("moon://settings/#import");
      await new Promise((r) => setTimeout(r, 500));
      return wc.executeJavaScript(`(async () => {
        const found = await window.moon.invoke("import.detect");
        const comet = found.find((p) => p.browser === "Comet");
        if (!comet) return { error: "Comet not detected: " + JSON.stringify(found) };
        return window.moon.invoke("import.run", comet.path, { bookmarks: true, history: true });
      })()`);
    });
    // 4 on this computer, 1 more from the account (Crunchyroll is in both).
    if (result.error || result.bookmarks !== 5 || result.history !== 1)
      throw new Error(JSON.stringify(result));
    const bookmarked = await app.evaluate(({ webContents }) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://settings"));
      return wc.executeJavaScript("window.moon.invoke('settings.get').then(() => true)");
    });
    if (!bookmarked) throw new Error("settings page gone");
  });
  await new Promise((r) => setTimeout(r, 400));
  await shot("08-import");

  await check("imported bookmark folders are on the bookmarks bar and open", async () => {
    // The import switched the bar on, with Comet's folders as they were.
    const bar = ui.getByRole("navigation", { name: "Bookmarks bar" });
    await waitFor(() => bar.isVisible(), "the bookmarks bar");
    const names = await bar.getByRole("button").allTextContents();
    for (const name of ["Perplexity", "Anime", "Other bookmarks"])
      if (!names.includes(name)) throw new Error(`bar: ${names.join()}`);
    // A folder opens as a menu; a folder in it opens in its place.
    await bar.getByRole("button", { name: "Anime" }).click();
    const anime = ui.getByRole("menu", { name: "Anime" });
    await waitFor(() => anime.getByText("Crunchyroll").isVisible(), "the Anime folder");
    // The account's Anime folder is the same folder, its subfolder inside.
    await waitFor(
      () => anime.getByRole("menuitem", { name: "Movie night", exact: true }).isVisible(),
      "the account bookmarks' subfolder",
    );
    await anime.getByRole("menuitem", { name: "New", exact: true }).click();
    const inner = ui.getByRole("menu", { name: "New" });
    await waitFor(() => inner.getByText("From a folder").isVisible(), "the folder in it");
    await new Promise((r) => setTimeout(r, 300));
    await shot("08a-bookmark-folder");
    // Ctrl+click (Cmd+click on macOS): in a background tab.
    await inner
      .getByRole("menuitem", { name: "From a folder" })
      .click({ modifiers: [MOD === "meta" ? "Meta" : "Control"] });
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "From a folder"),
      "the bookmark to open",
    );
    await ui.keyboard.press("Escape");
    // The star edits the page's bookmark: here, it goes onto the bar itself.
    await ui.getByRole("tab", { name: /From a folder/ }).click();
    const star = ui.getByRole("button", { name: "Edit bookmark" });
    await waitFor(() => star.isVisible(), "the star of a bookmarked page");
    await star.click();
    const editor = ui.getByRole("dialog", { name: "Bookmark" });
    await waitFor(() => editor.isVisible(), "the bookmark editor");
    const folderSelect = editor.getByRole("combobox", { name: "Folder" });
    if ((await folderSelect.locator("option:checked").textContent()) !== "Anime / New")
      throw new Error("the editor doesn't show the bookmark's folder");
    await new Promise((r) => setTimeout(r, 500));
    await shot("08b-bookmark-editor");
    await folderSelect.selectOption({ label: "Bookmarks bar" });
    await editor.getByRole("button", { name: "Done" }).click();
    await waitFor(
      async () => (await bar.getByRole("button").allTextContents()).includes("From a folder"),
      "the bookmark on the bar",
    );
    // moon://bookmarks lists the folders too.
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill("moon://bookmarks");
    await box.press("Enter");
    await waitFor(
      () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://bookmarks"))
            ?.executeJavaScript("document.body.innerText.includes('Anime')"),
        ),
      "the folders on moon://bookmarks",
    );
    await new Promise((r) => setTimeout(r, 500));
    await shot("08c-bookmarks-page");
    // The bar is a choice: from the menu, and from moon://bookmarks.
    await ui.getByRole("button", { name: "Menu" }).click();
    await ui.getByRole("menuitem", { name: "View", exact: true }).click();
    const barSwitch = ui.getByRole("menuitemcheckbox", { name: "Show bookmarks bar" });
    await waitFor(() => barSwitch.isVisible(), "the bookmarks bar switch in the menu");
    if ((await barSwitch.getAttribute("aria-checked")) !== "true") throw new Error("not checked");
    await barSwitch.click();
    await waitFor(async () => !(await bar.isVisible()), "the bar to hide");
    await barSwitch.click();
    await waitFor(() => bar.isVisible(), "the bar to show again");
    await ui.keyboard.press("Escape");
    const fromPage = (visible) =>
      app.evaluate(
        ({ webContents }, v) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://bookmarks"))
            .executeJavaScript(`window.moon.invoke("bookmarks.showBar", ${v})`),
        visible,
      );
    await fromPage(false);
    await waitFor(async () => !(await bar.isVisible()), "the bar to hide from the page");
    await fromPage(true);
    await waitFor(() => bar.isVisible(), "the bar to show from the page");
  });

  await check("folders get folders inside: from the folder menu and the star", async () => {
    const bookmarks = () =>
      app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith("moon://bookmarks"))
          .executeJavaScript(`window.moon.invoke("bookmarks.list")`),
      );
    const bar = ui.getByRole("navigation", { name: "Bookmarks bar" });
    // From the Anime folder's menu, named in Luma's dialog.
    await bar.getByRole("button", { name: "Anime" }).click();
    const anime = ui.getByRole("menu", { name: "Anime" });
    await waitFor(() => anime.isVisible(), "the Anime folder");
    await anime.getByRole("menuitem", { name: "New folder in “Anime”" }).click();
    const dialog = ui.getByRole("alertdialog");
    await waitFor(() => dialog.isVisible(), "the New folder dialog");
    if (!(await dialog.textContent()).includes("In “Anime”"))
      throw new Error(`dialog: ${await dialog.textContent()}`);
    await dialog.getByRole("textbox").fill("Still to watch");
    await dialog.getByRole("textbox").press("Enter");
    const inAnime = await waitFor(async () => {
      const list = await bookmarks();
      const folder = list.find((b) => b.isFolder && b.title === "Anime" && b.parent === null);
      return list.find(
        (b) => b.isFolder && b.title === "Still to watch" && b.parent === folder?.id,
      );
    }, "the folder in Anime");
    // The star's editor makes one in the chosen folder, and the bookmark goes in.
    await press("T", [MOD]);
    await goTo(`${base}/folder-page`);
    const star = ui.getByRole("button", { name: "Edit bookmark" });
    await waitFor(() => star.isVisible(), "the star of the bookmarked page");
    await star.click();
    const editor = ui.getByRole("dialog", { name: "Bookmark" });
    await waitFor(() => editor.isVisible(), "the bookmark editor");
    const folderSelect = editor.getByRole("combobox", { name: "Folder" });
    await folderSelect.selectOption({ label: "Anime / Still to watch" });
    await editor.getByRole("button", { name: "New folder", exact: true }).click();
    const name = editor.getByRole("textbox", { name: "New folder in “Anime / Still to watch”" });
    await name.fill("Season two");
    await name.press("Enter");
    await waitFor(
      async () =>
        (await folderSelect.locator("option:checked").textContent()) ===
        "Anime / Still to watch / Season two",
      "the new folder to be chosen",
    );
    await new Promise((r) => setTimeout(r, 400));
    await shot("08d-new-folder-in-editor");
    await editor.getByRole("button", { name: "Done" }).click();
    await waitFor(async () => {
      const list = await bookmarks();
      const season = list.find(
        (b) => b.isFolder && b.title === "Season two" && b.parent === inAnime.id,
      );
      const page = list.find((b) => !b.isFolder && b.title === "From a folder");
      return season && page?.parent === season.id;
    }, "the bookmark in the new folder");
  });

  await check("the extensions page lists, switches off and on", async () => {
    const result = await app.evaluate(async ({ webContents, session }, id) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("moon://settings"));
      await wc.loadURL("moon://extensions/");
      await new Promise((r) => setTimeout(r, 500));
      const list = await wc.executeJavaScript("window.moon.invoke('extensions.list')");
      await wc.executeJavaScript(`window.moon.invoke('extensions.setEnabled', '${id}', false)`);
      const off = !session.defaultSession.extensions.getExtension(id);
      await wc.executeJavaScript(`window.moon.invoke('extensions.setEnabled', '${id}', true)`);
      const on = !!session.defaultSession.extensions.getExtension(id);
      return { names: list.map((e) => e.name), errors: list[0]?.errors ?? [], off, on };
    }, EXTENSION_ID);
    if (result.names.join() !== "Moon Test Extension" || !result.off || !result.on)
      throw new Error(JSON.stringify(result));
    // The service worker's console.error is listed, like Chrome's "Errors".
    if (!result.errors.some((e) => e.message.includes("moon-test: an error")))
      throw new Error(`errors: ${JSON.stringify(result.errors)}`);
    // A failed Windows Hello request says why (here: the stand-in's cancelled
    // dialog), and so does one that only worked with the older options.
    if (
      webauthnMock &&
      !(
        result.errors.some((e) =>
          e.message.includes(
            "Windows Hello (navigator.credentials.create) failed: NotAllowedError",
          ),
        ) &&
        result.errors.some(
          ({ message: e }) =>
            /Windows Hello \(navigator\.credentials\.create\) worked on try [23]/.test(e) &&
            e.includes("with the older options") &&
            e.includes("0x80090027"),
        )
      )
    )
      throw new Error(`no WebAuthn diagnosis in ${JSON.stringify(result.errors)}`);
    // Starting the worker while it is still being registered isn't an error,
    // the chrome.* API preloads load (with --no-sandbox too), and a message
    // nobody listened for isn't listed (it's no one's own extension).
    if (
      result.errors.some(
        ({ message: e }) =>
          e.includes("service worker didn't start") ||
          e.includes("Unable to load preload") ||
          e.includes("Receiving end does not exist"),
      )
    )
      throw new Error(`errors: ${JSON.stringify(result.errors)}`);
  });
  await check("an extension's shortcut can be changed, but not to one of Luma's", async () => {
    const page = await waitFor(
      () => app.windows().find((p) => p.url().startsWith("moon://extensions")),
      "the extensions page",
    );
    const front = await ui
      .locator('[role="tab"][aria-selected="true"]')
      .getAttribute("data-tab-id");
    const show = (id) =>
      ui.evaluate((tabId) => window.moonUI.command({ type: "activate", tabId }), Number(id));
    await show(
      await ui.locator('[role="tab"][title="Extensions"]').first().getAttribute("data-tab-id"),
    );
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    const row = page.getByRole("listitem").filter({ hasText: "Count up" });
    const button = row.getByRole("button", { name: /\+K|K$|Press|\+J|J$/ });
    await button.click();
    await waitFor(
      async () => (await button.textContent()) === "Press the keys…",
      "the page to wait for keys",
    );
    const modifier = MOD === "meta" ? "Meta" : "Control";
    await page.keyboard.press(`${modifier}+C`);
    await waitFor(
      () => page.getByRole("alert").filter({ hasText: "Luma uses these keys itself." }).count(),
      "Luma's own keys to be refused",
    );
    await shot("09a-extension-shortcuts");
    await page.keyboard.press("Alt+Shift+J");
    await waitFor(
      async () => /(Alt\+Shift\+|⌥⇧)J/.test((await button.textContent()) ?? ""),
      "the new shortcut",
    );
    const list = await page.evaluate(() => window.moon.invoke("extensions.list"));
    if (!/J$/.test(list[0].shortcuts.find((s) => s.name === "count").keys))
      throw new Error(JSON.stringify(list[0].shortcuts));
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await show(front);
  });
  await new Promise((r) => setTimeout(r, 500));
  await shot("09-extensions");

  /** Calls a method of moon://extensions, which the settings tab shows now. */
  const extensionsPage = (method, ...args) =>
    app.evaluate(
      ({ webContents }, [name, params]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith("moon://extensions"))
          .executeJavaScript(
            `window.moon.invoke(${JSON.stringify([name, ...params]).slice(1, -1)})`,
          ),
      [method, args],
    );
  const loadedIds = () =>
    app.evaluate(({ session }) =>
      session.defaultSession.extensions.getAllExtensions().map((e) => e.id),
    );

  await check(
    "the extensions page shows site access and switches a site asked for later",
    async () => {
      const page = await waitFor(
        () => app.windows().find((p) => p.url().startsWith("moon://extensions")),
        "the extensions page",
      );
      const card = page.getByRole("article", { name: "Moon Test Extension" });
      await card.getByRole("button", { name: /Site access/ }).click();
      const list = card.getByRole("list", { name: "Moon Test Extension site access" });
      await waitFor(() => list.isVisible(), "the site access list");
      const text = await list.textContent();
      // From the manifest (its host permission and content script): allowed at install.
      if (!text.includes("127.0.0.1") || !text.includes("Allowed when installed"))
        throw new Error(`list: ${text}`);
      const toggle = list.getByRole("checkbox", {
        name: "Allow Moon Test Extension on moon.example",
      });
      if (await toggle.isChecked()) throw new Error("an optional site was on from the start");
      const contains = () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://extensions"))
            .executeJavaScript("window.moon.invoke('extensions.list')")
            .then((l) => l.find((e) => e.name === "Moon Test Extension").siteAccess),
        );
      await toggle.click();
      await waitFor(
        async () => (await contains()).some((s) => s.label === "moon.example" && s.allowed),
        "the site to be allowed",
      );
      await waitFor(async () => {
        const prefs = JSON.parse(await readFile(join(profile, "extensions.json"), "utf8"));
        return prefs.granted?.[EXTENSION_ID]?.origins?.includes("https://moon.example/*");
      }, "the allowed site in extensions.json");
      await waitFor(() => toggle.isChecked(), "the switch to show it on");
      await toggle.click();
      await waitFor(
        async () => (await contains()).some((s) => s.label === "moon.example" && !s.allowed),
        "the site to be taken back",
      );
    },
  );

  await check("developer mode loads, reloads and removes an unpacked extension", async () => {
    const folder = join(profile, "my-extension");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "manifest.json"),
      JSON.stringify({ manifest_version: 3, name: "My Own Extension", version: "0.1" }),
    );
    // Only in developer mode.
    if ((await extensionsPage("extensions.loadUnpacked")) !== null) throw new Error("loaded");
    await extensionsPage("extensions.setDeveloperMode", true);
    // The folder picker answered; the confirmation is Luma's own dialog.
    await app.evaluate(({ dialog }, dir) => {
      globalThis.__dialogs = [dialog.showOpenDialog, dialog.showMessageBox];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
      dialog.showMessageBox = async () => {
        throw new Error("the system's message box was used");
      };
    }, folder);
    const loading = extensionsPage("extensions.loadUnpacked");
    const add = ui.getByRole("alertdialog");
    await waitFor(() => add.isVisible(), "the Add extension dialog");
    const addText = await add.textContent();
    if (!addText.includes("Add “My Own Extension” to Luma?")) throw new Error(`dialog: ${addText}`);
    await new Promise((r) => setTimeout(r, 400));
    await shot("09a-dialog-add-extension");
    await add.getByRole("button", { name: "Add extension" }).click();
    const error = await loading;
    await app.evaluate(({ dialog }) => {
      [dialog.showOpenDialog, dialog.showMessageBox] = globalThis.__dialogs;
    });
    if (error !== null) throw new Error(error);
    if (await add.isVisible()) throw new Error("the dialog stayed");
    const mine = (await extensionsPage("extensions.list")).find((e) => e.unpacked);
    if (mine?.name !== "My Own Extension" || mine.path !== folder || !mine.enabled)
      throw new Error(JSON.stringify(mine));
    if (!(await loadedIds()).includes(mine.id)) throw new Error("not loaded");
    await extensionsPage("extensions.reload", mine.id);
    if (!(await loadedIds()).includes(mine.id)) throw new Error("not loaded after reload");
    // Developer mode off: it stops; on again: it's back.
    await extensionsPage("extensions.setDeveloperMode", false);
    if ((await loadedIds()).includes(mine.id)) throw new Error("runs without developer mode");
    await extensionsPage("extensions.setDeveloperMode", true);
    if (!(await loadedIds()).includes(mine.id)) throw new Error("not back");
    await extensionsPage("extensions.remove", mine.id);
    if ((await loadedIds()).includes(mine.id)) throw new Error("still loaded");
    await access(join(folder, "manifest.json")); // the folder stays
    await extensionsPage("extensions.setDeveloperMode", false);
  });

  await check("a damaged extension is found and offered a repair", async () => {
    // A Web Store package whose service worker got cut off on disk.
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({
      type: "spki",
      format: "der",
    });
    const id = [...createHash("sha256").update(key).digest("hex").slice(0, 32)]
      .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
      .join("");
    const dir = join(profile, "Extensions", id, "1.0.0_0");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Damaged Extension",
        version: "1.0.0",
        key: key.toString("base64"),
        background: { service_worker: "background.js" },
      }),
    );
    await writeFile(join(dir, "background.js"), "chrome.runtime.onInstalled.addListener(() => {\n");
    await extensionsPage("extensions.setEnabled", id, true);
    const damaged = await waitFor(
      async () => (await extensionsPage("extensions.list")).find((e) => e.id === id && e.damaged),
      "the extension to be found damaged",
      40_000,
    );
    if (!damaged.errors.some((e) => e.message.includes("files are damaged")))
      throw new Error(JSON.stringify(damaged.errors));
    await extensionsPage("extensions.remove", id);
  });

  /** Runs `code` in the tab showing the dialog test page. */
  const inTestPage = (code) =>
    app.evaluate(({ webContents }, js) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith("/dialogs"));
      return wc.executeJavaScript(js, true);
    }, code);

  await check("pages ask in Luma's own dialogs, not the system's", async () => {
    const box = ui.getByRole("combobox", { name: "Address and search bar" });
    await box.click();
    await box.fill(`${base}/dialogs`);
    await box.press("Enter");
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Dialog test page"),
      "the dialog test page",
    );
    const dialog = ui.getByRole("alertdialog");
    const host = new URL(base).host;
    // confirm(): the page waits for the answer.
    const confirmed = inTestPage("confirm('Keep the moon?\\nIt is ours.')");
    await waitFor(() => dialog.isVisible(), "the confirm dialog");
    const text = await dialog.textContent();
    if (!text.includes(`${host} says`) || !text.includes("Keep the moon?"))
      throw new Error(`confirm dialog: ${text}`);
    await new Promise((r) => setTimeout(r, 400));
    await shot("09b-dialog-confirm");
    await dialog.getByRole("button", { name: "OK" }).click();
    if ((await confirmed) !== true) throw new Error(`confirm gave ${await confirmed}`);
    // prompt(): typed text and Enter; from the second dialog on, a page can be stopped.
    const prompted = inTestPage("prompt('Your name?', 'Luna')");
    await waitFor(() => dialog.isVisible(), "the prompt dialog");
    const field = dialog.getByRole("textbox");
    if ((await field.inputValue()) !== "Luna") throw new Error("prompt default");
    await field.fill("Selene");
    await field.press("Enter");
    if ((await prompted) !== "Selene") throw new Error(`prompt gave ${await prompted}`);
    // alert(), dismissed with Escape, and no more dialogs from this page.
    const alerted = inTestPage("alert('Goodnight'), 'done'");
    await waitFor(() => dialog.isVisible(), "the alert dialog");
    await dialog.getByRole("checkbox").check();
    await ui.keyboard.press("Escape");
    if ((await alerted) !== "done") throw new Error("alert didn't return");
    if ((await inTestPage("confirm('Again?')")) !== false) throw new Error("not stopped");
    // A program download is asked about, and held under a name nothing
    // runs until it's kept — even once it has finished.
    const folder = await app.evaluate(({ app: electronApp }) => electronApp.getPath("downloads"));
    const before = new Set(existsSync(folder) ? readdirSync(folder) : []);
    const added = () => readdirSync(folder).filter((n) => !before.has(n));
    const download = async () => {
      await inTestPage("location.href = '/tool.exe'; true");
      await waitFor(() => dialog.isVisible(), "the download warning");
      await waitFor(() => added().length > 0, "the download to arrive");
      await new Promise((r) => setTimeout(r, 500));
      if (!added().every((n) => /^Unconfirmed \d+\.crdownload/.test(n)))
        throw new Error(`on disk before "Keep": ${added().join()}`);
    };
    try {
      await download();
      const warning = await dialog.textContent();
      if (!warning.includes("“tool.exe” can run code on your computer"))
        throw new Error(`warning: ${warning}`);
      await shot("09c-dialog-download");
      await dialog.getByRole("button", { name: "Discard" }).click();
      await waitFor(async () => !(await dialog.isVisible()), "the warning to close");
      await waitFor(() => added().length === 0, "the discarded download to go");
      await download();
      await dialog.getByRole("button", { name: "Keep anyway" }).click();
      // Named as it was meant to be (next to any earlier "tool.exe").
      await waitFor(
        () => added().length === 1 && /^tool( \(\d+\))?\.exe$/.test(added()[0]),
        "the kept program",
      );
    } finally {
      for (const name of added()) await rm(join(folder, name), { force: true });
    }
  });

  await check(
    "a pay button in a provider's frame opens its payment window, which reports back",
    async () => {
      await goTo(`${base}/shop`);
      await waitFor(async () => (await tabs()).some((t) => t.title === "Shop"), "the shop");
      const shop = await waitFor(
        () => app.windows().find((p) => p.url() === `${base}/shop`),
        "the shop's page",
      );
      const frame = await waitFor(
        () => shop.frames().find((f) => f.url().endsWith("/pay-button")),
        "the provider's frame",
      );
      await frame.waitForSelector("#pay");
      const box = await shop.locator("#provider").boundingBox();
      // A real click, in the provider's frame: not a pop-up to block.
      await shop.mouse.click(box.x + 200, box.y + 60);
      await waitFor(
        async () => (await tabs()).some((t) => t.title === "Paid"),
        "the payment window's word to the shop",
      );
      const blocked = await ui
        .getByRole("alert")
        .filter({ hasText: "tried to open a pop-up" })
        .isVisible();
      if (blocked) throw new Error("the payment window was blocked as a pop-up");
      for (const t of await tabs())
        if (t.title === "Payment window")
          await app.evaluate(
            ({ webContents }, url) =>
              webContents
                .getAllWebContents()
                .find((w) => w.getURL() === url)
                ?.close(),
            t.url,
          );
    },
  );

  await check("Luma Shield stops an embedded player's ad pop-up, not its own link", async () => {
    await goTo(`${base}/watch`);
    const page = await waitFor(
      () => app.windows().find((p) => p.url() === `${base}/watch`),
      "the watch page",
    );
    const frame = await waitFor(
      () => page.frames().find((f) => f.url().endsWith("/player")),
      "the player's frame",
    );
    await frame.waitForSelector("#own");
    const box = await page.locator("#player").boundingBox();
    // Real clicks in the player: "Play" opens the ad, "Own" its own page.
    await page.mouse.click(box.x + 300, box.y + 75);
    await new Promise((r) => setTimeout(r, 800));
    await page.mouse.click(box.x + 300, box.y + 225);
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Second page"),
      "the player's own pop-up",
    );
    await new Promise((r) => setTimeout(r, 1000));
    const open = await tabs();
    if (open.some((t) => t.url.includes("win-big.example")))
      throw new Error(`the ad pop-up opened: ${JSON.stringify(open.map((t) => t.url))}`);
    for (const t of open)
      if (t.title === "Second page")
        await app.evaluate(
          ({ webContents }, url) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL() === url)
              ?.close(),
          t.url,
        );
  });

  await check("a sign-in's password is offered for saving, then filled in", async () => {
    const inLogin = (code) =>
      app.evaluate(({ webContents }, js) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith("/login"));
        return wc.executeJavaScript(js, true);
      }, code);
    const openLogin = async () => {
      await goTo(`${base}/login`);
      await waitFor(
        async () => (await tabs()).some((t) => t.title === "Login page"),
        "the login page",
      );
    };
    await openLogin();
    await inLogin(`user.value = "luna"; pw.value = "moonlight-42"; form.requestSubmit(); 0`);
    const bar = ui.getByRole("alert").filter({ hasText: "Save the password" });
    await waitFor(() => bar.isVisible(), "the offer to save the password");
    const text = await bar.textContent();
    if (!text.includes("luna") || text.includes("moonlight")) throw new Error(`save bar: ${text}`);
    await shot("09c-save-password");
    await bar.getByRole("button", { name: "Save", exact: true }).click();
    await waitFor(async () => !(await bar.isVisible()), "the save bar to go");
    // Next time, the form is filled in.
    await openLogin();
    await waitFor(
      async () =>
        (await inLogin("user.value + ' ' + pw.value").catch(() => "")) === "luna moonlight-42",
      "the saved login filled in",
    );
    // Sent again unchanged: nothing to ask.
    await inLogin(`form.requestSubmit(); 0`);
    await waitFor(
      async () => (await tabs()).some((t) => t.title === "Second page"),
      "the page after signing in",
    );
    await new Promise((r) => setTimeout(r, 500));
    if (await ui.getByRole("alert").filter({ hasText: "password" }).isVisible())
      throw new Error("asked again for a saved password");
  });

  await check("your own DNS server, named in Settings, finds the pages", async () => {
    // A plain DNS server on 127.0.0.1, not on port 53 — like a Pi-hole in
    // Netbird. It knows one name.
    const dns = createSocket("udp4");
    dns.on("message", (msg, from) => dns.send(dnsAnswer(msg), from.port, from.address));
    await new Promise((r) => dns.bind(0, "127.0.0.1", r));
    const dnsPort = dns.address().port;
    const webPort = new URL(base).port;
    const inSettings = (code) =>
      app.evaluate(
        ({ webContents }, js) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith("moon://settings"))
            .executeJavaScript(js),
        code,
      );
    try {
      await press(",", [MOD]);
      await waitFor(
        async () => (await tabs()).some((t) => t.url.startsWith("moon://settings")),
        "moon://settings",
      );
      await new Promise((r) => setTimeout(r, 500));
      // Added and named as a user does it: a wrong address first, then the right one.
      const form = await inSettings(`(async () => {
        const wait = () => new Promise((r) => setTimeout(r, 250));
        const button = (text) =>
          [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
        document.querySelector('select[aria-label="DNS"]').scrollIntoView({ block: "start" });
        button("Add DNS server").click();
        await wait();
        const form = document.querySelector('form[aria-label="New DNS server"]');
        const type = (label, value) => {
          const input = form.querySelector('input[aria-label="' + label + '"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        };
        type("Name", "E2E DNS (Netbird)");
        type("Address", "pihole.home:${dnsPort}");
        await wait();
        button("Save").click();
        await wait();
        const problem = form.querySelector('[role="alert"]')?.textContent ?? "";
        type("Address", "127.0.0.1:${dnsPort}");
        await wait();
        button("Save").click();
        await wait();
        return { problem, select: document.querySelector('select[aria-label="DNS"]').selectedOptions[0]?.textContent };
      })()`);
      if (!form.problem.includes("IP address")) throw new Error(`form: ${JSON.stringify(form)}`);
      // A server just added is the one in use.
      if (form.select !== "E2E DNS (Netbird)") throw new Error(`chosen: ${form.select}`);
      const saved = await inSettings("window.moon.invoke('settings.get')");
      const settings = saved.settings ?? saved;
      const server = settings.customDns[0];
      if (
        server?.name !== "E2E DNS (Netbird)" ||
        server.address !== `127.0.0.1:${dnsPort}` ||
        settings.secureDns !== `custom:${server.id}`
      )
        throw new Error(JSON.stringify(settings.customDns));
      await new Promise((r) => setTimeout(r, 400));
      await shot("10-own-dns-server");

      // A name only this DNS server knows opens.
      await press("T", [MOD]);
      await goTo(`http://moon-dns.test:${webPort}/`);
      await waitFor(
        async () =>
          (await tabs()).some(
            (t) => t.url.startsWith("http://moon-dns.test") && t.title === "Moon test page",
          ),
        "the page found through the own DNS server",
      );

      // The server stops answering (Netbird off): the error page says so.
      dns.close();
      await goTo(`http://gone.moon-dns.test:${webPort}/`);
      const hint = ui.getByText("Your DNS server doesn't answer");
      let seen = "";
      try {
        await waitFor(
          async () => {
            if (await hint.isVisible()) return true;
            seen = JSON.stringify({
              tabs: (await tabs()).filter((t) => !t.url.startsWith("moon:")).map((t) => t.url),
              page: await ui.locator("h1").allTextContents(),
            });
            // The first lookup may fail before the bridge has given up on the server.
            const again = ui.getByRole("button", { name: "Try again" });
            if (await again.isVisible()) await again.click();
            return false;
          },
          "the error page naming the DNS server",
          45_000,
        );
      } catch (err) {
        throw new Error(`${err.message}; saw ${seen}`);
      }
      const text = await ui.getByText(/didn't answer, so the address/).textContent();
      if (!text.includes("“E2E DNS (Netbird)”")) throw new Error(`error page: ${text}`);
      await shot("10a-dns-server-gone");
    } finally {
      try {
        dns.close();
      } catch {
        // already closed
      }
      await inSettings(
        "window.moon.invoke('settings.set', { customDns: [], secureDns: 'automatic' })",
      );
    }
  });

  // ---- Luma AI ----

  /** Evaluates `code` in the page whose address starts with `prefix` (a tab or the side panel). */
  const inPage = (prefix, code) =>
    app.evaluate(
      ({ webContents }, [start, js]) =>
        webContents
          .getAllWebContents()
          .find((w) => !w.isDestroyed() && w.getURL().startsWith(start))
          ?.executeJavaScript(js),
      [prefix, code],
    );
  const settingsPage = async () => {
    await ui.evaluate(() => window.moonUI.command({ type: "aiManage" }));
    await waitFor(() => inPage("moon://settings", "!!window.moon"), "the settings page");
  };

  await check("Luma AI shows your own assistant in the side panel", async () => {
    await settingsPage();
    await waitFor(
      () => inPage("moon://settings", "location.hash === '#ai' && !!document.getElementById('ai')"),
      "Settings → Luma AI",
    );
    const saved = await inPage(
      "moon://settings",
      `window.moon.invoke('settings.set', {
        aiAssistants: [
          { id: 'own-test', name: 'Test assistant', url: '${base}/assistant' },
          { id: 'own-bad', name: 'Not an assistant', url: 'javascript:alert(1)' },
        ],
        aiAssistant: 'own-test',
      }).then((s) => [s.aiAssistant, s.aiAssistants.map((a) => a.id).join()])`,
    );
    if (saved.join("|") !== "own-test|own-test") throw new Error(`settings kept ${saved}`);

    // A page to talk about, in a tab of its own.
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "foreground" }),
      `${base}/lantern`,
    );
    await waitFor(async () => (await tabs()).some((t) => t.title === "Moon lantern"), "the page");

    await ui.getByRole("button", { name: "Luma AI", exact: true }).click();
    await waitFor(
      () => inPage(`${base}/assistant`, "document.readyState === 'complete'"),
      "the assistant's page",
    );
    const head = ui.getByRole("button", { name: /Test assistant: choose another assistant/ });
    await waitFor(() => head.isVisible(), "the panel's title bar");
    // It is the side panel's page, not a tab.
    if ((await stripOrder()).includes("Test assistant"))
      throw new Error("the assistant opened as a tab");
    if (
      (await ui
        .getByRole("button", { name: "Luma AI", exact: true })
        .getAttribute("aria-pressed")) !== "true"
    )
      throw new Error("the toolbar button doesn't show the panel as open");
    await new Promise((r) => setTimeout(r, 700));
    await shot("09a-ai-web-assistant");
  });

  await check("the page is put into the assistant's message box, and not sent", async () => {
    const box = () => inPage(`${base}/assistant`, "document.getElementById('composer').value");
    await ui.getByRole("button", { name: "Send this page to the assistant" }).click();
    await waitFor(
      async () => (await box())?.includes(`URL: ${base}/lantern`),
      "the page's address",
    );
    const first = await box();
    if (first !== `Page: Moon lantern\nURL: ${base}/lantern\n\n`)
      throw new Error(`the message box holds ${JSON.stringify(first)}`);

    // With a selection, by the keyboard shortcut: the selected text comes along.
    await inPage(`${base}/assistant`, "document.getElementById('composer').value = ''");
    await inPage(
      `${base}/lantern`,
      "getSelection().selectAllChildren(document.getElementById('story'))",
    );
    await press("M", [MOD, "shift"]);
    await waitFor(async () => (await box())?.includes("Selected text:"), "the selected text");
    const second = await box();
    if (!second.includes("A paper lantern waits by the window for the moon to rise."))
      throw new Error(`the message box holds ${JSON.stringify(second)}`);
    if (second.includes("hunter2")) throw new Error("the password field's value was sent along");
    await new Promise((r) => setTimeout(r, 400));
    await shot("09b-ai-send-page");

    // Nothing was sent: the form's submit handler would have changed the title.
    const title = await inPage(`${base}/assistant`, "document.title");
    if (title !== "Test assistant") throw new Error(`the form was sent (title: ${title})`);
  });

  await check("an assistant's sign-in window and links open as tabs; the panel stays", async () => {
    /** A real click (the kind a pop-up needs) on an element of the assistant's page. */
    const clickInPanel = (selector) =>
      app.evaluate(
        async ({ webContents }, [url, sel]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url);
          const { x, y } = await wc.executeJavaScript(
            `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`,
          );
          for (const type of ["mouseDown", "mouseUp"])
            wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
        },
        [`${base}/assistant`, selector],
      );
    const count = (await stripIds()).length;
    // "Continue with …": the window it opens is a tab that can talk to the panel.
    await clickInPanel("#signin");
    await waitFor(
      () => inPage(`${base}/assistant`, "document.body.dataset.signedIn === 'yes'"),
      "the sign-in window to report back to the assistant",
    );
    await waitFor(
      async () => (await stripIds()).length === count,
      "the sign-in tab to close itself",
    );
    // A link to a source opens as a tab; the assistant stays in the panel.
    await clickInPanel("#source");
    await waitFor(async () => (await stripIds()).length === count + 1, "the link's tab");
    if (!(await tabs()).some((t) => t.url === `${base}/assistant`))
      throw new Error("the panel left the assistant");
    // A window without a click is refused.
    await new Promise((r) => setTimeout(r, 5200));
    await inPage(
      `${base}/assistant`,
      "window.open('/second', 'unasked', 'width=300,height=300'); 0",
    );
    await new Promise((r) => setTimeout(r, 700));
    if ((await stripIds()).length !== count + 1) throw new Error("an unasked pop-up opened");
    // Going elsewhere (a sign-in on another origin) stays in the panel; Luma's own pages are out of reach.
    const elsewhere = `${base.replace("127.0.0.1", "localhost")}/assistant`;
    await inPage(`${base}/assistant`, "location.href = 'moon://settings/'; 0");
    await new Promise((r) => setTimeout(r, 500));
    await inPage(`${base}/assistant`, `location.href = ${JSON.stringify(elsewhere)}; 0`);
    await waitFor(
      () => inPage(elsewhere, "document.readyState === 'complete'"),
      "the other origin",
    );
    if ((await stripIds()).length !== count + 1) throw new Error("the redirect opened a tab");
    await inPage(elsewhere, `location.href = ${JSON.stringify(`${base}/assistant`)}; 0`);
    await waitFor(() => inPage(`${base}/assistant`, "document.readyState === 'complete'"), "back");
    // Back on the page the assistant talks about.
    const lantern = await ui
      .locator('[role="tab"][title="Moon lantern"]')
      .getAttribute("data-tab-id");
    await ui.evaluate(
      (id) => window.moonUI.command({ type: "activate", tabId: id }),
      Number(lantern),
    );
  });

  await check("the switcher lists the assistants, and the panel closes again", async () => {
    await ui.getByRole("button", { name: /Test assistant: choose another assistant/ }).click();
    const menu = ui.getByRole("menu", { name: "Assistants" });
    await waitFor(() => menu.isVisible(), "the list of assistants");
    const names = await menu.getByRole("menuitemradio").locator("span.truncate").allTextContents();
    const want = "Claude|ChatGPT|Gemini|Perplexity|Le Chat|Claude (API key)|Test assistant";
    if (names.join("|") !== want) throw new Error(`the list has ${names.join("|")}`);
    if (
      (await menu
        .getByRole("menuitemradio", { checked: true })
        .locator("span.truncate")
        .textContent()) !== "Test assistant"
    )
      throw new Error("the open assistant isn't the checked one");
    await new Promise((r) => setTimeout(r, 400));
    await shot("09c-ai-switcher");
    await ui.keyboard.press("Escape");
    await ui.getByRole("button", { name: "Close side panel" }).click();
    await waitFor(
      () =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents.getAllWebContents().every((w) => w.getURL() !== url),
          `${base}/assistant`,
        ),
      "the panel to close",
    );
    // The shortcut opens it again, and closes it.
    await press("A", [MOD, "shift"]);
    await waitFor(() => inPage(`${base}/assistant`, "true"), "the panel by Ctrl+Shift+A");
    await press("A", [MOD, "shift"]);
    await waitFor(async () => !(await inPage(`${base}/assistant`, "true")), "it to close again");
  });

  await check("Claude with an API key reads the page and clicks, once allowed", async () => {
    await ui.evaluate(() => window.moonUI.command({ type: "aiOpen", assistantId: "claude-api" }));
    const chat = await waitFor(
      () => app.windows().find((p) => p.url().startsWith("moon://ai")),
      "the chat page",
    );
    // First run: no key yet. A wrong one is told apart from a right one by Anthropic.
    const keyBox = chat.getByPlaceholder("sk-ant-…");
    await waitFor(() => keyBox.isVisible(), "the place to paste the key");
    if (!(await chat.getByText(/only possible on claude\.ai/).isVisible()))
      throw new Error("the first run doesn't say where a subscription works");
    await new Promise((r) => setTimeout(r, 500));
    await shot("09d-ai-first-run");
    await keyBox.fill("sk-ant-api03-e2e-wrong-key-0123456789abcdef");
    await chat.getByRole("button", { name: "Save key" }).click();
    const message = chat.getByRole("textbox", { name: "Message" });
    await waitFor(() => message.isVisible(), "the message box");
    await message.fill("Hello?");
    await message.press("Enter");
    await waitFor(
      () => chat.getByText(/Anthropic did not accept this API key/).isVisible(),
      "the wrong key to be reported",
    );
    await chat.getByRole("button", { name: "Set API key" }).click();
    await keyBox.fill(AI_KEY);
    await chat.getByRole("button", { name: "Save key" }).click();
    await waitFor(() => message.isVisible(), "the message box again");
    await chat.getByRole("button", { name: "New chat" }).click();

    const before = aiRequests.length;
    await message.fill("Please light the lantern on this page.");
    await message.press("Enter");
    // Reading needs no permission; the click is asked about first.
    const card = chat.getByRole("region", { name: "Claude asks to act" });
    await waitFor(() => card.isVisible(), "the question before the click");
    const question = await card.textContent();
    if (!question.includes("Click “Light the lantern”") || !question.includes("127.0.0.1"))
      throw new Error(`the card asks: ${question}`);
    await waitFor(
      () => chat.getByText("Read the page", { exact: true }).isVisible(),
      "the row for reading",
    );
    if ((await inPage(`${base}/lantern`, "document.body.dataset.lantern")) === "lit")
      throw new Error("the click happened before it was allowed");
    await new Promise((r) => setTimeout(r, 500));
    await shot("09e-ai-approval");
    await card.getByRole("button", { name: "Allow once" }).click();
    await waitFor(
      () => inPage(`${base}/lantern`, "document.body.dataset.lantern === 'lit'"),
      "the lantern to be lit",
    );
    await waitFor(() => chat.getByText("the lantern is lit").isVisible(), "Claude's report");
    await waitFor(
      () => chat.getByText("Clicked “Light the lantern”").isVisible(),
      "the click's row",
    );
    // Markdown became elements, and the Stop button gave way to Send again.
    if ((await chat.locator(".mb-ai-text strong").textContent()) !== "the lantern is lit")
      throw new Error("the answer's Markdown isn't rendered");
    await waitFor(() => chat.getByRole("button", { name: "Send" }).isVisible(), "the turn to end");
    await new Promise((r) => setTimeout(r, 400));
    await shot("09f-ai-done");

    // What went to the API: the SDK's request, as the chat was meant to make it.
    const sent = aiRequests.slice(before);
    if (sent.length !== 3) throw new Error(`${sent.length} requests instead of 3`);
    const { headers, body } = sent[0];
    const problems = [];
    if (!String(headers["anthropic-beta"]).includes("server-side-fallback-2026-07-01"))
      problems.push(`anthropic-beta: ${headers["anthropic-beta"]}`);
    if (body.model !== "claude-opus-5-5") problems.push(`model ${body.model}`);
    if (body.fallbacks !== "default") problems.push("no refusal fallback");
    if (body.thinking?.type !== "adaptive") problems.push("thinking");
    if (body.stream !== true) problems.push("not streaming");
    if (body.tool_choice && body.tool_choice.type !== "auto") problems.push("forced tool_choice");
    if (body.system?.at(-1)?.cache_control?.type !== "ephemeral")
      problems.push("system not cached");
    if (!/untrusted/i.test(body.system?.[0]?.text ?? ""))
      problems.push("pages not called untrusted");
    if (body.tools?.length !== 14 || !body.tools.every((t) => t.eager_input_streaming === true))
      problems.push("tools");
    if (problems.length) throw new Error(`the request is off: ${problems.join(", ")}`);
    const read = sent[1].body.messages.at(-1).content[0];
    if (read.type !== "tool_result" || !read.content.includes("A paper lantern waits"))
      throw new Error(`read_page answered ${JSON.stringify(read).slice(0, 300)}`);
    if (!read.content.includes("value hidden") || read.content.includes("hunter2"))
      throw new Error("the password field's value went to the model");
    const clicked = sent[2].body.messages.at(-1).content[0];
    if (clicked.is_error || !clicked.content.includes('Clicked the button "Light the lantern"'))
      throw new Error(`click answered ${JSON.stringify(clicked)}`);
  });

  await check("a declined action doesn't happen, and Stop ends the turn", async () => {
    const chat = app.windows().find((p) => p.url().startsWith("moon://ai"));
    // The lantern goes out again, for another try.
    await inPage(
      `${base}/lantern`,
      "delete document.body.dataset.lantern; document.getElementById('light').textContent = 'Light the lantern'",
    );
    await chat.getByRole("button", { name: "New chat" }).click();
    const message = chat.getByRole("textbox", { name: "Message" });
    await message.fill("Light it again.");
    await message.press("Enter");
    const card = chat.getByRole("region", { name: "Claude asks to act" });
    await waitFor(() => card.isVisible(), "the question");
    const before = aiRequests.length;
    await card.getByRole("button", { name: "Don't allow" }).click();
    await waitFor(() => chat.getByText(/Not allowed: Click/).isVisible(), "the declined row");
    await waitFor(() => aiRequests.length > before, "the answer to go back to the model");
    const result = aiRequests.at(-1).body.messages.at(-1).content[0];
    if (!result.is_error || !/did not allow/.test(result.content))
      throw new Error(`the model was told ${JSON.stringify(result)}`);
    if ((await inPage(`${base}/lantern`, "document.body.dataset.lantern")) === "lit")
      throw new Error("the declined click happened");

    // Stop while a question is open: the turn ends and nothing is clicked.
    await waitFor(() => chat.getByRole("button", { name: "Send" }).isVisible(), "the turn to end");
    await chat.getByRole("button", { name: "New chat" }).click();
    await message.fill("And once more.");
    await message.press("Enter");
    await waitFor(() => card.isVisible(), "the question again");
    await chat.getByRole("button", { name: "Stop" }).click();
    await waitFor(async () => !(await card.isVisible()), "the question to go away");
    await waitFor(() => chat.getByRole("button", { name: "Send" }).isVisible(), "the turn to end");
    await waitFor(() => chat.getByText("Stopped.", { exact: true }).isVisible(), "“Stopped.”");
    if (await chat.getByText(/Click “Light the lantern”/).count())
      throw new Error("a row tells of a click that was neither made nor refused");
    if ((await inPage(`${base}/lantern`, "document.body.dataset.lantern")) === "lit")
      throw new Error("a click happened after Stop");
  });

  await check("Claude groups tabs under a name, once allowed", async () => {
    const chat = app.windows().find((p) => p.url().startsWith("moon://ai"));
    // A second page to sort, next to the lantern's.
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "foreground" }),
      `${base}/second`,
    );
    await waitFor(async () => (await tabs()).some((t) => t.title === "Second page"), "the page");
    const tabId = (title) =>
      ui.locator(`[role="tab"][title="${title}"]`).first().getAttribute("data-tab-id");
    const lantern = await tabId("Moon lantern");
    const second = await tabId("Second page");
    const chip = ui.locator("[data-group-chip]").filter({ hasText: "Reading" });

    await chat.getByRole("button", { name: "New chat" }).click();
    const message = chat.getByRole("textbox", { name: "Message" });
    const before = aiRequests.length;
    await message.fill("Please sort my tabs into groups.");
    await message.press("Enter");
    // Looking at the tabs needs no permission; grouping them is asked about first.
    const card = chat.getByRole("region", { name: "Claude asks to act" });
    await waitFor(() => card.isVisible(), "the question before grouping");
    const question = await card.textContent();
    if (!/Group 2 tabs as “Reading”: “(Moon lantern|Second page)” and “/.test(question))
      throw new Error(`the card asks: ${question}`);
    await waitFor(
      () => chat.getByText("Looked at the open tabs", { exact: true }).isVisible(),
      "the row for listing the tabs",
    );
    if (await chip.count()) throw new Error("the tabs were grouped before it was allowed");
    await new Promise((r) => setTimeout(r, 500));
    await shot("09h-ai-group-tabs");
    await card.getByRole("button", { name: "Allow once" }).click();

    // The window really has the group: its label, and both tabs under it, side by side.
    await waitFor(() => chip.count().then((n) => n === 1), "the group's label");
    const groupId = await chip.getAttribute("data-group-chip");
    const members = await ui
      .locator(`[role="tab"][data-group-id="${groupId}"]`)
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-tab-id")));
    if (members.length !== 2 || !members.includes(lantern) || !members.includes(second))
      throw new Error(`the group holds the tabs ${members} instead of ${lantern} and ${second}`);
    const order = await stripIds();
    if (Math.abs(order.indexOf(lantern) - order.indexOf(second)) !== 1)
      throw new Error(`the group's tabs aren't side by side: ${order}`);
    await waitFor(
      () => chat.getByText("Grouped 2 tabs as “Reading”").isVisible(),
      "the row for grouping",
    );
    await waitFor(() => chat.getByText("both are in").isVisible(), "Claude's report");
    await waitFor(() => chat.getByRole("button", { name: "Send" }).isVisible(), "the turn to end");

    const sent = aiRequests.slice(before);
    if (sent.length !== 3) throw new Error(`${sent.length} requests instead of 3`);
    const listed = sent[1].body.messages.at(-1).content[0];
    if (listed.is_error || !listed.content.includes("There are no tab groups."))
      throw new Error(`list_tabs answered ${JSON.stringify(listed).slice(0, 400)}`);
    // Luma's own pages are in the list as tabs, without what they show.
    if (listed.content.includes("moon://"))
      throw new Error(`list_tabs gave away an internal page: ${listed.content}`);
    const grouped = sent[2].body.messages.at(-1).content[0];
    if (grouped.is_error || !grouped.content.includes(`group ${groupId} “Reading” (cyan)`))
      throw new Error(`group_tabs answered ${JSON.stringify(grouped)}`);

    // The group goes again: the checks further down start without one.
    for (const id of members)
      await ui.evaluate(
        (tab) => window.moonUI.command({ type: "ungroupTab", tabId: tab }),
        Number(id),
      );
    await waitFor(() => chip.count().then((n) => n === 0), "the group to go");
  });

  await check("a declined close_tabs closes nothing", async () => {
    const chat = app.windows().find((p) => p.url().startsWith("moon://ai"));
    const open = await stripIds();
    await chat.getByRole("button", { name: "New chat" }).click();
    const message = chat.getByRole("textbox", { name: "Message" });
    await message.fill("Close the tabs I am done with.");
    await message.press("Enter");
    const card = chat.getByRole("region", { name: "Claude asks to act" });
    await waitFor(() => card.isVisible(), "the question before closing");
    const question = await card.textContent();
    if (!/Close 2 tabs: “(Moon lantern|Second page)” and “/.test(question))
      throw new Error(`the card asks: ${question}`);
    const before = aiRequests.length;
    await card.getByRole("button", { name: "Don't allow" }).click();
    await waitFor(
      () => chat.getByText(/Not allowed: Close 2 tabs/).isVisible(),
      "the declined row",
    );
    await waitFor(() => aiRequests.length > before, "the answer to go back to the model");
    const result = aiRequests.at(-1).body.messages.at(-1).content[0];
    if (!result.is_error || !/did not allow/.test(result.content))
      throw new Error(`the model was told ${JSON.stringify(result)}`);
    await waitFor(() => chat.getByText("I left the tabs open.").isVisible(), "Claude's answer");
    await waitFor(() => chat.getByRole("button", { name: "Send" }).isVisible(), "the turn to end");
    // A tab on its way out would be gone by now.
    await new Promise((r) => setTimeout(r, 500));
    const after = await stripIds();
    if (after.join() !== open.join())
      throw new Error(`the tabs were ${open} and are ${after} after the declined close`);
    if (!(await tabs()).some((t) => t.title === "Moon lantern"))
      throw new Error("the lantern's page is gone");
  });

  await check(
    "the API key stays in the main process, and only the chat page may chat",
    async () => {
      const state = await inPage(
        "moon://ai",
        "window.moon.invoke('ai.state').then(JSON.stringify)",
      );
      if (!state.includes('"hasKey":true')) throw new Error(`state: ${state.slice(0, 200)}`);
      if (state.includes("sk-ant-")) throw new Error("the chat's state holds the API key");
      const settings = await readFile(join(profile, "settings.json"), "utf8").catch(() => "");
      if (settings.includes("sk-ant-")) throw new Error("settings.json holds the API key");
      // Encrypted where the system has a keyring; otherwise not on disk at all.
      const { persistent } = JSON.parse(state);
      const stored = await readFile(join(profile, "ai-key.bin")).catch(() => null);
      if (persistent !== (stored !== null))
        throw new Error(`persistent ${persistent}, file ${!!stored}`);
      if (stored?.includes(AI_KEY)) throw new Error("the key is on disk unencrypted");

      const refused = (prefix, call) =>
        inPage(prefix, `window.moon.invoke(${call}).then(() => 'allowed', () => 'refused')`);
      await settingsPage();
      for (const call of ["'ai.state'", "'ai.send', 'hi'", "'ai.approve', 1, 'once'", "'ai.reset'"])
        if ((await refused("moon://settings", call)) !== "refused")
          throw new Error(`the settings page could call ${call}`);
      if ((await refused("moon://ai", "'settings.set', { adblock: false }")) !== "refused")
        throw new Error("the chat page could change settings");
      if ((await refused("moon://ai", "'history.query', {}")) !== "refused")
        throw new Error("the chat page could read the history");
      // A web page has no such API at all.
      if ((await inPage(`${base}/lantern`, "typeof window.moon")) !== "undefined")
        throw new Error("a web page got the internal API");

      await waitFor(
        () => inPage("moon://settings", "document.body.innerText.includes('A key is set.')"),
        "Settings to say a key is set",
      );
      await inPage("moon://settings", "document.getElementById('ai').scrollIntoView()");
      await new Promise((r) => setTimeout(r, 600));
      await shot("09g-ai-settings");

      // Removing the key in Settings takes it away for the chat too.
      await inPage("moon://settings", "window.moon.invoke('ai.removeKey')");
      await waitFor(
        () => inPage("moon://ai", "window.moon.invoke('ai.state').then((s) => !s.hasKey)"),
        "the key to be gone",
      );
      if (existsSync(join(profile, "ai-key.bin"))) throw new Error("the key's file is still there");
      await ui.getByRole("button", { name: "Close side panel" }).click();
      await inPage(
        "moon://settings",
        "window.moon.invoke('settings.set', { aiAssistants: [], aiAssistant: 'claude' })",
      );
    },
  );

  await check("Claude Code can use Luma through its MCP server, with the key only", async () => {
    await settingsPage();
    await inPage(
      "moon://settings",
      "window.moon.invoke('settings.set', { aiMcpServer: true, aiAskBeforeActing: false })",
    );
    const status = await waitFor(
      () =>
        inPage("moon://settings", "window.moon.invoke('ai.mcpStatus')").then((s) =>
          s?.running ? s : null,
        ),
      "the MCP server to start",
    );
    const token = /Bearer ([\w-]+)/.exec(status.claudeCode)?.[1];
    if (!token || !status.url.startsWith("http://127.0.0.1:"))
      throw new Error(`status: ${JSON.stringify(status)}`);
    let id = 0;
    const post = (method, params, headers = {}) =>
      fetch(status.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
    const call = async (name, args = {}) => {
      const res = await post("tools/call", { name, arguments: args });
      if (res.status !== 200) throw new Error(`${name}: HTTP ${res.status}`);
      return (await res.json()).result;
    };

    const init = await (
      await post("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "claude-code", version: "1" },
      })
    ).json();
    if (init.result?.serverInfo?.name !== "luma") throw new Error(JSON.stringify(init));
    const listed = await (await post("tools/list", {})).json();
    const names = listed.result.tools.map((t) => t.name);
    for (const n of ["read_page", "click", "open_tab", "screenshot"])
      if (!names.includes(n)) throw new Error(`tools/list lacks ${n}: ${names}`);

    const opened = await call("open_tab", { url: `${base}/lantern` });
    if (opened.isError) throw new Error(`open_tab: ${JSON.stringify(opened)}`);
    await waitFor(async () => {
      const read = await call("read_page");
      return !read.isError && read.content[0].text.includes("lantern") ? read : null;
    }, "read_page of the opened tab");
    const tabsText = (await call("list_tabs")).content[0].text;
    if (!tabsText.includes("Moon lantern")) throw new Error(`list_tabs: ${tabsText}`);
    const shot = await call("screenshot");
    if (shot.isError || shot.content[0].type !== "image" || shot.content[0].data.length < 1000)
      throw new Error(`screenshot: ${JSON.stringify(shot).slice(0, 200)}`);

    // Without the key, or from a web page, nothing gets in.
    if ((await post("tools/list", {}, { Authorization: "Bearer wrong" })).status !== 401)
      throw new Error("a wrong key got in");
    if ((await post("tools/list", {}, { Origin: "https://evil.example" })).status !== 401)
      throw new Error("a web page's request got in");

    await inPage(
      "moon://settings",
      "window.moon.invoke('settings.set', { aiMcpServer: false, aiAskBeforeActing: true })",
    );
    await waitFor(
      () =>
        post("ping", {}).then(
          () => false,
          () => true,
        ),
      "the MCP server to stop",
    );
  });

  await check("the menu opens above the page", async () => {
    await ui.getByRole("button", { name: "Menu" }).click();
    await waitFor(() => ui.getByRole("menu", { name: "Luma menu" }).isVisible(), "the menu");
    await new Promise((r) => setTimeout(r, 500));
    await shot("10-menu");
    // It never leaves the window, nor its entries the menu; what doesn't fit is scrolled to.
    const fits = (what) =>
      ui.evaluate((name) => {
        const menu = document.querySelector(".mb-menu");
        const box = menu.getBoundingClientRect();
        if (box.bottom > window.innerHeight || box.top < 0)
          throw new Error(`${name}: out of the window`);
        for (const el of menu.querySelectorAll(".mb-menu-item, .mb-menu-item > *"))
          if (el.getBoundingClientRect().right > box.right)
            throw new Error(`${name}: "${el.textContent}" sticks out`);
      }, what);
    await fits("the menu");
    for (const name of ["View", "More tools"]) {
      await ui.getByRole("menuitem", { name, exact: true }).click();
      await waitFor(() => ui.getByRole("menu", { name }).isVisible(), name);
      await fits(name);
      await shot(`10-menu-${name.toLowerCase().replace(" ", "-")}`);
      await ui.keyboard.press("ArrowLeft");
      await waitFor(
        () => ui.evaluate(() => document.activeElement?.textContent),
        "the way back",
      ).then((at) => {
        if (at !== name) throw new Error(`back from ${name}, "${at}" has the focus`);
      });
    }
    await ui.keyboard.press("Escape");
    // In a low window too.
    const size = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible());
      const before = win.getContentSize();
      win.setContentSize(before[0], 520);
      return before;
    });
    await waitFor(() => ui.evaluate(() => window.innerHeight <= 560), "a low window");
    await new Promise((r) => setTimeout(r, 400));
    await ui.getByRole("button", { name: "Menu" }).click();
    await fits("the menu in a low window");
    const quit = ui.getByRole("menuitem", { name: /^Quit/ });
    await quit.scrollIntoViewIfNeeded();
    if (!(await quit.isVisible())) throw new Error("Quit can't be reached");
    await ui.keyboard.press("Escape");
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      BrowserWindow.getAllWindows()
        .find((x) => x.isVisible())
        .setContentSize(w, h);
    }, size);
    await new Promise((r) => setTimeout(r, 400));
  });

  await check("split view shows two pages side by side", async () => {
    await ui.getByRole("button", { name: "Split view" }).click();
    await waitFor(
      async () => (await ui.getByRole("button", { name: "Close split view" }).count()) > 0,
      "split view",
    );
    await new Promise((r) => setTimeout(r, 800));
    await shot("11-split");
    await ui.getByRole("button", { name: "Close split view" }).first().click();
  });

  await check(
    "a tab dragged onto the page opens beside it, out of the window into its own",
    async () => {
      await ui.evaluate(
        (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "background" }),
        `${base}/second`,
      );
      const tab = ui.getByRole("tab", { name: /Second page/ }).first();
      await waitFor(() => tab.isVisible(), "the tab to drag");
      // Dragged down into the right half of the page: a split view.
      const box = await tab.boundingBox();
      const size = await ui.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      await ui.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await ui.mouse.down();
      await ui.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 4 });
      await ui.mouse.move(size.w * 0.75, size.h * 0.6, { steps: 8 });
      // On the way, the half it would open in lights up.
      const ghosts = () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .filter((w) => !w.isDestroyed() && w.webContents.getURL().startsWith("data:text/html"))
            .map((w) => ({ visible: w.isVisible(), bounds: w.getBounds() })),
        );
      const uiBounds = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith("moon://ui"))
          .getBounds(),
      );
      await waitFor(
        async () =>
          (await ghosts()).some(
            (g) =>
              g.visible &&
              g.bounds.x >= uiBounds.x + uiBounds.width * 0.4 &&
              g.bounds.width < uiBounds.width * 0.6 &&
              g.bounds.height > uiBounds.height * 0.5,
          ),
        "the right half lit up as the place it goes",
      );
      await new Promise((r) => setTimeout(r, 300));
      await shot("11a-drag-split-preview");
      await ui.mouse.up();
      await waitFor(
        async () => (await ui.getByRole("button", { name: "Close split view" }).count()) > 0,
        "the split view",
      );
      await waitFor(async () => (await ghosts()).length === 0, "the preview to go");
      const windowsWith = () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .filter((w) => w.webContents.getURL().startsWith("moon://ui") && !w.isDestroyed())
            .map((w) => ({ id: w.id, title: w.getTitle(), bounds: w.getBounds() })),
        );
      const before = await windowsWith();
      // Let go outside the window: the tab moves into a window of its own,
      // its page still the same one (not loaded again).
      const id = Number(await tab.getAttribute("data-tab-id"));
      const pageId = await app.evaluate(
        ({ webContents }, url) =>
          Math.max(
            ...webContents
              .getAllWebContents()
              .filter((w) => w.getURL() === url)
              .map((w) => w.id),
          ),
        `${base}/second`,
      );
      const b = before[0].bounds;
      // Out of the window, a card with the tab follows the pointer.
      await ui.evaluate(
        ([tabId, x, y]) =>
          window.moonUI.command({ type: "dragTabOut", tabId, screenX: x, screenY: y }),
        [id, b.x + b.width + 400, b.y + 200],
      );
      await waitFor(
        async () =>
          (await ghosts()).some(
            (g) => g.visible && g.bounds.width === 280 && g.bounds.height === 214,
          ),
        "the card that follows the pointer",
      ).catch(async (err) => {
        throw new Error(`${err.message} — previews: ${JSON.stringify(await ghosts())}`);
      });
      await new Promise((r) => setTimeout(r, 300));
      await shot("11b-drag-card");
      await ui.evaluate(
        ([tabId, x, y]) =>
          window.moonUI.command({ type: "dropTab", tabId, screenX: x, screenY: y }),
        [id, b.x + b.width + 400, b.y + 200],
      );
      await waitFor(async () => (await ghosts()).length === 0, "the card to go");
      // A new window, named after the tab once its UI has loaded.
      await waitFor(
        async () =>
          (await windowsWith()).some(
            (w) => !before.some((o) => o.id === w.id) && /Second page/.test(w.title),
          ),
        "a new window with the tab",
      );
      const samePage = await app.evaluate(
        ({ webContents }, url) =>
          Math.max(
            ...webContents
              .getAllWebContents()
              .filter((w) => w.getURL() === url)
              .map((w) => w.id),
          ),
        `${base}/second`,
      );
      if (samePage !== pageId) throw new Error("the page was loaded again");
      if ((await ui.getByRole("button", { name: "Close split view" }).count()) !== 0)
        throw new Error("the split view stayed after its tab left");
      // Back home: dropped onto the first window's tabs, it moves in again and
      // its own window closes.
      const newUi = await waitFor(
        () =>
          app
            .windows()
            .filter((p) => p.url().startsWith("moon://ui"))
            .find((p) => p !== ui),
        "the new window's UI",
      );
      await waitFor(() => newUi.getByRole("tab", { name: /Second page/ }).isVisible(), "its tab");
      // Small screens put the new window over the first one: out of the way
      // of the first window's tabs, where the tab goes back.
      await app.evaluate(
        ({ BrowserWindow }, [ids, x, y]) =>
          BrowserWindow.getAllWindows()
            .find((w) => !ids.includes(w.id) && w.webContents.getURL().startsWith("moon://ui"))
            ?.setBounds({ x, y, width: 500, height: 360 }),
        [before.map((w) => w.id), b.x + 360, b.y + 160],
      );
      // Its window closes as the tab leaves: the call may not get its answer.
      await newUi
        .evaluate(
          ([tabId, x, y]) =>
            window.moonUI.command({ type: "dropTab", tabId, screenX: x, screenY: y }),
          [id, b.x + 120, b.y + 20],
        )
        .catch(() => undefined);
      await waitFor(
        async () => (await windowsWith()).length === before.length,
        "the window to close",
      );
      await waitFor(() => tab.isVisible(), "the tab back in the first window");
      await ui.evaluate((tabId) => window.moonUI.command({ type: "close", tabId }), id);
    },
  );

  await check("protected content (Widevine) plays, as Netflix needs it", async () => {
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "background" }),
      `${base}/drm`,
    );
    const page = await waitFor(
      () => app.windows().find((p) => p.url() === `${base}/drm`),
      "the page for the DRM check",
    );
    // The Widevine module is installed on the first start: give it time.
    let result = "";
    for (let i = 0; i < 24 && !result.startsWith("ok"); i++) {
      if (i) await new Promise((r) => setTimeout(r, 5000));
      result = await page.evaluate(async () => {
        try {
          const access = await navigator.requestMediaKeySystemAccess("com.widevine.alpha", [
            {
              initDataTypes: ["cenc"],
              videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
            },
          ]);
          await access.createMediaKeys();
          return "ok";
        } catch (err) {
          return `${err.name}: ${err.message}`;
        }
      });
    }
    if (result !== "ok") throw new Error(`no Widevine: ${result}`);
  });

  await check("pages get WebGPU where the GPU allows it", async () => {
    const page = await waitFor(
      () => app.windows().find((p) => p.url() === `${base}/drm`),
      "a web page",
    );
    const inPage = await page.evaluate(async () => {
      const out = { gpu: typeof navigator.gpu };
      try {
        const adapter = await navigator.gpu?.requestAdapter();
        out.adapter = adapter ? `${adapter.info.vendor} ${adapter.info.architecture}` : null;
      } catch (err) {
        out.error = String(err);
      }
      return out;
    });
    const engine = await app.evaluate(async ({ app: a }) => {
      const status = a.getGPUFeatureStatus();
      const info = await a.getGPUInfo("basic").catch(() => null);
      return {
        webgpu: status.webgpu,
        webgl: status.webgl,
        devices: info?.gpuDevice?.map((d) => `${d.vendorId}:${d.deviceId} ${d.vendorString ?? ""}`),
      };
    });
    console.log(`      (WebGPU here: ${JSON.stringify({ ...engine, ...inPage })})`);
    if (inPage.gpu !== "object") throw new Error("no navigator.gpu");
    // Where Chromium offers WebGPU (on macOS here), pages get an adapter.
    if (engine.webgpu?.startsWith("enabled") && !inPage.adapter)
      throw new Error("WebGPU is on, but pages get no adapter");
  });

  await check("a page's fullscreen covers the whole screen, as for YouTube", async () => {
    const inDrm = (js) =>
      app.evaluate(
        ({ webContents }, [url, code]) =>
          webContents
            .getAllWebContents()
            .filter((w) => w.getURL() === url)
            .sort((a, b) => b.id - a.id)[0]
            ?.executeJavaScript(code, true),
        [`${base}/drm`, js],
      );
    // The page's tab in front, as when someone watches a video.
    await ui.evaluate(
      (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "foreground" }),
      `${base}/drm`,
    );
    await new Promise((r) => setTimeout(r, 500));
    const windows = process.platform === "win32";
    // On Windows, from a maximized window, as most people use it.
    if (windows) {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith("moon://ui"))
          .maximize(),
      );
      await waitFor(
        () =>
          app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()
              .find((w) => w.webContents.getURL().startsWith("moon://ui"))
              .isMaximized(),
          ),
        "the window to be maximized",
      );
    }
    // Not waiting for the page's promise: it only settles once the window
    // has finished going fullscreen, which macOS on CI may never do.
    await inDrm("document.documentElement.requestFullscreen().catch(() => null), true");
    const state = () =>
      app.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith("moon://ui"),
        );
        const bounds = win.getBounds();
        return {
          fullscreen: win.isFullScreen(),
          maximized: win.isMaximized(),
          bounds,
          display: screen.getDisplayMatching(bounds).bounds,
          hwnd: win.getNativeWindowHandle().toString("hex"),
        };
      });
    const covers = (s) => ["x", "y", "width", "height"].every((k) => s.bounds[k] === s.display[k]);
    // The point is Windows, where the taskbar must step aside; elsewhere
    // (no window manager under Xvfb, a macOS runner without a display
    // session) the result is only reported.
    const went = await waitFor(
      async () => (await state()).fullscreen,
      "the window to go fullscreen",
    )
      .then(() => true)
      .catch(async (err) => {
        if (windows) {
          // What the pages looked like when it didn't happen.
          const pages = await app.evaluate(({ webContents }) =>
            webContents.getAllWebContents().map((w) => `${w.id} ${w.getType()} ${w.getURL()}`),
          );
          const page = await inDrm(
            `Promise.race([document.documentElement.requestFullscreen().then(() => "ok", (e) => String(e)), new Promise((r) => setTimeout(() => r("no answer in 3 s"), 3000))]).then((r) => r + " " + document.visibilityState + " " + document.hasFocus())`,
          ).catch((e) => String(e));
          throw new Error(`${err.message}\n${pages.join("\n")}\nretry: ${page}`);
        }
        return false;
      });
    if (!went) {
      console.log(`      (fullscreen didn't happen here: ${JSON.stringify(await state())})`);
      await inDrm("document.exitFullscreen().catch(() => null), true");
      return;
    }
    // Over the whole display, taskbar included.
    const on = await waitFor(
      async () => {
        const s = await state();
        return covers(s) ? s : null;
      },
      "the window to cover the display",
      5000,
    ).catch(async (err) => {
      if (!windows) return state();
      throw err;
    });
    let shell = {};
    if (windows) {
      // What Windows itself sees: the window's frame, whether it is in
      // front, and whether the shell counts a full-screen app as running
      // (then the taskbar steps aside).
      const koffi = require("koffi");
      const user32 = koffi.load("user32.dll");
      const shell32 = koffi.load("shell32.dll");
      const getStyle = user32.func(
        "intptr_t __stdcall GetWindowLongPtrW(intptr_t hWnd, int nIndex)",
      );
      const foreground = user32.func("intptr_t __stdcall GetForegroundWindow()");
      const notification = shell32.func(
        "long __stdcall SHQueryUserNotificationState(_Out_ int *pquns)",
      );
      const hwnd = BigInt(`0x${Buffer.from(on.hwnd, "hex").reverse().toString("hex")}`);
      const out = [0];
      notification(out);
      const style = BigInt(getStyle(hwnd, -16));
      shell = {
        caption: (style & 0xc00000n) === 0xc00000n,
        maximizedStyle: (style & 0x1000000n) !== 0n,
        inFront: BigInt(foreground()) === hwnd,
        notificationState: out[0],
      };
      // Not maximized underneath: Windows and tools that manage windows
      // (custom taskbars) move maximized windows into the work area.
      if (shell.maximizedStyle)
        throw new Error(`fullscreen window still maximized underneath: ${JSON.stringify(shell)}`);
      // A bar that claims the top of the screen as Windows' taskbar does
      // (an app bar) changes the work area. Windows then moves maximized
      // windows into the new work area: a fullscreen window must stay over
      // the whole display.
      const RECT = koffi.struct("RECT", {
        left: "long",
        top: "long",
        right: "long",
        bottom: "long",
      });
      const workArea = user32.func(
        "bool __stdcall SystemParametersInfoW(uint uiAction, uint uiParam, _Inout_ RECT *pvParam, uint fWinIni)",
      );
      const area = { left: 0, top: 0, right: 0, bottom: 0 };
      workArea(0x30, 0, area, 0); // SPI_GETWORKAREA
      try {
        workArea(0x2f, 0, { ...area, top: area.top + 48 }, 0x2); // SPI_SETWORKAREA, SPIF_SENDCHANGE
        await new Promise((r) => setTimeout(r, 1500));
        const after = await state();
        shell.afterWorkAreaChange = after.bounds;
        if (!covers(after))
          throw new Error(
            `a work area change moved the fullscreen window to ${JSON.stringify(after.bounds)} (${JSON.stringify(shell)})`,
          );
      } finally {
        workArea(0x2f, 0, area, 0x2);
      }
    }
    console.log(`      (fullscreen: ${JSON.stringify({ ...on, hwnd: undefined, ...shell })})`);
    await inDrm("document.exitFullscreen().catch(() => null), true");
    await waitFor(
      async () => !(await state()).fullscreen,
      "the window to leave fullscreen",
      20_000,
    ).catch(async (err) => {
      // The macOS runner doesn't finish fullscreen transitions (the page's
      // promise never settles): there the window is taken out by hand.
      if (windows) throw err;
      console.log("      (the page couldn't leave fullscreen here)");
      await app.evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.setFullScreen(false);
      });
    });
    // …and comes back as it was.
    if (windows) await waitFor(async () => (await state()).maximized, "the window maximized again");
  });

  await check(
    "another tab in front ends a page's fullscreen: tabs and toolbar are back",
    async () => {
      // Still on the page of the check before. A link's new tab, Ctrl+T or
      // the assistant may bring another tab to the front meanwhile.
      const windows = process.platform === "win32";
      const fullscreen = () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((w) => w.webContents.getURL().startsWith("moon://ui"))
            .isFullScreen(),
        );
      const strip = ui.locator('[role="tablist"]').first();
      const before = await stripIds();
      await app.evaluate(
        ({ webContents }, url) =>
          void webContents
            .getAllWebContents()
            .filter((w) => w.getURL() === url)
            .sort((a, b) => b.id - a.id)[0]
            ?.executeJavaScript(
              "document.documentElement.requestFullscreen().catch(() => null), true",
              true,
            ),
        `${base}/drm`,
      );
      const went = await waitFor(fullscreen, "the window to go fullscreen")
        .then(() => true)
        .catch((err) => {
          if (windows) throw err;
          return false;
        });
      if (went)
        await waitFor(async () => !(await strip.isVisible()), "the tabs hidden in fullscreen");
      await ui.evaluate(
        (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "foreground" }),
        `${base}/second`,
      );
      await waitFor(
        async () => !(await fullscreen()),
        "the window to leave fullscreen",
        20_000,
      ).catch(async (err) => {
        if (process.platform !== "darwin") throw err;
        await app.evaluate(({ BrowserWindow }) => {
          for (const w of BrowserWindow.getAllWindows()) w.setFullScreen(false);
        });
      });
      await waitFor(() => strip.isVisible(), "the tab strip back");
      // The page isn't laid over the tabs: it starts below the toolbar (once
      // the UI has said where that ends again).
      const top = () =>
        app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().startsWith("moon://ui"),
          );
          return Math.min(
            ...win.contentView.children
              .filter((v) => v.getVisible() && !v.webContents?.getURL().startsWith("moon://ui"))
              .map((v) => v.getBounds().y),
          );
        });
      await waitFor(async () => (await top()) > 40, "the page below the toolbar again", 5000).catch(
        async () => {
          throw new Error(`a page still lies over the tabs (top ${await top()})`);
        },
      );
      for (const id of await stripIds())
        if (!before.includes(id))
          await ui.evaluate((tabId) => window.moonUI.command({ type: "close", tabId }), Number(id));
    },
  );

  await check("no window is left hidden: a stray one goes once the displays change", async () => {
    // A hidden window keeps a GPU surface that Windows' compositor may draw
    // on the desktop as an empty box. Luma's own windows are all on screen…
    const hidden = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed() && !w.isVisible() && !w.isMinimized())
          .map((w) => w.getTitle()),
      );
    const left = await hidden();
    if (left.length) throw new Error(`hidden windows: ${JSON.stringify(left)}`);
    // …and one left hidden by something else is closed when the GPU
    // process restarts or the displays change (simulated here).
    await app.evaluate(({ BrowserWindow }) => {
      const stray = new BrowserWindow({ show: false, width: 300, height: 200 });
      stray.setTitle("Stray hidden window");
    });
    if (!(await hidden()).includes("Stray hidden window")) throw new Error("no stray window");
    await app.evaluate(({ screen }) => screen.emit("display-metrics-changed", {}, {}, []));
    await waitFor(
      async () => !(await hidden()).includes("Stray hidden window"),
      "the stray window closed",
      5000,
    );
    const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    if (windows < 1) throw new Error("the browser window went too");
  });

  await check("the window survives for a while without crashing", async () => {
    await new Promise((r) => setTimeout(r, 1500));
    const alive = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    if (alive < 1) throw new Error("no window left");
  });

  await check("workspaces keep their own tabs, the others asleep", async () => {
    const tabCount = () => ui.locator('[role="tab"]').count();
    const answerDialog = async (text) => {
      const field = ui.locator(".mb-dialog input");
      await waitFor(() => field.count().then((n) => n === 1), "the dialog's field");
      await field.fill(text);
      await field.press("Enter");
    };
    const before = await tabCount();
    await ui.evaluate(() => window.moonUI.command({ type: "workspaceNew" }));
    await answerDialog("School");
    const chip = ui.locator(".mb-workspace-chip");
    await waitFor(
      async () => (await chip.getAttribute("aria-label")) === "Workspace: School",
      "the new workspace in front",
    );
    await waitFor(async () => (await tabCount()) === 1, "one new tab there");
    await ui.evaluate(() =>
      window.moonUI.command({
        type: "openUrl",
        url: "moon://downloads",
        disposition: "foreground",
      }),
    );
    await waitFor(async () => (await tabCount()) === 2, "a second tab in School");
    // Back to the first one: its tabs are there again.
    await chip.click();
    await ui.locator('[role="menuitemradio"]', { hasText: "Main" }).click();
    await waitFor(async () => (await tabCount()) === before, "the first workspace's tabs back");
    // School's tabs wait asleep: no page of theirs is loaded.
    const loaded = await app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().some((w) => w.getURL().startsWith("moon://downloads")),
    );
    if (loaded) throw new Error("the other workspace's tab is still loaded");
    // Deleting School (it has tabs: Luma asks).
    await chip.click();
    await ui.locator('[aria-label="Delete School"]').click();
    const confirm = ui.locator(".mb-dialog button", { hasText: "Delete" });
    await waitFor(() => confirm.count().then((n) => n === 1), "the question");
    await confirm.click();
    await waitFor(
      async () => (await chip.getAttribute("aria-label")) === "Workspaces",
      "no workspaces left to choose",
    );
  });

  await check("tabs and tab groups come back after a restart", async () => {
    // Two pages of the test server in a named group, and nothing else.
    const others = await stripIds();
    for (const path of ["/", "/second"])
      await ui.evaluate(
        (url) => window.moonUI.command({ type: "navigate", input: url, disposition: "background" }),
        `${base}${path}`,
      );
    await waitFor(async () => (await stripIds()).length === others.length + 2, "two more tabs");
    const kept = (await stripIds()).filter((id) => !others.includes(id)).map(Number);
    await ui.evaluate((id) => window.moonUI.command({ type: "groupTab", tabId: id }), kept[0]);
    const chip = ui.locator("[data-group-chip]");
    await waitFor(() => chip.count().then((n) => n === 1), "the group's label");
    const groupId = Number(await chip.getAttribute("data-group-chip"));
    await ui.evaluate(
      ([id, group]) => window.moonUI.command({ type: "groupTab", tabId: id, groupId: group }),
      [kept[1], groupId],
    );
    await ui.evaluate(
      (group) => window.moonUI.command({ type: "groupUpdate", groupId: group, title: "Kept" }),
      groupId,
    );
    for (const id of others)
      await ui.evaluate((tabId) => window.moonUI.command({ type: "close", tabId }), Number(id));
    await waitFor(
      async () =>
        [...(await stripOrder())].sort().join("|") === "Moon test page|Second page" &&
        (await chip.textContent()).includes("Kept"),
      "just the group's two pages",
    ).catch(async (err) => {
      throw new Error(
        `${err.message}: ${(await stripOrder()).join("|")}, groups: ${await ui.locator("[data-group-chip]").allTextContents()}`,
      );
    });
    const want = (await stripOrder()).join("|");
    await new Promise((r) => setTimeout(r, 2000));
    const { webgl } = await app.evaluate(({ app: a }) => a.getGPUFeatureStatus());
    await app.close();
    // Also starts with "WebGPU on every graphics card" (Settings → System).
    const settingsFile = join(profile, "settings.json");
    const settings = JSON.parse(await readFile(settingsFile, "utf8"));
    await writeFile(settingsFile, JSON.stringify({ ...settings, webgpuEverywhere: true }));

    const again = await launch({
      executablePath: require("electron"),
      args,
      env: {
        ...process.env,
        MOON_BROWSER_PROFILE: profile,
        ...configEnv,
      },
    });
    try {
      const ui2 = await waitFor(
        () => again.windows().find((p) => p.url().startsWith("moon://ui")),
        "the UI after the restart",
      );
      // Restored tabs sleep until they're first shown.
      const shown = () =>
        ui2
          .locator('[role="tab"]')
          .evaluateAll((els) =>
            els.map((e) => e.getAttribute("title").replace(/ \(asleep\)$/, "")),
          );
      await waitFor(async () => (await shown()).join("|") === want, "the two pages again").catch(
        async (err) => {
          throw new Error(`${err.message}; shown: ${(await shown()).join(", ")}`);
        },
      );
      const chip2 = ui2.locator("[data-group-chip]");
      await waitFor(() => chip2.textContent().then((t) => t.includes("Kept")), "the group again");
      if ((await chip2.getAttribute("aria-label"))?.includes("2 tabs") !== true)
        throw new Error(`the group has ${await chip2.getAttribute("aria-label")}`);
      // With it, the shown tab gets a WebGPU adapter even without a graphics
      // card Chromium allows (as on most CI machines).
      const adapter = await waitFor(
        () =>
          again.evaluate(({ webContents }) => {
            const wc = webContents
              .getAllWebContents()
              .find((w) => /^http:\/\/127\.0\.0\.1:\d+\//.test(w.getURL()) && !w.isLoading());
            return wc?.executeJavaScript(
              "navigator.gpu.requestAdapter().then((a) => (a ? a.info.vendor || 'unnamed' : 'none'))",
            );
          }),
        "a page to ask for WebGPU",
      );
      console.log(`      (WebGPU adapter with "on every graphics card": ${adapter})`);
      // Without a graphics card it is calculated by the processor, which
      // Chromium can't on a Mac: GitHub's Intel Macs are virtual, without one
      // it uses at all (no WebGL either). Every Apple silicon Mac has one.
      const possible =
        process.platform === "darwin"
          ? process.arch === "arm64" || !webgl.startsWith("disabled")
          : process.platform !== "win32";
      if (!possible) console.log("      (no graphics card here that could offer one)");
      else if (adapter === "none")
        throw new Error("no WebGPU adapter with WebGPU on every graphics card");
    } finally {
      await again.close().catch(() => undefined);
    }
  });

  await check("open tabs come back however Luma was closed and opened again", async () => {
    const own = await mkdtemp(join(tmpdir(), "moon-tabs-"));
    const env = { ...process.env, MOON_BROWSER_PROFILE: own, ...configEnv };
    const start = () => launch({ executablePath: require("electron"), args, env });
    let luma = await start();
    /** The windows' tabs by title, private windows' too. */
    const windows = async () => {
      const all = [];
      for (const p of luma.windows().filter((w) => w.url().startsWith("moon://ui")))
        all.push(
          await p
            .locator('[role="tab"]')
            .evaluateAll((els) =>
              els.map((e) => e.getAttribute("title").replace(/ \(asleep\)$/, "")).sort(),
            )
            .then((titles) => titles.join("+"))
            .catch(() => "…"),
        );
      return all.sort().join(" | ");
    };
    const wait = async (want, what) => {
      let last = "";
      await waitFor(async () => (last = await windows()) === want, what).catch((err) => {
        throw new Error(`${err.message}; there: ${last}`);
      });
    };
    const command = async (cmd) =>
      (
        await waitFor(() => luma.windows().find((p) => p.url().startsWith("moon://ui")), "a window")
      ).evaluate((c) => window.moonUI.command(c), cmd);
    const open = (path) =>
      command({ type: "openUrl", url: `${base}${path}`, disposition: "background" });
    /** Closes the oldest or the newest window, as its × does. */
    const closeWindow = (newest = false) =>
      luma.evaluate(({ BrowserWindow }, last) => {
        const all = BrowserWindow.getAllWindows()
          .filter((w) => w.webContents.getURL().startsWith("moon://ui"))
          .sort((a, b) => a.id - b.id);
        all.at(last ? -1 : 0).close();
      }, newest);
    const ended = () =>
      new Promise((done, fail) => {
        const late = setTimeout(() => fail(new Error("Luma didn't end")), 30_000);
        luma.on("close", () => {
          clearTimeout(late);
          done();
        });
      });
    /** Luma goes on without a window, as it always does on the Mac. */
    const stay = () =>
      luma.evaluate(({ app: a }) => {
        a.removeAllListeners("window-all-closed");
        a.on("window-all-closed", () => undefined);
      });
    const none = () => luma.windows().filter((p) => p.url().startsWith("moon://ui")).length === 0;
    const TWO = "Moon test page+New tab+Second page";
    const FOUR = "Moon test page+New tab+Parts of a page+Second page";
    const FIVE = `${FOUR}+Second page`;
    try {
      await wait("New tab", "the first window");
      await open("/");
      await open("/second");
      await wait(TWO, "two pages");

      // The Mac's Dock: the last window closed, then Luma's icon clicked.
      await stay();
      await closeWindow();
      await waitFor(none, "no window");
      await luma.evaluate(({ app: a }) => void a.emit("activate"));
      await wait(TWO, "the tabs after a click in the Dock");

      // Started again, with a link from another app.
      await closeWindow();
      await waitFor(none, "no window");
      const other = spawn(require("electron"), [...args, `${base}/parts`], {
        env,
        stdio: "ignore",
      });
      await new Promise((done, fail) => {
        const late = setTimeout(() => {
          other.kill();
          fail(new Error("the second start didn't hand over to the first"));
        }, 30_000);
        other.on("exit", () => {
          clearTimeout(late);
          done();
        });
      });
      await wait(FOUR, "the tabs and the link from the other app");

      // A quit that is called off: what is opened afterwards is saved, too.
      await luma.evaluate(({ app: a, BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].once("close", (event) => event.preventDefault());
        a.quit();
      });
      await open("/second");
      await wait(FIVE, "one more page");
      const saved = () =>
        readFile(join(own, "session.json"), "utf8").then(
          (text) => JSON.parse(text).windows.flatMap((w) => w.tabs).length,
          () => 0,
        );
      // Without a keyring the file is plain; an encrypted one is left to the restart below.
      if (existsSync(join(own, "session.json")))
        await waitFor(async () => (await saved()) === 5, "the page saved after all", 12_000);
      else await new Promise((r) => setTimeout(r, 8000));
      // Ended the hard way, as by a crash or the computer switching off.
      // By its own process id: on Windows Playwright's process is the shell around it.
      const pid = await luma.evaluate(() => process.pid);
      let gone = ended();
      process.kill(pid, "SIGKILL");
      await gone;
      luma = await start();
      await wait(FIVE, "the tabs after Luma was killed");

      // Two windows closed one after the other come back together.
      await command({ type: "newWindow" });
      await wait([FIVE, "New tab"].sort().join(" | "), "a second window");
      await closeWindow();
      await wait("New tab", "the second window alone");
      gone = ended();
      await closeWindow().catch(() => undefined);
      if (process.platform === "darwin")
        await luma.evaluate(({ app: a }) => a.quit()).catch(() => undefined);
      await gone;
      // With "New tab" at the start they are under "Recently closed" instead.
      const file = join(own, "settings.json");
      const settings = await readFile(file, "utf8").then(JSON.parse, () => ({}));
      await writeFile(file, JSON.stringify({ ...settings, startup: "newtab" }));
      luma = await start();
      await wait("New tab", "just a new tab");
      await command({ type: "reopenClosedTab" });
      await wait([FIVE, "New tab"].sort().join(" | "), "the closed window again");
    } finally {
      await luma.close().catch(() => undefined);
      await rm(own, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  await check("workspaces stay after a restart, a crash and an update", async () => {
    const own = await mkdtemp(join(tmpdir(), "moon-spaces-"));
    const env = { ...process.env, MOON_BROWSER_PROFILE: own, ...configEnv };
    const start = () => launch({ executablePath: require("electron"), args, env });
    let luma = await start();
    const bar = () =>
      waitFor(() => luma.windows().find((p) => p.url().startsWith("moon://ui")), "the window");
    const command = async (cmd) => (await bar()).evaluate((c) => window.moonUI.command(c), cmd);
    const front = async (name) => {
      const chip = (await bar()).locator(".mb-workspace-chip");
      await waitFor(
        async () => (await chip.getAttribute("aria-label")) === `Workspace: ${name}`,
        `the workspace ${name}`,
      );
    };
    /** Both workspaces, School in front with its page. */
    const complete = async (after, tabs = 2) => {
      await front("School");
      const page = await bar();
      await waitFor(
        async () => (await page.locator('[role="tab"]').count()) === tabs,
        `School's tabs after ${after}`,
      );
      await page.locator(".mb-workspace-chip").click();
      const names = page.locator('.mb-workspace-row [role="menuitemradio"]');
      await waitFor(async () => (await names.count()) === 2, `both workspaces after ${after}`);
      await page.keyboard.press("Escape");
    };
    const end = async (how) => {
      const pid = await luma.evaluate(() => process.pid);
      const gone = new Promise((done, fail) => {
        const late = setTimeout(() => fail(new Error("Luma didn't end")), 30_000);
        luma.on("close", () => {
          clearTimeout(late);
          done();
        });
      });
      if (how === "crash") process.kill(pid, "SIGKILL");
      else await luma.evaluate(({ app: a }) => a.quit()).catch(() => undefined);
      await gone;
    };
    const change = async (name, values) => {
      const file = join(own, name);
      const now = await readFile(file, "utf8").then(JSON.parse, () => ({}));
      await writeFile(file, JSON.stringify({ ...now, ...values }));
    };
    try {
      await command({ type: "workspaceNew" });
      const field = (await bar()).locator(".mb-dialog input");
      await waitFor(async () => (await field.count()) === 1, "the dialog's field");
      await field.fill("School");
      await field.press("Enter");
      await front("School");
      await command({ type: "openUrl", url: `${base}/second`, disposition: "foreground" });
      await complete("setting up");
      await end("quit");
      luma = await start();
      await complete("a restart");
      await new Promise((r) => setTimeout(r, 7000));
      await end("crash");
      luma = await start();
      await complete("a crash");
      await end("quit");
      // With "New tab" at the start: after an update as they were, else with a new tab in front.
      await change("settings.json", { startup: "newtab" });
      await change("stats.json", { restoreAfterUpdate: true });
      luma = await start();
      await complete("an update");
      await end("quit");
      luma = await start();
      await complete("a start with a new tab", 3);
    } finally {
      await luma.close().catch(() => undefined);
      await rm(own, { recursive: true, force: true }).catch(() => undefined);
    }
  });
} finally {
  await app.close().catch(() => undefined);
  server.close();
  await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  await rm(config, { recursive: true, force: true }).catch(() => undefined);
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll checks passed");
