---
id: index
title: "📢 API Updates"
sidebar_label: Updates
displayed_sidebar: APIsSidebar
---

# 📢 Recent API Updates

## Upcoming QuranReflect reactions

These changes to the QuranReflect post APIs are not available on Production or Pre-live yet.

- **Post reads** will return `reactionsCount`, `reactions` and `myReaction`. `reactions` lists only the types that have at least one reaction. `likesCount` stays and equals `reactionsCount`. `myReaction` is `null` for app credentials, and `isLiked` will be returned only for user tokens.
- **`GET /quran-reflect/v1/posts/reaction-types`** will return the six types in the order to show them: `reaction1` Moved (default), `reaction2` Grateful, `reaction3` Amazed, `reaction4` Thinking, `reaction5` Responding and `reaction6` Praying.
- **`POST /quran-reflect/v1/posts/{id}/reactions`** is already available and does not change. It needs a user token with `post.like`, and sending the same reaction again removes it. Once `myReaction` is available, read it before you retry a request that timed out.
- **`GET /quran-reflect/v1/posts/{id}/reactions`** will require a user token and return at most 20 people per page.

## 2026-12-21: Rate Limit on Production APIs

Our production APIs now refuse requests above a rate limit with HTTP `429 Too Many Requests`. Stay below 300 requests per minute from each IP address, across all our APIs together, and spread them evenly. A backend shares this limit across all its users. See [Rate Limits](/docs/quickstart/rate-limits) for what is counted, how to retry, and how to stay under the limit.

## 2026-12-01 — Deprecation of Legacy Unauthenticated APIs

The legacy unauthenticated endpoints at `https://api.quran.com/api/v4/...` and `https://api.qurancdn.com/api/v4/...` are **deprecated** as of **2026-12-01** (`Deprecation: @1796083200`) and emit RFC 9745 `Deprecation` and RFC 8288 `Link` headers. They remain online during migration, with no sunset date announced yet.

- **Migrate to Quran Foundation Content APIs:** `https://apis.quran.foundation/content/api/v4` (pre-live testing: `https://apis-prelive.quran.foundation/content/api/v4`).
- **Create credentials:** Request and manage OAuth2 Client Credentials in [Developer Console](https://dev-console.quran.foundation).
- **Use official SDKs & starter:** `@quranjs/api` (JS/TS), `quran-foundation-api` (Python), or scaffold a new app with `npx @quranjs/create-app@latest`.
- **Follow the step-by-step guide:** Read the [Legacy API Migration Guide](/docs/quickstart/migration).

## Previous Updates

We would like to inform our developers of the following changes made to the API:

1. **Clear Quran Translation Removed**
2. **Russian Word-for-Word Translation Removed**

These resources have been **removed at the request of their respective copyright holders**. We respect the rights of all publishers and are committed to complying with intellectual property requirements.

We understand that this may impact some applications and ongoing projects. We sincerely **apologize for any inconvenience** this may cause. If you're looking for alternative translations or need help adjusting your integration, please don’t hesitate to reach out to us at **[developers@quran.com](mailto:developers@quran.com)**.

We appreciate your continued support and understanding.
— *Quran Foundation Team*
