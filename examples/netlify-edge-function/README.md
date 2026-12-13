# Netlify Edge Function

[`netlify/edge-functions/campaigns.ts`](netlify/edge-functions/campaigns.ts) serves `GET /campaigns`. It runs a GAQL `search` for enabled campaigns' spend and clicks over the last 7 days and returns the rows as JSON.

Netlify Edge Functions run on Deno, so the function imports the library as `npm:google-ads-edge` and reads credentials with `Netlify.env.get`.

## Setup

Copy this folder's `netlify/` directory into your site, then set these environment variables in the Netlify UI or with `netlify env:set`:

- `GOOGLE_ADS_CLIENT_ID`
- `GOOGLE_ADS_CLIENT_SECRET`
- `GOOGLE_ADS_REFRESH_TOKEN`
- `GOOGLE_ADS_DEVELOPER_TOKEN` (optional; Google retired developer tokens on 9 September 2026)
- `GOOGLE_ADS_CUSTOMER_ID`
- `GOOGLE_ADS_LOGIN_CUSTOMER_ID` (optional, for a manager account)

Run it locally with `netlify dev` and open `http://localhost:8888/campaigns`, or deploy with `netlify deploy`.

## Type-check

```bash
DENO_NO_PACKAGE_JSON=1 deno check examples/netlify-edge-function/netlify/edge-functions/campaigns.ts
```
