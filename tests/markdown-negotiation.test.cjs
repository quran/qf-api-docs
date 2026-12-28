const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const shared = require(path.join(
  __dirname,
  "..",
  "src",
  "markdown-negotiation-shared.cjs",
));
const buildMarkdown = require(path.join(
  __dirname,
  "..",
  "src",
  "build-markdown.cjs",
));
const runtime = require(path.join(
  __dirname,
  "..",
  "src",
  "markdown-negotiation-runtime.cjs",
));

test("ranks supported representations from the Accept header", () => {
  assert.deepEqual(
    shared.rankRepresentationTypes(
      "text/markdown, text/html;q=0.8",
      [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
      shared.HTML_MEDIA_TYPE,
    ),
    [shared.MARKDOWN_MEDIA_TYPE, shared.HTML_MEDIA_TYPE],
  );
  assert.deepEqual(
    shared.rankRepresentationTypes(
      "text/html, text/markdown;q=0.5",
      [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
      shared.HTML_MEDIA_TYPE,
    ),
    [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
  );
  assert.deepEqual(
    shared.rankRepresentationTypes(
      "text/*;q=0.7, text/html;q=0",
      [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
      shared.HTML_MEDIA_TYPE,
    ),
    [shared.MARKDOWN_MEDIA_TYPE],
  );
  assert.deepEqual(
    shared.rankRepresentationTypes(
      "application/x-content-negotiation-probe",
      [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
      shared.HTML_MEDIA_TYPE,
    ),
    [],
  );
  assert.deepEqual(
    shared.rankRepresentationTypes(
      undefined,
      [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
      shared.HTML_MEDIA_TYPE,
    ),
    [shared.HTML_MEDIA_TYPE, shared.MARKDOWN_MEDIA_TYPE],
  );
});

test("maps routed pages to sibling markdown assets", () => {
  assert.equal(shared.toMarkdownAssetPath("/"), "/index.md");
  assert.equal(shared.toMarkdownAssetPath("/docs/quickstart/"), "/docs/quickstart/index.md");
  assert.equal(shared.toMarkdownAssetPath("/docs/quickstart"), "/docs/quickstart/index.md");
  assert.equal(shared.toMarkdownAssetPath("/404.html"), "/404.md");
  assert.equal(shared.toMarkdownAssetPath("/robots.txt"), null);
});

test("builds markdown from article content and preserves code blocks", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: `<!doctype html>
      <html>
        <head>
          <title>Quickstart | Quran Foundation Documentation Portal</title>
          <meta name="description" content="First request walkthrough">
        </head>
        <body>
          <main>
            <p>This should be ignored because article wins.</p>
          </main>
          <article>
            <nav class="breadcrumbs">Ignore me</nav>
            <header><h1>Quickstart</h1></header>
            <p>Use <a href="/docs/reference/">the reference</a>.</p>
            <pre class="language-bash"><code>curl https://example.com\n</code></pre>
            <table>
              <thead><tr><th>Item</th><th>Value</th></tr></thead>
              <tbody><tr><td>Format</td><td>Markdown</td></tr></tbody>
            </table>
          </article>
        </body>
      </html>`,
    sourceUrl: "https://api-docs.quran.foundation/docs/quickstart/",
  });

  assert.match(markdown, /title: "Quickstart"/);
  assert.match(markdown, /source: "https:\/\/api-docs\.quran\.foundation\/docs\/quickstart\/"/);
  assert.match(markdown, /# Quickstart/);
  assert.match(
    markdown,
    /\[the reference\]\(https:\/\/api-docs\.quran\.foundation\/docs\/reference\/\)/,
  );
  assert.match(markdown, /```bash\ncurl https:\/\/example\.com\n```/);
  assert.match(markdown, /\| Item \| Value \|/);
  assert.doesNotMatch(markdown, /This should be ignored because article wins/);
  assert.doesNotMatch(markdown, /Ignore me/);
});

test("keeps section headings but drops the navigation bar", () => {
  // The bar is a <div> here because every <nav> is already skipped by its tag.
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: `<!doctype html>
      <html>
        <body>
          <div class="navbar__inner">
            <a class="navbar__item navbar__link" href="/docs/sdk/">Navigation link</a>
          </div>
          <h2 class="anchor anchorWithStickyNavbar_LWe7" id="primary-command">Primary Command<a class="hash-link" href="#primary-command" title="Direct link to heading">\u200b</a></h2>
          <p>Next.js full-stack template:</p>
          <h3 class="anchor anchorWithStickyNavbar_LWe7" id="template-proxy">Thin Backend Proxy (<code>--template proxy</code>)<a class="hash-link" href="#template-proxy" title="Direct link to heading">\u200b</a></h3>
          <p>Use it from a backend.</p>
        </body>
      </html>`,
    sourceUrl: "https://api-docs.quran.foundation/docs/tutorials/oidc/starter-with-npx/",
  });

  assert.match(markdown, /^## Primary Command$/m);
  assert.match(markdown, /^### Thin Backend Proxy \(`--template proxy`\)$/m);
  assert.doesNotMatch(markdown, /Navigation link/);
});

test("uses a longer inline fence when inline code contains repeated backticks", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: [
      "<!doctype html>",
      "<html>",
      "  <body>",
      "    <article>",
      "      <p><code>a``b</code></p>",
      "    </article>",
      "  </body>",
      "</html>",
    ].join("\n"),
    sourceUrl: "https://api-docs.quran.foundation/docs/inline-code-example/",
  });

  assert.match(markdown, /```a``b```/);
});

test("uses a longer outer fence when code blocks contain triple backticks", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: [
      "<!doctype html>",
      "<html>",
      "  <body>",
      "    <article>",
      "      <h1>Markdown Example</h1>",
      "      <pre><code>```md",
      "# Nested fence",
      "```</code></pre>",
      "    </article>",
      "  </body>",
      "</html>",
    ].join("\n"),
    sourceUrl: "https://api-docs.quran.foundation/docs/markdown-example/",
  });

  assert.match(markdown, /````\n```md\n# Nested fence\n```\n````/);
});

