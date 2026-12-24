---
title: "Rate Limits"
description: "How many requests you can send to the Quran Foundation APIs, what counts toward the limit, what a 429 looks like, and how to wait, retry, and stay under the limit."
keywords:
  - "rate limit"
  - "429 Too Many Requests"
  - "Retry-After"
  - "requests per minute"
  - "rate_limit_exceeded"
sidebar_label: "Rate Limits"
displayed_sidebar: "APIsSidebar"
---

Our production APIs limit how many requests they accept from one IP address.

**Stay below 300 requests per minute from each IP address, across all our APIs together, and spread them evenly.**

More requests may sometimes get through. Do not rely on that: 300 per minute is the only number to plan for. We may change the limit, and this page will show the current one.

## What Is Counted

- **Your IP address, not your client ID or your users.** If your app calls us from a backend, all its users share one limit, because every request comes from the same address. Servers behind one outgoing address share the limit too. If your hosting provider sends traffic from an address shared with other customers, their requests to us also count.
- **Every request, including refused ones.** If you retry right away, you stay over the limit.
- **A burst counts for up to 2 minutes.** For example, if you send 250 requests at the start of every minute, some can be refused, even though 250 is below 300. Send them at an even pace instead.

A few endpoints also have their own limit. Their reference pages describe it.

## What a Refused Request Looks Like

You get HTTP status `429 Too Many Requests` and a JSON body like this:

```json
{
  "message": "Too many requests, please try again later",
  "type": "rate_limit_exceeded",
  "success": false
}
```

Check the HTTP status, not the message text. Most `429` responses have no `Retry-After` header today, so your code must work without it.

## What to Do After a 429

1. **Pause all requests from that IP address,** not only the one that was refused.
2. **Wait.** If the response has a `Retry-After` header, wait that many seconds. If it does not, wait 2 minutes.
3. **Start again slowly,** below the limit.
4. **If you are refused again, double the wait each time.** Add a small random delay so that your servers do not all start again at the same moment. After a few attempts, stop and report the error.

## How to Stay Under the Limit

- **Cache responses** on your backend and reuse them for all your users. The [Developer Terms](/legal/developer-terms) say how long you may keep content.
- **Ask for more in each request.** Get verses by chapter, page, or juz with `per_page=50`, and add `translations`, `tafsirs`, or `audio` to the same request. Do not send one request per verse.
- **Use [Content Sync](/docs/tutorials/content-sync/getting-started)** for offline copies and large amounts of content.
- **Spread out background jobs.** Send requests at a steady pace, for example 4 per second, through one queue for each IP address.
