---
id: "index"
title: "Quran Foundation Content APIs OAuth2 Quickstart"
description: "Fastest way to call Quran Foundation Content APIs with OAuth2 Client Credentials, the official JS/TS SDK, or a minimal manual integration."
keywords:
  - "Quran Foundation Content APIs"
  - "Quran Foundation API quickstart"
  - "OAuth2 Client Credentials"
  - "content API v4"
  - "@quranjs/api"
  - "scope=content"
sidebar_label: "Content APIs Quickstart"
displayed_sidebar: "APIsSidebar"
---

Use this quickstart after choosing Content APIs from the [Developer Journey](/docs/developer-journey). It gets you to your first authenticated, read-only request for Quranic content such as chapters, verses, translations, and recitations without exposing credentials.

:::important Choose the right API and OAuth2 flow
| You need | API and flow | Where to start |
| --- | --- | --- |
| Quranic content from a backend | Content APIs with **Client Credentials** and your app's Content scopes | Continue with this quickstart. |
| A signed-in person's data, such as bookmarks or collections | User-related APIs with [Quran ID](/docs/quran-id) sign-in (**Authorization Code + PKCE**) | Follow the [User APIs Quickstart](/docs/tutorials/oidc/user-apis-quickstart). |

A browser or mobile app must not embed a Content API `client_secret`. If it needs Content API data, call your own backend, which holds the secret and makes the Content API request.
:::

:::note Which Content scope to request
Request the Content scopes listed in your app's approved permissions in [Developer Console](https://dev-console.quran.foundation/projects):

- **Credentials that hold `content`** keep requesting `scope=content`, with no change, whatever kind of app they belong to.
- A new **Backend/server app** with the Client Credentials grant receives, in place of `content`, the eight granular read scopes `content.quran.read`, `content.translations.read`, `content.tafsirs.read`, `content.audio.read`, `content.hadith.read`, `content.metadata.read`, `content.sync.read` and `content.answers.read` (where its default permissions included `content`). It also receives `content.reflections.read` only where its defaults already cover the public QuranReflect post and comment reads. It requests the scopes it calls, space-separated, for example `scope=content.quran.read` for `/chapters`; asking for `content` returns `invalid_scope`.
- A new **Backend/server app** without the Client Credentials grant gets no Content scope, like a frontend app. Add the grant, or call Content through a backend app that has it.
- A new **Frontend or mobile app** gets no Content scope. It calls your own backend, which holds a Backend/server app's credentials, for Content.