test("exports markdown siblings next to generated html files", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "qf-markdown-"));
  const docsDir = path.join(tempDir, "docs", "quickstart");
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(
    path.join(docsDir, "index.html"),
    `<!doctype html><html><head><title>Quickstart | Quran Foundation Documentation Portal</title></head><body><article><h1>Quickstart</h1><p>Hello world.</p></article></body></html>`,
    "utf8",
  );

  const exportedCount = buildMarkdown.exportMarkdownFiles(tempDir);
  const markdownPath = path.join(docsDir, "index.md");

  assert.equal(exportedCount, 1);
  assert.equal(fs.existsSync(markdownPath), true);
  assert.match(fs.readFileSync(markdownPath, "utf8"), /# Quickstart/);
});

test("serves markdown with the negotiated content type while preserving HTML by default", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/quickstart/", {
    headers: {
      Accept: "text/markdown, text/html;q=0.8",
    },
  });
  const htmlResponse = new Response("<html><body><h1>Quickstart</h1></body></html>", {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async (assetRequest) => {
      assert.equal(assetRequest.url, "https://api-docs.quran.foundation/docs/quickstart/index.md");
      return new Response("# Quickstart\n", {
        headers: {
          "Cache-Control": "public, max-age=0, must-revalidate",
          "Content-Type": "text/plain; charset=utf-8",
          "x-markdown-tokens": "42",
        },
      });
    },
    request,
    response: htmlResponse,
  });

  assert.equal(response.headers.get("Content-Type"), shared.MARKDOWN_CONTENT_TYPE);
  assert.match(response.headers.get("Vary"), /Accept/);
  assert.equal(response.headers.get("x-markdown-tokens"), "42");
  assert.equal(await response.text(), "# Quickstart\n");
});

test("keeps direct .md requests as HTML when the response is an HTML error page", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/missing/index.md");
  const html404 = new Response("<html><body><h1>Not Found</h1></body></html>", {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async () => {
      throw new Error("assets fetch should not run for direct .md requests");
    },
    request,
    response: html404,
  });

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.equal(
    await response.text(),
    "<html><body><h1>Not Found</h1></body></html>",
  );
});

test("preserves origin 404 responses when markdown-only negotiation hits a missing route", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/missing/", {
    headers: {
      Accept: "text/markdown",
    },
  });
  const html404 = new Response("<html><body><h1>Not Found</h1></body></html>", {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async (assetRequest) => {
      assert.equal(assetRequest.url, "https://api-docs.quran.foundation/docs/missing/index.md");
      return new Response("missing markdown sibling", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    },
    request,
    response: html404,
  });

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.match(response.headers.get("Vary"), /Accept/);
  assert.equal(
    await response.text(),
    "<html><body><h1>Not Found</h1></body></html>",
  );
});

test("keeps HTML as the default response for non-markdown clients", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/quickstart/");
  const htmlResponse = new Response("<html><body><h1>Quickstart</h1></body></html>", {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async () => {
      throw new Error("assets fetch should not run for default HTML requests");
    },
    request,
    response: htmlResponse,
  });

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.match(response.headers.get("Vary"), /Accept/);
  assert.equal(
    await response.text(),
    "<html><body><h1>Quickstart</h1></body></html>",
  );
});

