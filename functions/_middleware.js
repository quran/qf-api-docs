import hostPolicy from "../src/host-policy-runtime.cjs";
import runtime from "../src/markdown-negotiation-runtime.cjs";

const { legacyHostRedirect, withNonCanonicalHostHeaders } = hostPolicy;
const { negotiateMarkdownResponse } = runtime;

export async function onRequest(context) {
  const { env, next, request } = context;

  const redirect = legacyHostRedirect(request);
  if (redirect) {
    return redirect;
  }

  const response = await next();
  const negotiated = await negotiateMarkdownResponse({
    assetsFetch: env.ASSETS.fetch.bind(env.ASSETS),
    request,
    response,
  });

  return withNonCanonicalHostHeaders(request, negotiated);
}
