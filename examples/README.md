# Examples

These examples show how to use `google-ads-edge` with different runtimes.

| Folder | Runtime | What it does |
| --- | --- | --- |
| [bun](./bun/) | Bun | Streams enabled campaigns and logs their names. |
| [cloudflare-worker](./cloudflare-worker/) | Cloudflare Workers | Returns enabled campaigns' spend and clicks for the last 7 days as JSON. |
| [cloudflare-cron](./cloudflare-cron/) | Cloudflare Workers | Logs yesterday's account spend on a daily cron schedule. |
| [hono](./hono/) | Hono on Cloudflare Workers | Returns enabled campaigns as JSON from a customer-specific route. |
| [deno](./deno/) | Deno | Prints enabled campaigns' spend and clicks for the last 7 days. |
| [deno-cron](./deno-cron/) | Deno Deploy | Logs yesterday's account spend on a daily cron schedule. |
| [supabase-edge-function](./supabase-edge-function/) | Supabase Edge Functions | Returns enabled campaigns' spend and clicks for the last 7 days as JSON. |
| [netlify-edge-function](./netlify-edge-function/) | Netlify Edge Functions | Returns enabled campaigns' spend and clicks for the last 7 days as JSON from `/campaigns`. |
| [nextjs-edge-route](./nextjs-edge-route/) | Next.js Edge Runtime | Returns the campaign count and month-to-date spend from a route handler. |
