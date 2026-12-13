import { fromMicros, GoogleAdsClient } from "npm:google-ads-edge";

const requiredEnv = [
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_REFRESH_TOKEN",
  "GOOGLE_ADS_CUSTOMER_ID",
] as const;

const missing = requiredEnv.filter((name) => !Deno.env.get(name));
if (missing.length > 0) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

const developerToken = Deno.env.get("GOOGLE_ADS_DEVELOPER_TOKEN");
const client = new GoogleAdsClient({
  clientId: Deno.env.get("GOOGLE_ADS_CLIENT_ID")!,
  clientSecret: Deno.env.get("GOOGLE_ADS_CLIENT_SECRET")!,
  refreshToken: Deno.env.get("GOOGLE_ADS_REFRESH_TOKEN")!,
  ...(developerToken ? { developerToken } : {}),
  loginCustomerId: Deno.env.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID") || undefined,
});

Deno.cron("daily spend", "0 6 * * *", async () => {
  const rows = await client.customer(Deno.env.get("GOOGLE_ADS_CUSTOMER_ID")!)
    .search(`
      SELECT customer.currency_code, metrics.cost_micros
      FROM customer
      WHERE segments.date DURING YESTERDAY
    `);

  for (const row of rows) {
    console.log(
      `Yesterday's spend: ${fromMicros(row.metrics.costMicros)} ${row.customer.currencyCode}`,
    );
  }
});
