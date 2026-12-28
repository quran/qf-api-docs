---
title: "First Content API Call"
description: "Make your first authenticated Quran Foundation Content API request with the required headers, a backend proxy pattern, and a simple verification step."
keywords:
  - "first API call"
  - "x-auth-token"
  - "x-client-id"
  - "chapters endpoint"
  - "backend proxy"
  - "Python requests chapters example"
  - "Node fetch chapters example"
sidebar_label: "First API Call"
displayed_sidebar: "APIsSidebar"
---

Use this page to verify that your token retrieval and header injection are working correctly.

:::tip What this page covers
The required request headers, the first `GET /content/api/v4/chapters` call, a backend proxy pattern, and a simple success check.
:::

## Required Headers

Every authenticated Content API request must include both headers:

```http
x-auth-token: YOUR_ACCESS_TOKEN
x-client-id: YOUR_CLIENT_ID
```

## First Request: List Chapters

Use the chapters endpoint as your first verification call:

```bash
curl --request GET \
  --url https://apis-prelive.quran.foundation/content/api/v4/chapters \
  --header "x-auth-token: YOUR_ACCESS_TOKEN" \
  --header "x-client-id: YOUR_CLIENT_ID"
```

<details>
<summary><b>Expand for Python and Node.js request examples</b></summary>

### Python Example (`requests`)

```python
import os

import requests

API_BASE_BY_ENV = {
    "production": "https://apis.quran.foundation",
    "prelive": "https://apis-prelive.quran.foundation",
}
env = os.getenv("QF_ENV", "prelive")
if env not in API_BASE_BY_ENV:
    raise ValueError(
        f"Invalid QF_ENV value: {env!r}. Expected 'prelive' or 'production'."
    )

API_BASE_URL = API_BASE_BY_ENV[env]
access_token = "YOUR_ACCESS_TOKEN"  # Replace with your token helper or prior manual-auth step.

response = requests.get(
    f"{API_BASE_URL}/content/api/v4/chapters",
    headers={
        "x-auth-token": access_token,
        "x-client-id": os.environ["QF_CLIENT_ID"],
    },
    timeout=30,
)
response.raise_for_status()

data = response.json()
print(data["chapters"][0]["name_simple"])
```

This example uses `YOUR_ACCESS_TOKEN` as a placeholder. In production, reuse your token helper or cache from the [manual authentication](/docs/quickstart/manual-authentication) step instead of exporting one-off token environment variables.

### Node.js Example (`fetch`)

This example assumes Node 18+ or another runtime with a global `fetch` implementation.

```js
async function listChapters() {
  const apiBaseByEnv = {
    production: "https://apis.quran.foundation",
    prelive: "https://apis-prelive.quran.foundation",
  };
  const env = process.env.QF_ENV ?? "prelive";
  if (!(env in apiBaseByEnv)) {
    throw new Error("QF_ENV must be 'prelive' or 'production'");
  }

  const apiBaseUrl = apiBaseByEnv[env];

  const response = await fetch(`${apiBaseUrl}/content/api/v4/chapters`, {
    headers: {
      "x-auth-token": "YOUR_ACCESS_TOKEN",
      "x-client-id": process.env.QF_CLIENT_ID,
    },
  });

  if (!response.ok) {
    throw new Error(`Chapters request failed: ${response.status}`);
  }

  const data = await response.json();
  console.log(data.chapters[0].name_simple);
}
```

</details>

### Example Successful Response

```json
{
  "chapters": [
    {
      "id": 1,
      "name_simple": "Al-Fatihah",
      "verses_count": 7
    }
  ]
}
```

## Handle Errors

Check the HTTP status before trusting the response body. Content API error responses usually include a JSON body with `message`, `type`, and `success: false`; endpoint reference pages show the exact response shapes.

In your code, decide what to do from the HTTP status and the `type` field, for example `403` with `insufficient_scope`. Some errors also have a more specific code in `details.error.code`; use it when it is there. `message` is written for people and can change at any time, so never compare its text. If a response has no `type`, use the status alone.

