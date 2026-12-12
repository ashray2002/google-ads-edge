# google-ads-edge

[![npm version](https://img.shields.io/npm/v/google-ads-edge)](https://www.npmjs.com/package/google-ads-edge) [![CI status](https://github.com/ashray2002/google-ads-edge/actions/workflows/ci.yml/badge.svg)](https://github.com/ashray2002/google-ads-edge/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A small, zero-dependency Google Ads API client that runs where the official Node libraries can't: **Cloudflare Workers, Vercel Edge, Deno, Bun**, and Node 20+.

The popular Node clients (`google-ads-api`, `google-ads-node`) load gRPC, which needs Node's `http2` and `net` modules. Edge runtimes don't have them, so those clients fail on Workers ([Opteo/google-ads-api#513](https://github.com/Opteo/google-ads-api/issues/513)). `google-ads-edge` talks to the Google Ads **REST** API with `fetch` and Web streams only.

- GAQL `search` (follows page tokens) and `searchStream` (yields rows as they arrive)
- `mutate` and `listAccessibleCustomers`
- OAuth refresh-token flow with caching and a single in-flight refresh
- Clear errors: `GoogleAdsAuthError` for OAuth failures such as `invalid_grant`, and `GoogleAdsApiError` with the parsed `GoogleAdsFailure` errors, `requestId` and RPC status
- No dependencies; ESM; TypeScript types included

## Install

```bash
npm install google-ads-edge
# or straight from GitHub:
npm install github:ashray2002/google-ads-edge
```

## Quick start

```ts
import { GoogleAdsClient, fromMicros } from "google-ads-edge";

const client = new GoogleAdsClient({
  clientId: env.GOOGLE_ADS_CLIENT_ID,
  clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
  refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN,
  developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN, // sent when set
  loginCustomerId: env.GOOGLE_ADS_MCC_ID,          // optional manager account
});

const customer = client.customer("123-456-7890");

for await (const row of customer.searchStream(`
  SELECT campaign.name, metrics.cost_micros, metrics.clicks
  FROM campaign
  WHERE segments.date DURING LAST_7_DAYS
`)) {
  console.log(row.campaign.name, fromMicros(row.metrics.costMicros), row.metrics.clicks);
}
```

Rows come back exactly as the REST API sends them: **camelCase** keys (`costMicros`), and int64 values as **strings**. Use `fromMicros` for money.

## Cloudflare Workers

```ts
import { GoogleAdsClient } from "google-ads-edge";

export default {
  async fetch(request: Request, env: Env) {
    const client = new GoogleAdsClient({
      clientId: env.GOOGLE_ADS_CLIENT_ID,
      clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
      refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN,
      developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });
    const rows = await client.customer(env.GOOGLE_ADS_CUSTOMER_ID).search(
      "SELECT campaign.id, campaign.name FROM campaign WHERE campaign.status = 'ENABLED'",
    );
    return Response.json(rows);
  },
};
```

No `nodejs_compat` flag is needed. A complete example is in [`examples/cloudflare-worker`](examples/cloudflare-worker).

## Next.js (Edge route handler)

See [`examples/nextjs-edge-route`](examples/nextjs-edge-route/route.ts).

## Deno

See [`examples/deno/main.ts`](examples/deno/main.ts). It reads the `GOOGLE_ADS_*` credentials from `Deno.env`, runs a GAQL `search` for the last 7 days of campaign spend, and prints each row. Set the variables in your shell (`GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID`, plus optional `GOOGLE_ADS_LOGIN_CUSTOMER_ID` for a manager account), then run:

```bash
deno run --allow-net --allow-env examples/deno/main.ts
```

## Bun

See [`examples/bun`](examples/bun/index.ts). Run it with Bun 1.x:

```bash
bun run examples/bun/index.ts
```

## API

### `new GoogleAdsClient(options)`

| Option | Type | Notes |
| --- | --- | --- |
| `clientId`, `clientSecret`, `refreshToken` | string | OAuth refresh-token flow. |
| `accessToken` | string or `() => string \| Promise<string>` | Use instead of the three above, for service accounts or your own token cache. |
| `developerToken` | string | Sent as `developer-token` when set. |
| `loginCustomerId` | string or number | Manager account, sent as `login-customer-id`. Dashes are removed. |
| `apiVersion` | string | Defaults to `v26`. |
| `fetch` | function | Custom fetch, for tests or proxies. |

### `client.customer(customerId, { loginCustomerId? })`

- `search(query, { returnTotalResultsCount?, validateOnly? })` returns all rows, following page tokens.
- `searchPages(query, options)` yields one page at a time (`{ results, nextPageToken, totalResultsCount }`).
- `searchStream(query)` yields rows as the stream arrives. Breaking out of the loop cancels the request.
- `mutate(mutateOperations, { partialFailure?, validateOnly?, responseContentType? })` calls `GoogleAdsService.Mutate`.

### `client.listAccessibleCustomers()`

Returns resource names such as `customers/1234567890`.

### Errors

```ts
import { GoogleAdsApiError, GoogleAdsAuthError } from "google-ads-edge";

try {
  await customer.search(query);
} catch (e) {
  if (e instanceof GoogleAdsAuthError) {
    // e.error === "invalid_grant" → ask the user to reconnect
  } else if (e instanceof GoogleAdsApiError) {
    console.error(e.status, e.apiStatus, e.requestId, e.errors);
  }
}
```

## What this is not

- Not a replacement for every feature of `google-ads-api`. There are no generated protobuf types, report builders or per-service helpers. If you run on Node and need those, use [`google-ads-api`](https://github.com/Opteo/google-ads-api).
- Not affiliated with Google or Opteo.

## Testing

```bash
npm test                     # unit tests (Node test runner, mocked fetch)
npm install --no-save miniflare esbuild && node test/workerd-smoke.mjs  # runs inside workerd via Miniflare
```

## License

MIT
