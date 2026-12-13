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

## Requirements

- Node.js `>=20` when using the Node.js runtime.
- Edge runtimes: Cloudflare Workers, Vercel Edge, Deno, and Bun.
- CI tests Node.js 20, 22, and 24, and runs an additional smoke test in `workerd`.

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
For a Hono-routed Worker, see [`examples/hono`](examples/hono).

Stream GAQL rows as a CSV download. Rows are pulled from Google only as fast as the client reads them, and the request stops if the download is cancelled:

```ts
import { GoogleAdsClient } from "google-ads-edge";

const csvCell = (value: unknown) => {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export default {
  async fetch(request: Request, env: Env) {
    const client = new GoogleAdsClient({
      clientId: env.GOOGLE_ADS_CLIENT_ID,
      clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
      refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN,
      developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN || undefined,
    });
    const rows = client.customer(env.GOOGLE_ADS_CUSTOMER_ID).searchStream(`
      SELECT campaign.name, metrics.cost_micros, metrics.clicks
      FROM campaign
      WHERE segments.date DURING LAST_7_DAYS
    `)[Symbol.asyncIterator]();
    const encoder = new TextEncoder();

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("campaign,cost_micros,clicks\r\n"));
      },
      async pull(controller) {
        const { value: row, done } = await rows.next();
        if (done) return controller.close();
        const cells = [row.campaign?.name, row.metrics?.costMicros, row.metrics?.clicks];
        controller.enqueue(encoder.encode(cells.map(csvCell).join(",") + "\r\n"));
      },
      async cancel() {
        await rows.return?.(undefined);
      },
    });

    return new Response(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="campaigns.csv"',
      },
    });
  },
};
```

For a scheduled daily Worker, see [`examples/cloudflare-cron`](examples/cloudflare-cron).

## Next.js (Edge route handler)

See [`examples/nextjs-edge-route`](examples/nextjs-edge-route/route.ts).

## Deno

See [`examples/deno/main.ts`](examples/deno/main.ts). It reads the `GOOGLE_ADS_*` credentials from `Deno.env`, runs a GAQL `search` for the last 7 days of campaign spend, and prints each row. Set the variables in your shell (`GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID`, plus optional `GOOGLE_ADS_LOGIN_CUSTOMER_ID` for a manager account), then run:

```bash
deno run --allow-net --allow-env examples/deno/main.ts
```

For Supabase Edge Functions, see [`examples/supabase-edge-function`](examples/supabase-edge-function).
For Netlify Edge Functions, see [`examples/netlify-edge-function`](examples/netlify-edge-function).
For a Deno Deploy cron that checks daily spend, see [`examples/deno-cron`](examples/deno-cron/main.ts).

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

Use `accessToken` when you manage tokens yourself, such as with a service account or your own token cache:

```ts
const client = new GoogleAdsClient({
  accessToken: async () => getTokenFromMyCache(),
});
```

### `client.customer(customerId, { loginCustomerId? })`

- `search(query, { returnTotalResultsCount?, validateOnly? })` returns all rows, following page tokens.
- `searchPages(query, options)` yields one page at a time (`{ results, nextPageToken, totalResultsCount }`).
- `searchStream(query)` yields rows as the stream arrives. Breaking out of the loop cancels the request.
- `mutate(mutateOperations, { partialFailure?, validateOnly?, responseContentType? })` calls `GoogleAdsService.Mutate`.

For a table that displays one page at a time, keep the `searchPages` iterator and call `next()` when the user requests another page:

```ts
const pages = customer.searchPages(`
  SELECT campaign.id, campaign.name
  FROM campaign
  ORDER BY campaign.id
`);

async function showNextPage() {
  const { value: page, done } = await pages.next();
  if (done) {
    nextButton.disabled = true;
    return;
  }
  renderTable(page.results);
  nextButton.disabled = !page.nextPageToken;
}

nextButton.addEventListener("click", showNextPage);
await showNextPage();
```

`searchPages` fetches a page when the iterator advances, so the button loads the next page without collecting all rows first. Use `search` to get all rows in one array, or `searchStream` to process rows one by one as they arrive.

Validate a campaign budget update without applying it. Replace the resource-name placeholders with an existing campaign budget:

```ts
import { toMicros } from "google-ads-edge";

await customer.mutate(
  [
    {
      campaignBudgetOperation: {
        update: {
          resourceName: "customers/CUSTOMER_ID/campaignBudgets/BUDGET_ID",
          amountMicros: toMicros(25),
        },
        updateMask: "amountMicros",
      },
    },
  ],
  { validateOnly: true },
);
```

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

## Troubleshooting

### `GoogleAdsApiError` with `queryError: UNRECOGNIZED_FIELD`

A `GoogleAdsApiError` with an `errors` entry whose `errorCode.queryError` is `UNRECOGNIZED_FIELD` means a field name in the GAQL query is not recognized by the Google Ads API version in use. The client defaults to `v26`, so check that the field is available in that version. Use Google's [interactive Query Builder](https://developers.google.com/google-ads/api/fields/v26/overview_query_builder) to check field names.

### `GoogleAdsAuthError` with `invalid_grant`

An `invalid_grant` error during token refresh means Google no longer accepts the refresh token, commonly because it was revoked or expired. A common cause of expiration is an OAuth consent screen left in **Testing** status: refresh tokens expire after 7 days unless the app requests only basic identity scopes. See Google's [OAuth 2.0 documentation on refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration).

### `USER_PERMISSION_DENIED` through a manager account

When accessing a customer through a manager (MCC) account, omitting `login-customer-id` can return a `GoogleAdsApiError` with `apiStatus` `PERMISSION_DENIED` and an `errors` entry whose `errorCode.authorizationError` is `USER_PERMISSION_DENIED`. Set `loginCustomerId` to the manager account's customer ID in the `GoogleAdsClient` options or in `client.customer(customerId, { loginCustomerId })`.

### `DEVELOPER_TOKEN_NOT_APPROVED`

Test access works only with test accounts. Production accounts require Explorer, Basic, or Standard access. Google now manages Google Ads API access levels per Google Cloud project, and developer tokens were sunset on September 9, 2026. See [Google Ads API access levels](https://developers.google.com/google-ads/api/docs/access-levels).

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