The token request examples below request three of these scopes. If your credentials hold `content`, send `scope=content` instead. See [granular content scopes](/docs/user_related_apis_versioned/scopes#granular-content-scopes).
:::

:::info Quick Summary
**Audience:** Backend teams, server-rendered apps, and web apps that proxy Content API calls through a server.

**Prerequisites:** A **Backend/server app** ([create one](#create-your-app) in Developer Console or from your terminal), its `client_id`, and its one-time `client_secret`. **Frontend or mobile app** clients cannot use this Client Credentials flow because they do not have a client secret. Every new app has both pre-live and production credentials immediately: use pre-live for safe testing (Surahs 1–2 only), and use your production credentials right away for default Content read permissions (the full 114-surah dataset, with no manual approval wait). Manual Quran Foundation approval is only required for additional Production permissions such as Search, Analytics events, App State, or User APIs that access user data.

**Recommended path:** Use the official JS/TS SDK for JavaScript or TypeScript backends, or scaffold a thin backend proxy with `npx @quranjs/create-app@latest my-quran-proxy --template proxy` (requires `@quranjs/create-app` 0.4.0 or later). Use raw HTTP for non-JS stacks or when you want to inspect the OAuth2 Client Credentials flow directly.

**Outcome:** A working `/chapters` request with the correct auth flow, headers, and environment URLs.
:::

:::note Prelive Content API limitation
The prelive environment is for testing and development only. Its Quran content dataset includes only Al-Fatihah (surah 1) and Al-Baqarah (surah 2). Test content requests using these surahs. For the complete 114-surah Quran dataset, use the production environment — default Production Content read permissions are granted immediately when you create a Backend/server app in Developer Console, with no manual approval wait.
:::

:::info Naming convention used in this quickstart
The manual examples in this section use `QF_CLIENT_ID`, `QF_CLIENT_SECRET`, and `QF_ENV` as the canonical environment variable names. If your project already uses `QURAN_CLIENT_ID` and `QURAN_CLIENT_SECRET`, keep one naming scheme consistently across your codebase.
:::

## Create Your App

Create your app in Developer Console or from your terminal. Either way, you get pre-live and production credentials. The examples below use the pre-live ones.

### In Developer Console

[Create your app](https://dev-console.quran.foundation/projects/new) in the browser, then copy its pre-live Client ID and Client Secret.

### From Your Terminal

With Node.js 18 or later, run these commands one at a time:

```bash
npx @quranjs/create-app@latest login
npx @quranjs/create-app@latest apps create
```

The first command opens your browser to sign in. The second asks for a name, asks you to accept the [Developer Terms](/legal/developer-terms), and saves your pre-live credentials in `.env` as `QF_CLIENT_ID`, `QF_CLIENT_SECRET`, and `QF_ENV`. Make sure `.gitignore` lists `.env`, and never commit that file.

This app reads Quran content and has no Quran ID sign-in. If you need sign-in or want production credentials saved instead, see [Starter With NPX](/docs/tutorials/oidc/starter-with-npx#cli-provisioning) before you run the second command: each run creates a new app and replaces the credentials in `.env`. That page also covers AI agents and CI.

### Get Your Production Credentials

Production has its own Client ID and Client Secret. Open your app in Developer Console, go to **Credentials**, and choose **Production**. Copy the Client ID. If the Client Secret is hidden, rotate it to get a new one, and replace the old one wherever you use it. Use both with the production [environment URLs](#environment-urls).

## Recommended Architecture

For Content APIs, the default and safest architecture is:

1. Store `client_id` and `client_secret` on your backend only.
2. Request an access token from `POST /oauth2/token` with `grant_type=client_credentials` and the Content scopes your app holds (see the note above).
3. Cache the `access_token` until it is close to expiry.
4. Send `x-auth-token` and `x-client-id` on every Content API request.
5. If the API returns `401`, re-request a token once and retry once.

This is an OAuth2 Client Credentials integration, so there is no `refresh_token`. When the token expires, request a new one from the same token endpoint.

## First SDK Request

If you are building a JavaScript or TypeScript backend, start with [`@quranjs/api`](https://github.com/quran/api-js). It gives you typed Content/Search clients and handles OAuth2 token retrieval, caching, early re-requesting, and the required headers.

```bash
npm install @quranjs/api
```

```ts
import { createServerClient } from "@quranjs/api/server";

const client = createServerClient({
  clientId: process.env.QF_CLIENT_ID!,
  clientSecret: process.env.QF_CLIENT_SECRET!,
  services: {
    gatewayUrl: "https://apis-prelive.quran.foundation",
    oauth2BaseUrl: "https://prelive-oauth2.quran.foundation",
  },
  // New Backend/server apps hold granular Content scopes. Remove this line
  // for credentials that hold `content`.
  contentScopeMode: "granular",
});

const chapters = await client.content.v4.chapters.list();
```

The example reads your credentials from environment variables. Node.js does not load `.env` by itself, so run your file with `node --env-file=.env` (Node.js 20.6 or later).

This example is for backend/server code because it uses `client_secret`, and it explicitly overrides the SDK's production defaults to point at pre-live for safe testing and development (Surahs 1–2 only). `contentScopeMode: "granular"` needs `@quranjs/api` 3.17.0 or later and makes each call request the granular scope it needs, which is what a new Backend/server app holds. Default Production Content read permissions are granted immediately with no manual approval wait — when you are ready for the full 114-surah dataset, switch the credentials, `gatewayUrl`, and `oauth2BaseUrl` to production together (or omit `services` to use the SDK's production defaults). Manual Quran Foundation approval is only required for additional Production permissions such as Search, Analytics events, App State, or User APIs that access user data.

| SDK entrypoint | Use it for | Credentials and flow |
| --- | --- | --- |
| [`@quranjs/api/server`](/docs/sdk/javascript/server-quickstart) | Backend Content API requests (and permitted server-side APIs) | Confidential client: `client_id` and server-only `client_secret`; Client Credentials for Content. |
| [`@quranjs/api/public`](/docs/sdk/javascript/public-quickstart) | Browser/mobile User APIs with a **Frontend or mobile app** | `clientType: "public"`: `client_id` and Authorization Code + PKCE; the public client can exchange the code. **Not** for Content APIs. |
| [`@quranjs/api/public`](/docs/sdk/javascript/full-stack) | Frontend User APIs with a **Backend/server app** | `clientType: "confidential-proxy"`: start login with PKCE in the frontend; exchange the code on the backend with `client_secret`. See the [full-stack quickstart](/docs/sdk/javascript/full-stack). |

For runtime configuration and endpoint-specific examples, continue with the [JavaScript SDK guide](/docs/sdk/javascript). If you want to create credentials from the terminal (`login`, `apps create`, `QF_CLI_TOKEN`) or scaffold a thin Content/audio HTTP proxy (`--template proxy`), see [Starter With NPX](/docs/tutorials/oidc/starter-with-npx).

## First Raw HTTP Request

If you are not using the SDK, the smallest successful manual flow is:

```bash
curl --request POST \
  --url https://prelive-oauth2.quran.foundation/oauth2/token \
  --user 'YOUR_CLIENT_ID:YOUR_CLIENT_SECRET' \
  --header 'Content-Type: application/x-www-form-urlencoded' \
  --data 'grant_type=client_credentials' \
  --data-urlencode 'scope=content.quran.read content.translations.read content.audio.read'
```

In `scope`, list every Content scope your app uses, separated by spaces, and only scopes your app holds: one it does not hold makes the token request fail with `invalid_scope`. If your credentials hold `content`, send `scope=content` instead.

Take the returned `access_token` and call the API with both required headers:

```bash
curl --request GET \
  --url https://apis-prelive.quran.foundation/content/api/v4/chapters \
  --header "x-auth-token: YOUR_ACCESS_TOKEN" \
  --header "x-client-id: YOUR_CLIENT_ID"
```

### Python and Node.js without the SDK

The same two-step flow is available as copyable, backend-only examples:

1. [Request a token in Python (`requests`) or Node.js (`fetch`)](/docs/quickstart/manual-authentication#token-request). Both examples use HTTP Basic authentication, a form-encoded body, and a status check before reading the token.
2. [Call `/chapters` in Python or Node.js](/docs/quickstart/first-api-call#first-request-list-chapters). Both examples send `x-auth-token` and `x-client-id` and check the response status.
3. [Add caching and a single 401 retry](/docs/quickstart/token-management) before using a manual integration in a long-running service. Do not request a token for every API call or print tokens to logs.

These examples default to pre-live and use `QF_CLIENT_ID`, `QF_CLIENT_SECRET`, and optionally `QF_ENV`. Keep the secret in backend environment configuration, never browser or mobile code.

## Quick Reference

| Item | Value |
| --- | --- |
| OAuth2 flow | `client_credentials` |
| Required scope | The Content scopes your app holds: granular scopes such as `content.quran.read` for a new Backend/server app, or `content` for credentials that already hold it (see the note above) |
| Token endpoint path | `/oauth2/token` |
| Access token lifetime | `3600` seconds |
| Required API headers | `x-auth-token`, `x-client-id` |
| Token renewal model | Re-request a new token before expiry |
| Refresh token | Not used in Client Credentials |

### Environment URLs

| Environment | Auth URL | API base URL |
| --- | --- | --- |
| Pre-Production | `https://prelive-oauth2.quran.foundation` | `https://apis-prelive.quran.foundation` |
| Production | `https://oauth2.quran.foundation` | `https://apis.quran.foundation` |

### Troubleshooting

Check the response status and the error body's `type`, not the text of `message`; do not blindly retry every failure. The [first API call guide](/docs/quickstart/first-api-call#handle-errors) has the full error table.

| Status | Check or action |
| --- | --- |
| `400` / `422` | Correct missing headers or invalid parameters; do not retry the same request unchanged. |
| `401` | Clear the cached token, obtain a new one, and retry **once**. |
| `403` | Check the client ID, matching environment, approved permissions, and that the token carries `content` or the granular Content scope the endpoint needs; do not loop. |
| `429` | Pause all requests and wait for the time in `Retry-After`, or 2 minutes if that header is missing. Refused requests count too. See [Rate Limits](/docs/quickstart/rate-limits). |
| `5xx` | Retry transient failures with bounded backoff, then surface the error. |

If token retrieval itself fails, check the Client Credentials request, credentials, and auth environment in [manual authentication](/docs/quickstart/manual-authentication#token-request).

### Integration Rules

- Keep `client_secret` on the server only.
- Cache tokens and re-request them shortly before expiry.
- Always include both `x-auth-token` and `x-client-id`.
- Do not mix pre-live and production credentials, hosts, or tokens.
- If you render Quranic text in a browser, add `<meta name="google" content="notranslate">` and mark Quranic text containers with `translate="no"`.

## Next Steps

- Explore the [Content API reference](/docs/category/content-apis) after your first successful call.
- Use the [JS/TS SDK docs](/docs/sdk/javascript) if you are building in JavaScript or TypeScript and want typed clients.
- Read [manual authentication](/docs/quickstart/manual-authentication), [token management](/docs/quickstart/token-management), and [first API call](/docs/quickstart/first-api-call) if you are using raw HTTP.
- Use the [migration guide](/docs/quickstart/migration) if you are migrating off the deprecated unauthenticated `https://api.quran.com/api/v4/...` or `https://api.qurancdn.com/api/v4/...` endpoints.

## Need Help?

Create and manage credentials, environments, and permission requests in [Developer Console](https://dev-console.quran.foundation/projects). If Developer Console cannot resolve the issue or you still need help, email [developers@quran.com](mailto:developers@quran.com).
