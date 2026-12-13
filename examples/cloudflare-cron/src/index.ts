import { fromMicros, GoogleAdsClient } from "google-ads-edge";

export interface Env {
  GOOGLE_ADS_CLIENT_ID: string;
  GOOGLE_ADS_CLIENT_SECRET: string;
  GOOGLE_ADS_REFRESH_TOKEN: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_CUSTOMER_ID: string;
  GOOGLE_ADS_LOGIN_CUSTOMER_ID?: string;
}

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const client = new GoogleAdsClient({
      clientId: env.GOOGLE_ADS_CLIENT_ID,
      clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
      refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN,
      ...(env.GOOGLE_ADS_DEVELOPER_TOKEN ? { developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN } : {}),
      loginCustomerId: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || undefined,
    });

    const rows = await client.customer(env.GOOGLE_ADS_CUSTOMER_ID).search(`
      SELECT customer.currency_code, metrics.cost_micros
      FROM customer
      WHERE segments.date DURING YESTERDAY
    `);

    for (const row of rows) {
      console.log(`Yesterday's spend: ${fromMicros(row.metrics.costMicros)} ${row.customer.currencyCode}`);
    }
  },
};