test("honors q-values when HTML is preferred over markdown", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/quickstart/", {
    headers: {
      Accept: "text/html, text/markdown;q=0.5",
    },
  });
  const htmlResponse = new Response("<html><body><h1>Quickstart</h1></body></html>", {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async () => {
      throw new Error("assets fetch should not run when HTML is preferred");
    },
    request,
    response: htmlResponse,
  });

  assert.equal(response.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.match(response.headers.get("Vary"), /Accept/);
  assert.equal(
    await response.text(),
    "<html><body><h1>Quickstart</h1></body></html>",
  );
});

test("returns 406 when the Accept header rejects both HTML and markdown", async () => {
  const request = new Request("https://api-docs.quran.foundation/docs/quickstart/", {
    headers: {
      Accept: "application/x-content-negotiation-probe",
    },
  });
  const htmlResponse = new Response("<html><body><h1>Quickstart</h1></body></html>", {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Content-Encoding": "gzip",
      "Content-Type": "text/html; charset=utf-8",
      ETag: "\"html-etag\"",
      Link: "</llms.txt>; rel=\"describedby\"; type=\"text/plain\"",
      "x-frame-options": "SAMEORIGIN",
    },
  });

  const response = await runtime.negotiateMarkdownResponse({
    assetsFetch: async () => {
      throw new Error("assets fetch should not run for unsupported Accept types");
    },
    request,
    response: htmlResponse,
  });

  assert.equal(response.status, 406);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(response.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Content-Encoding"), null);
  assert.equal(response.headers.get("Content-Length"), null);
  assert.equal(response.headers.get("ETag"), null);
  assert.equal(
    response.headers.get("Link"),
    "</llms.txt>; rel=\"describedby\"; type=\"text/plain\"",
  );
  assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(response.headers.get("Vary"), /Accept/);

  const body = await response.text();
  assert.match(body, /This resource is available in:/);
  assert.match(body, /text\/html/);
  assert.match(body, /text\/markdown/);
  assert.match(body, /application\/x-content-negotiation-probe/);
});

test("preserves OpenAPI path, query, and header parameter tables in markdown output", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: `<!doctype html>
      <html>
        <head>
          <title>Get content resource snapshot | Quran Foundation Documentation Portal</title>
          <meta name="description" content="Fetch a full content resource snapshot.">
        </head>
        <body>
          <article>
            <h2>Get content resource snapshot</h2>
            <p>Fetch a full copy of one public content resource.</p>
            <details data-collapsed="false" open="">
              <summary><strong>Path Parameters</strong></summary>
              <div>
                <div class="collapsibleContent_i85q">
                  <div>
                    <ul>
                      <div class="paramsItem_PKlE">
                        <strong>resource_group</strong>
                        <span class="schemaName_MpGo"> ContentSyncResourceGroup</span>
                        <strong class="paramsRequired_UKPH"> required</strong>
                        <div><p><strong>Possible values:</strong> [<code>mushafs</code>, <code>quran_core</code>]</p></div>
                        <div><p>Public content group from <a href="/docs/content_apis_versioned/resources-sync/">/resources/sync</a>.</p></div>
                      </div>
                      <div class="paramsItem_PKlE">
                        <strong>id</strong>
                        <span class="schemaName_MpGo"> int64</span>
                        <strong class="paramsRequired_UKPH"> required</strong>
                        <div><p>Resource ID within the selected group.</p></div>
                      </div>
                    </ul>
                  </div>
                </div>
              </div>
            </details>
            <details data-collapsed="false" open="">
              <summary><strong>Query Parameters</strong></summary>
              <div>
                <ul>
                  <div class="paramsItem">
                    <strong>locale</strong>
                    <span class="schemaName"> string</span>
                    <div><p><strong>Default value:</strong> <code>en</code></p></div>
                    <div><p>Preferred language | fallback applies.</p></div>
                  </div>
                </ul>
              </div>
            </details>
            <details data-collapsed="false" open="">
              <summary><strong>Header Parameters</strong></summary>
              <div>
                <ul>
                  <div class="paramsItem_PKlE">
                    <strong>If-None-Match</strong>
                    <span class="schemaName_MpGo"> string</span>
                    <div><p>ETag from a previous response.</p></div>
                  </div>
                </ul>
              </div>
            </details>
          </article>
        </body>
      </html>`,
    sourceUrl:
      "https://api-docs.quran.foundation/docs/content_apis_versioned/resources-snapshot/",
  });

  assert.match(markdown, /\*\*Path Parameters\*\*/);
  assert.doesNotMatch(markdown, /\*\*\*\*Path Parameters\*\*\*\*/);
  assert.match(markdown, /\*\*Query Parameters\*\*/);
  assert.match(markdown, /\*\*Header Parameters\*\*/);
  assert.match(markdown, /\| Parameter \| Type \| Required \| Description \|/);
  assert.match(
    markdown,
    /\| `resource_group` \| ContentSyncResourceGroup \| required \| \*\*Possible values:\*\* \[`mushafs`, `quran_core`\] <br> Public content group from \[\/resources\/sync\]\(https:\/\/api-docs\.quran\.foundation\/docs\/content_apis_versioned\/resources-sync\/\)\. \|/,
  );
  assert.match(
    markdown,
    /\| `id` \| int64 \| required \| Resource ID within the selected group\. \|/,
  );
  assert.match(
    markdown,
    /\| `locale` \| string \| optional \| \*\*Default value:\*\* `en` <br> Preferred language \\\| fallback applies\. \|/,
  );
  assert.match(
    markdown,
    /\| `If-None-Match` \| string \| optional \| ETag from a previous response\. \|/,
  );
});

