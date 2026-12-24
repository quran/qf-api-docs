---
title: "Migrate from Deprecated api.quran.com / api.qurancdn.com to Quran Foundation Content APIs"
description: "Migrate off the deprecated unauthenticated api.quran.com and api.qurancdn.com endpoints to Quran Foundation Content APIs by switching base URLs and adding OAuth2 Client Credentials."
keywords:
  - "api.quran.com migration"
  - "api.qurancdn.com migration"
  - "api.quran.com deprecated"
  - "api.qurancdn.com deprecated"
  - "Quran Foundation Content APIs"
  - "OAuth2 migration"
  - "client credentials migration"
  - "Python requests migration example"
  - "Node fetch migration example"
sidebar_label: "Migration"
displayed_sidebar: "APIsSidebar"
---

:::caution Deprecated legacy endpoints
The unauthenticated legacy endpoints at `https://api.quran.com/api/v4/...` and `https://api.qurancdn.com/api/v4/...` are **deprecated** as of **2026-12-01** (`Deprecation: @1796083200`). They remain online during migration, with no sunset date announced yet. Create credentials in [Developer Console](https://dev-console.quran.foundation) and migrate to `https://apis.quran.foundation/content/api/v4/...` (or `https://apis-prelive.quran.foundation/content/api/v4/...` for testing), or use the official SDKs (`@quranjs/api`, `quran-foundation-api`, or `npx @quranjs/create-app@latest`).
:::

Use this page if you previously called the **deprecated** unauthenticated API at `https://api.quran.com/api/v4/...` or `https://api.qurancdn.com/api/v4/...`.

:::tip What changes in this migration
The main changes are the base URL and authentication model. The endpoints, query parameters, and response shapes remain the same for the covered Content API routes.
:::

## What Changes

| Area | Deprecated legacy integration | Quran Foundation Content APIs |
| --- | --- | --- |
| Base URL | `https://api.quran.com/api/v4/...` or `https://api.qurancdn.com/api/v4/...` (deprecated) | `https://apis-prelive.quran.foundation/content/api/v4/...` or `https://apis.quran.foundation/content/api/v4/...` |
| Authentication | None | OAuth2 Client Credentials |
| Token endpoint | Not used | `{authBaseUrl}/oauth2/token` |
| Required headers | None | `x-auth-token`, `x-client-id` |

## Environment URLs

| Environment | Auth URL | API base URL |
| --- | --- | --- |
| Pre-Production | `https://prelive-oauth2.quran.foundation` | `https://apis-prelive.quran.foundation` |
| Production | `https://oauth2.quran.foundation` | `https://apis.quran.foundation` |

## Migration Checklist

1. Create a Backend/server app in [Developer Console](https://dev-console.quran.foundation/projects/new) and store the credentials on your backend. Default Production Content read permissions are granted immediately with no manual approval wait (full 114-surah dataset); pre-live is available for safe testing (Surahs 1–2 only). Manual Quran Foundation approval is only required for additional Production permissions such as Search, Analytics events, App State, or User APIs that access user data.
2. Replace the deprecated `api.quran.com` or `api.qurancdn.com` base URL with the correct Quran Foundation Content API base URL.
3. Add OAuth2 Client Credentials token retrieval with the Content scopes your app holds. A new Backend/server app holds [granular Content scopes](/docs/user_related_apis_versioned/scopes#granular-content-scopes) and requests the ones it calls (for example `content.quran.read`); existing credentials keep `content` and request `scope=content`.
4. Cache the token and re-request it before expiry.
5. Add `x-auth-token` and `x-client-id` to every Content API request.
6. Verify the migration with `GET /content/api/v4/chapters`.

## Before and After Example

Deprecated unauthenticated request (`api.quran.com` or `api.qurancdn.com`):

```bash
curl --request GET \
  --url https://api.quran.com/api/v4/chapters
```

Updated authenticated request (replace `{apiBaseUrl}` with your prelive or production Content API base URL):

```bash
curl --request GET \
  --url {apiBaseUrl}/content/api/v4/chapters \
  --header "x-auth-token: YOUR_ACCESS_TOKEN" \
  --header "x-client-id: YOUR_CLIENT_ID"
```

<details>
<summary><b>Expand for Python and Node.js migration examples</b></summary>

Python migration example:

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
```

Node.js migration example:

```js
async function fetchChapters() {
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
    throw new Error(`Migration check failed: ${response.status}`);
  }

  return response.json();
}
```

</details>

## Compatibility Notes

- Tokens are environment-specific. Do not use prelive tokens against production or the reverse.
- This quickstart flow does not use refresh tokens. Re-request the access token instead.
- A `403` usually points to missing permissions or the wrong scope. Request the granular Content scopes your client was approved for, or `scope=content` if your credentials hold `content`.
- Content API credentials belong to a Backend/server app. Do not move them into browser or mobile code during the migration: those apps call your backend for Content.
- A `401` usually means the token expired or was invalid. Re-request once and retry once.
- Use reciter ID `174` instead of `97` for Yasser ad-Dussary. Apps that saved the `97` audio must download it again, because the `174` timings do not match those files.

## AI Handoff Prompt

Use this prompt when you want an AI coding tool to migrate a deprecated `api.quran.com` or `api.qurancdn.com` integration:

<details>
<summary><b>Expand AI handoff prompt</b></summary>

```text
Migrate an existing deprecated api.quran.com or api.qurancdn.com Content API integration to Quran Foundation Content APIs.

Requirements
- Replace the deprecated api.quran.com or api.qurancdn.com base URL with https://apis-prelive.quran.foundation (testing) or https://apis.quran.foundation (production).
- Add backend-only OAuth2 Client Credentials token retrieval with the Content scopes the client's approved permissions list, space-separated. A new Backend/server app holds granular Content scopes (for example content.quran.read content.translations.read content.audio.read); credentials that hold content request scope=content.
- Add x-auth-token and x-client-id to every Content API request.
- Preserve existing endpoint paths, query parameters, and response handling where the API contract is unchanged.
- Verify the migration with GET /content/api/v4/chapters.

Documentation to follow
- Migration guide: https://api-docs.quran.foundation/docs/quickstart/migration
- Manual authentication: https://api-docs.quran.foundation/docs/quickstart/manual-authentication
- First API call: https://api-docs.quran.foundation/docs/quickstart/first-api-call
```

</details>

## Related Docs

- [Manual authentication](/docs/quickstart/manual-authentication) for credentials and token requests.
- [Token management](/docs/quickstart/token-management) for cache and retry behavior.
- [First API call](/docs/quickstart/first-api-call) for the verification request.
