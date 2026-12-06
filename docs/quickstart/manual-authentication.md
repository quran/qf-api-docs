---
title: "Manual Authentication for Content APIs"
description: "Configure Quran Foundation Content API credentials, choose the right environment, and request an OAuth2 Client Credentials access token manually."
keywords:
  - "Quran Foundation OAuth2"
  - "client credentials"
  - "manual authentication"
  - "content scope"
  - "Python requests token request"
  - "Node fetch client credentials"
sidebar_label: "Manual Authentication"
displayed_sidebar: "APIsSidebar"
---

Use this page when you are not using the JS/TS SDK and need to request Content API tokens manually from your backend.

:::tip What this page covers
Credentials, environment URLs, the exact token request, a sample token response, and the server-only rule for Content APIs.
:::

## Credentials and Environment Variables

These manual examples use the following environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `QF_CLIENT_ID` | Yes | Your Quran Foundation client ID. |
| `QF_CLIENT_SECRET` | Yes | Your Quran Foundation client secret. Store it on the server only. |
| `QF_ENV` | No | `prelive` or `production`. Default to `prelive` for development and testing. |

If your project already uses `QURAN_CLIENT_ID` and `QURAN_CLIENT_SECRET`, that is fine. Keep one naming scheme consistent throughout your codebase.

## Environment URLs

| Environment | Auth URL | API base URL |
| --- | --- | --- |
| `prelive` | `https://prelive-oauth2.quran.foundation` | `https://apis-prelive.quran.foundation` |
| `production` | `https://oauth2.quran.foundation` | `https://apis.quran.foundation` |

The token is environment-specific. A prelive token will not work against production APIs, and a production token will not work against prelive APIs.

Developer Console grants default Production Content read permissions (granular Content scopes for new Backend/server apps) immediately with no manual approval wait, giving access to the full 114-surah dataset. Use `prelive` for safe testing and development (Surahs 1–2 only). Manual Quran Foundation approval is only required for additional Production permissions such as Search, Analytics events, App State, or User APIs that access user data.

## Token Request

Request the access token from your backend with OAuth2 Client Credentials.

:::note Which Content scope to request
Request the Content scopes listed in your app's approved permissions in [Developer Console](https://dev-console.quran.foundation/projects):

- **Credentials that hold `content`** keep requesting `scope=content`, with no change, whatever kind of app they belong to.
- A new **Backend/server app** with the Client Credentials grant receives, in place of `content`, the eight granular read scopes `content.quran.read`, `content.translations.read`, `content.tafsirs.read`, `content.audio.read`, `content.hadith.read`, `content.metadata.read`, `content.sync.read` and `content.answers.read` (where its default permissions included `content`). It also receives `content.reflections.read` only where its defaults already cover the public QuranReflect post and comment reads. It requests the scopes it calls, space-separated, for example `scope=content.quran.read` for `/chapters`; asking for `content` returns `invalid_scope`.
- A new **Backend/server app** without the Client Credentials grant gets no Content scope, like a frontend app. Add the grant, or call Content through a backend app that has it.
- A new **Frontend or mobile app** gets no Content scope. It calls your own backend, which holds a Backend/server app's credentials, for Content.

The examples below request `content.quran.read`, the scope `/chapters` needs. If your credentials hold `content`, send `scope=content` instead. See [granular content scopes](/docs/user_related_apis_versioned/scopes#granular-content-scopes).
:::

Request details:

- Method: `POST`
- URL: `{authBaseUrl}/oauth2/token`
- Auth: HTTP Basic with `client_id:client_secret`
- Content-Type: `application/x-www-form-urlencoded`
- Body: `grant_type=client_credentials&scope=content.quran.read` (or `scope=content` for credentials that hold `content`)

```bash
curl --request POST \
  --url https://prelive-oauth2.quran.foundation/oauth2/token \
  --user 'YOUR_CLIENT_ID:YOUR_CLIENT_SECRET' \
  --header 'Content-Type: application/x-www-form-urlencoded' \
  --data 'grant_type=client_credentials&scope=content.quran.read'
```

<details>
<summary><b>Expand for Python and Node.js token request examples</b></summary>

### Python Example (`requests`)

```python
import os

import requests
from requests.auth import HTTPBasicAuth

AUTH_BASE_BY_ENV = {
    "prelive": "https://prelive-oauth2.quran.foundation",
    "production": "https://oauth2.quran.foundation",
}

env = os.getenv("QF_ENV", "prelive")
if env not in AUTH_BASE_BY_ENV:
    raise ValueError(
        f"Invalid QF_ENV value: {env!r}. Expected 'prelive' or 'production'."
    )

AUTH_BASE_URL = AUTH_BASE_BY_ENV[env]

response = requests.post(
    f"{AUTH_BASE_URL}/oauth2/token",
    auth=HTTPBasicAuth(
        os.environ["QF_CLIENT_ID"],
        os.environ["QF_CLIENT_SECRET"],
    ),
    headers={"Content-Type": "application/x-www-form-urlencoded"},
    data={
        "grant_type": "client_credentials",
        "scope": "content.quran.read",
    },
    timeout=30,
)
response.raise_for_status()

token = response.json()
access_token = token["access_token"]
expires_in = token["expires_in"]
```

### Node.js Example (`fetch`)

This example assumes Node 18+ or another runtime with a global `fetch` implementation.

```js
async function getToken() {
  const authBaseByEnv = {
    production: "https://oauth2.quran.foundation",
    prelive: "https://prelive-oauth2.quran.foundation",
  };
  const env = process.env.QF_ENV ?? "prelive";
  if (!(env in authBaseByEnv)) {
    throw new Error("QF_ENV must be 'prelive' or 'production'");
  }

  const authBaseUrl = authBaseByEnv[env];

  const basicAuth = Buffer.from(
    `${process.env.QF_CLIENT_ID}:${process.env.QF_CLIENT_SECRET}`,
  ).toString("base64");

  const response = await fetch(`${authBaseUrl}/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "content.quran.read",
    }),
  });

  if (!response.ok) {
    throw new Error(`Token request failed: ${response.status}`);
  }

  return response.json();
}