test("preserves OpenAPI schema item lists alongside parameter tables", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: `<!doctype html>
      <html>
        <head><title>Audio Endpoint</title></head>
        <body>
          <article>
            <h2>Get chapter audio</h2>
            <details open="">
              <summary><strong>Schema</strong></summary>
              <ul>
                <div class="schemaItem_P8yX">
                  <div>
                    <strong>audio_url</strong>
                    <span class="schemaName_KIS9"> uri</span>
                    <strong class="required_Wlqr"> required</strong>
                    <div><p>Absolute audio CDN URL.</p></div>
                  </div>
                </div>
              </ul>
            </details>
          </article>
        </body>
      </html>`,
    sourceUrl: "https://api-docs.quran.foundation/docs/content_apis_versioned/chapter-reciter-audio-file/",
  });

  assert.match(markdown, /\*\*Schema\*\*/);
  assert.match(markdown, /- \*\*audio_url\*\* uri \*\*required\*\*\n  Absolute audio CDN URL\./);
});

test("preserves multi-level indentation for nested OpenAPI schema items", () => {
  const markdown = buildMarkdown.buildMarkdownDocument({
    html: `<!doctype html>
      <html>
        <head><title>Chapter Reciter Audio File</title></head>
        <body>
          <article>
            <h2>Get Chapter's Audio File</h2>
            <details open="">
              <summary><strong>Schema</strong></summary>
              <ul style="margin-left:1rem">
                <div class="schemaItem_P8yX">
                  <details open="">
                    <summary><strong>audio_file</strong><span> object</span><strong class="required_Wlqr"> required</strong></summary>
                    <div>
                      <div class="collapsibleContent_i85q">
                        <div style="margin-left:1rem">
                          <div class="schemaItem_P8yX">
                            <div><strong>id</strong><span class="schemaName_KIS9"> <!-- -->integer</span><strong class="required_Wlqr"> required</strong></div>
                          </div>
                          <div class="schemaItem_P8yX">
                            <details open="">
                              <summary><strong>timestamps</strong><span> object[]</span></summary>
                              <div>
                                <div class="collapsibleContent_i85q">
                                  <div style="margin-left:1rem">
                                    <div><p>Present when timing data is available.</p></div>
                                    <li><div>Array [</div></li>
                                    <div class="schemaItem_P8yX">
                                      <div><strong>verse_key</strong><span class="schemaName_KIS9"> <!-- -->string</span><strong class="required_Wlqr"> required</strong></div>
                                    </div>
                                    <div class="schemaItem_P8yX">
                                      <div><strong>timestamp_from</strong><span class="schemaName_KIS9"> <!-- -->int32</span><strong class="required_Wlqr"> required</strong><div><p>Start offset in milliseconds.</p></div></div>
                                    </div>
                                    <div class="schemaItem_P8yX">
                                      <div><strong>segments</strong><span class="schemaName_KIS9"> <!-- -->array[]</span><strong class="nullable_MFJr"> nullable</strong><div><p>Word-level timing triplets.</p></div></div>
                                    </div>
                                    <li><div>]</div></li>
                                  </div>
                                </div>
                              </div>
                            </details>
                          </div>
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
              </ul>
            </details>
          </article>
        </body>
      </html>`,
    sourceUrl: "https://api-docs.quran.foundation/docs/content_apis_versioned/chapter-reciter-audio-file/",
  });

  assert.match(
    markdown,
    new RegExp(
      [
        "- \\*\\*audio_file\\*\\* object \\*\\*required\\*\\*",
        "  - \\*\\*id\\*\\* integer \\*\\*required\\*\\*",
        "  - \\*\\*timestamps\\*\\* object\\[\\]",
        "    Present when timing data is available\\.",
        "    Array \\[",
        "    - \\*\\*verse_key\\*\\* string \\*\\*required\\*\\*",
        "    - \\*\\*timestamp_from\\*\\* int32 \\*\\*required\\*\\*",
        "      Start offset in milliseconds\\.",
        "    - \\*\\*segments\\*\\* array\\[\\] \\*\\*nullable\\*\\*",
        "      Word-level timing triplets\\.",
        "    \\]",
      ].join("\n"),
    ),
  );
});
