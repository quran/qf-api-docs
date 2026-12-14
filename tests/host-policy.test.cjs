const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const {
  CANONICAL_ORIGIN,
  legacyHostRedirect,
  withNonCanonicalHostHeaders,
} = require(path.join(__dirname, "..", "src", "host-policy-runtime.cjs"));

test("redirects the legacy docs host to the same path on the canonical host", () => {
  const response = legacyHostRedirect(
    new Request("https://api-docs.quran.com/docs/api-reference/?tab=v4"),
  );

  assert.equal(response.status, 301);
  assert.equal(
    response.headers.get("Location"),
    `${CANONICAL_ORIGIN}/docs/api-reference/?tab=v4`,
  );
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});

test("does not redirect CORS preflights on the legacy host", () => {
  assert.equal(
    legacyHostRedirect(
      new Request("https://api-docs.quran.com/.well-known/mcp/server-card.json", {
        method: "OPTIONS",
      }),
    ),
    null,
  );
});

test("does not redirect the canonical host or Pages hosts", () => {
  for (const url of [
    "https://api-docs.quran.foundation/docs/",
    "https://qf-api-docs.pages.dev/",
    "https://pr-12.qf-api-docs.pages.dev/docs/",
  ]) {
    assert.equal(legacyHostRedirect(new Request(url)), null, url);
  }
});

test("marks Pages hosts noindex and keeps the response intact", async () => {
  const original = new Response("<html></html>", {
    status: 200,
    headers: { "Content-Type": "text/html", Vary: "Accept" },
  });

  const response = withNonCanonicalHostHeaders(
    new Request("https://abc123.qf-api-docs.pages.dev/docs/"),
    original,
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(response.headers.get("Vary"), "Accept");
  assert.equal(await response.text(), "<html></html>");
});

test("leaves canonical host responses untouched", () => {
  const original = new Response("ok");

  assert.equal(
    withNonCanonicalHostHeaders(
      new Request("https://api-docs.quran.foundation/"),
      original,
    ),
    original,
  );
});
