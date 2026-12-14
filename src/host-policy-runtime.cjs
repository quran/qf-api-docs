const CANONICAL_ORIGIN = "https://api-docs.quran.foundation";
const LEGACY_HOSTS = new Set(["api-docs.quran.com"]);
const NON_CANONICAL_HOST_SUFFIX = ".pages.dev";

// Legacy docs hosts serve the same build; send them to the canonical host,
// keeping the path and query so old links land on the same page.
function legacyHostRedirect(request) {
  const url = new URL(request.url);

  if (!LEGACY_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }

  return new Response(null, {
    status: 301,
    headers: {
      Location: `${CANONICAL_ORIGIN}${url.pathname}${url.search}`,
      "Cache-Control": "public, max-age=3600",
    },
  });
}

// Cloudflare Pages hosts (production alias and PR previews) stay reachable for
// review but must not be indexed.
function withNonCanonicalHostHeaders(request, response) {
  const { hostname } = new URL(request.url);

  if (!hostname.toLowerCase().endsWith(NON_CANONICAL_HOST_SUFFIX)) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

module.exports = {
  CANONICAL_ORIGIN,
  legacyHostRedirect,
  withNonCanonicalHostHeaders,
};
