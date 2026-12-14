const CANONICAL_ORIGIN = "https://api-docs.quran.foundation";
const LEGACY_HOSTS = new Set(["api-docs.quran.com"]);
const NON_CANONICAL_HOST_SUFFIX = ".pages.dev";

const REDIRECT_METHODS = new Set(["GET", "HEAD"]);

// Legacy docs hosts serve the same build; send them to the canonical host,
// keeping the path and query so old links land on the same page.
// Only GET/HEAD redirect: CORS preflights (OPTIONS) cannot follow redirects,
// so other methods keep being served as before. The redirect itself carries
// Access-Control-Allow-Origin so cross-origin fetches of the CORS-enabled
// files in static/_headers can follow it.
function legacyHostRedirect(request) {
  const url = new URL(request.url);

  if (
    !LEGACY_HOSTS.has(url.hostname.toLowerCase()) ||
    !REDIRECT_METHODS.has(request.method)
  ) {
    return null;
  }

  return new Response(null, {
    status: 301,
    headers: {
      Location: `${CANONICAL_ORIGIN}${url.pathname}${url.search}`,
      "Access-Control-Allow-Origin": "*",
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