| Status | What it usually means | What to do |
| --- | --- | --- |
| `400` or `422` | Missing headers, invalid query parameters, or validation failure | Fix the request before retrying. |
| `401` | The access token is missing, expired, or invalid | Clear the cached token, request a new Client Credentials token, and retry once. |
| `403` | Wrong client, wrong environment, or missing scope/permission | Confirm `x-client-id`, token environment, and that the token was requested with the [granular Content scope](/docs/user_related_apis_versioned/scopes#granular-content-scopes) this endpoint needs (a new Backend/server app, for example `content.quran.read` for `/chapters`) or with `scope=content` (credentials that hold `content`). `insufficient_scope` while your app holds the permission usually means the token was requested without that scope: add it to `scope` and request a new token. Do not retry in a loop. |
| `429` | Too many requests from your IP address | Pause all requests and wait for the time in `Retry-After`, or 2 minutes if that header is missing. Refused requests count too. See [Rate Limits](/docs/quickstart/rate-limits). |
| `500`, `502`, `503`, `504` | Temporary server or upstream failure | Retry with bounded backoff, then surface a temporary failure. |

:::note HTTP 403 with `error code: 1010`
A 403 with a plain-text body of `error code: 1010` means your client's default `User-Agent` is being blocked (Python's `urllib` default is). Set your own `User-Agent` header or use `requests`, `httpx`, or `curl`. See the [manual authentication troubleshooting note](/docs/quickstart/manual-authentication#troubleshooting-http-403-with-error-code-1010).
:::

Client Credentials does not use a `refresh_token`. When a Content API token expires, re-request a new token from `/oauth2/token`. See [token management](/docs/quickstart/token-management) for the full cache and retry-once pattern.

## Backend Proxy Pattern

Prefer exposing a backend route instead of letting the browser call the Content APIs directly.

```js
app.get("/chapters", async (req, res) => {
  try {
    const data = await callQfApi("/content/api/v4/chapters");
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch chapters" });
  }
});
```

Your frontend can then call your backend route without handling tokens:

```js
const response = await fetch("/chapters");
const data = await response.json();
```

## AI Handoff Prompt

Use this prompt when you want an AI coding tool to wire up the first authenticated Content API request:

<details>
<summary><b>Expand AI handoff prompt</b></summary>

```text
Implement the first authenticated Quran Foundation Content API call on the backend.

Requirements
- Call GET /content/api/v4/chapters against the correct prelive or production base URL.
- Send both required headers: x-auth-token and x-client-id.
- Reuse the existing backend token helper instead of requesting a new token for every request.
- Handle non-2xx responses safely:
  - 401: clear cached token, re-request a Client Credentials token, and retry once.
  - 403: check client credentials, environment, and that the token carries the granular Content scope the endpoint needs (new Backend/server apps) or content (credentials that hold content).
  - 429: pause all requests for the Retry-After time, or 2 minutes if that header is missing, then stay below 300 requests per minute from each IP address, evenly spread.
  - 5xx: retry only with bounded backoff.
  - 400/422: surface a request validation error instead of retrying blindly.
- Expose a backend route or service method that returns the chapters response without leaking credentials to the frontend.
- Verify success by checking that the response contains a chapters array.

Documentation to follow
- First API call: https://api-docs.quran.foundation/docs/quickstart/first-api-call
- Token management: https://api-docs.quran.foundation/docs/quickstart/token-management
- Rate limits: https://api-docs.quran.foundation/docs/quickstart/rate-limits
- Content API reference: https://api-docs.quran.foundation/docs/category/content-apis
```

</details>

## Verification Checklist

- The request returns JSON with a `chapters` array.
- Your backend sent both `x-auth-token` and `x-client-id`.
- No tokens or secrets appear in logs.
- If the token had expired, your client re-requested it once and retried once.

## Continue

- Review [token management](/docs/quickstart/token-management) if you still need to add caching or retry logic.
- Review the [Content API reference](/docs/category/content-apis) after the first call succeeds.
- Review the [migration guide](/docs/quickstart/migration) if you are upgrading an older integration.