getToken()
  .then(({ expires_in }) => {
    console.log("Fetched token that expires in", expires_in, "seconds");
  })
  .catch((error) => {
    console.error("Token request failed:", error);
  });
```

</details>

### Troubleshooting: HTTP 403 with `error code: 1010`

If the token request returns HTTP 403 with a plain-text (non-JSON) body of `error code: 1010`, your client's default `User-Agent` header is being blocked. Python's built-in `urllib` default (`Python-urllib/3.x`) is blocked. Set your own `User-Agent` header (for example `MyApp/1.0`), or use `requests`, `httpx`, or `curl`.

```python
import base64
import os
import urllib.parse
import urllib.request

credentials = base64.b64encode(
    f"{os.environ['QF_CLIENT_ID']}:{os.environ['QF_CLIENT_SECRET']}".encode()
).decode()

request = urllib.request.Request(
    "https://prelive-oauth2.quran.foundation/oauth2/token",
    data=urllib.parse.urlencode(
        {"grant_type": "client_credentials", "scope": "content.quran.read"}
    ).encode(),
    headers={
        "Authorization": f"Basic {credentials}",
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "MyApp/1.0",
    },
    method="POST",
)
with urllib.request.urlopen(request, timeout=30) as response:
    print(response.status)
```

### Sample Token Response

```json
{
  "access_token": "YOUR_ACCESS_TOKEN",
  "token_type": "bearer",
  "expires_in": 3600,
  "scope": "content.quran.read"
}
```

Track `access_token` and `expires_in`. Client Credentials does not return a refresh token for this quickstart flow.

If the token endpoint returns `invalid_scope` (HTTP 400), you asked for a scope your client is not approved for. A new Backend/server app holds granular Content scopes instead of `content` and must request those scopes; credentials that hold `content` request `content`.

## Server-Only Rule

Do not call the token endpoint from browser or mobile code. The request requires `client_secret`, and exposing that secret breaks the security model of the integration.

Recommended pattern:

1. Request the token on your backend.
2. Cache it in memory or your server-side cache.
3. Use the token when your backend calls the Content APIs.
4. Return only the API data your frontend needs.

## AI Handoff Prompt

Use this prompt when you want an AI coding tool to implement manual token retrieval on your backend:

<details>
<summary><b>Expand AI handoff prompt</b></summary>

```text
Implement Quran Foundation Content API token retrieval on the backend.

Requirements
- Read QF_CLIENT_ID, QF_CLIENT_SECRET, and QF_ENV from environment variables.
- Use prelive -> https://prelive-oauth2.quran.foundation and production -> https://oauth2.quran.foundation.
- Request POST /oauth2/token with HTTP Basic auth, grant_type=client_credentials, and the Content scopes the client's approved permissions list, space-separated. A new Backend/server app holds granular Content scopes (for example content.quran.read for /chapters); credentials that hold content request scope=content.
- Return access_token and expires_in from the token response.
- Do not expose client_secret to browser or mobile code.

Documentation to follow
- Manual authentication: https://api-docs.quran.foundation/docs/quickstart/manual-authentication
- Token management: https://api-docs.quran.foundation/docs/quickstart/token-management
```

</details>

## Signing Users In: Account Chooser

This page covers app tokens for Content APIs. If your app also signs users in with Quran ID (Authorization Code with PKCE), add `qid_select_account=1` to the authorization URL for a "Switch account" or "Sign in with a different account" button:

```text
https://prelive-oauth2.quran.foundation/oauth2/auth?client_id=YOUR_CLIENT_ID&redirect_uri=https%3A%2F%2Fyour-app.com%2Fcallback&response_type=code&scope=openid%20offline_access%20user&state=RANDOM_STATE&nonce=RANDOM_NONCE&code_challenge=PKCE_CHALLENGE&code_challenge_method=S256&qid_select_account=1
```

In production, use `https://oauth2.quran.foundation` (see [Environment URLs](#environment-urls)). A user who is already signed in to Quran ID then sees an account chooser: **Continue** keeps the current account, and **Use another account** signs in a different one. `prompt=select_account` is not supported, and `prompt=login` overrides the chooser by always showing the sign-in form. See [Let users sign in with a different account](/docs/tutorials/oidc/getting-started-with-oauth2#sign-in-with-a-different-account).

## Continue the Manual Flow

- [Token management](/docs/quickstart/token-management) for caching, early re-requesting, and 401 retry behavior.
- [First API call](/docs/quickstart/first-api-call) for the required headers and the first `GET /chapters` request.
- [Migration guide](/docs/quickstart/migration) if you are migrating off the deprecated unauthenticated `api.quran.com` or `api.qurancdn.com` endpoints.
