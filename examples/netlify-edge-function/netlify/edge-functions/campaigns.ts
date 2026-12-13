// Netlify Edge Functions run on Deno and provide a global `Netlify` object.
// Declared here so `deno check` knows about it.
declare const Netlify: { env: { get(key: string): string | undefined } };

// From a local checkout before the first npm publish, run `npm run build` and
// point this import at the built dist/index.js instead.
import {
  GoogleAdsApiError,
  GoogleAdsAuthError,
  GoogleAdsClient,
} from "npm:google-ads-edge";

const requiredEnv = [
  "GOOGLE_ADS_CLIENT_ID",
  "GOOGLE_ADS_CLIENT_SECRET",
  "GOOGLE_ADS_REFRESH_TOKEN",
  "GOOGLE_ADS_DEVELOPER_TOKEN",
  "GOOGLE_ADS_CUSTOMER_ID",
] as const;

export default async (_request: Request): Promise<Response> => {
  const missing = requiredEnv.filter((name) => !Netlify.env.get(name));
  if (missing.length > 0) {
    return Response.json(
      { error: `Missing environment variables: ${missing.join(", ")}` },
      { status: 500 },
    );
  }

  const client = new GoogleAdsClient({
    clientId: Netlify.env.get("GOOGLE_ADS_CLIENT_ID")!,
    clientSecret: Netlify.env.get("GOOGLE_ADS_CLIENT_SECRET")!,
    refreshToken: Netlify.env.get("GOOGLE_ADS_REFRESH_TOKEN")!,
    developerToken: Netlify.env.get("GOOGLE_ADS_DEVELOPER_TOKEN")!,
    // Optional manager account to act through.
    loginCustomerId: Netlify.env.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID") ||
      undefined,
  });

  try {
    const rows = await client
      .customer(Netlify.env.get("GOOGLE_ADS_CUSTOMER_ID")!)
      .search(`
        SELECT campaign.id, campaign.name, metrics.cost_micros, metrics.clicks
        FROM campaign
        WHERE campaign.status = 'ENABLED' AND segments.date DURING LAST_7_DAYS
      `);
    return Response.json(rows);
  } catch (e) {
    if (e instanceof GoogleAdsAuthError) {
      return Response.json(
        { error: `OAuth refresh failed: ${e.error}` },
        { status: 401 },
      );
    }
    if (e instanceof GoogleAdsApiError) {
      return Response.json(
        { error: e.message, apiStatus: e.apiStatus, requestId: e.requestId },
        { status: 502 },
      );
    }
    throw e;
  }
};

export const config = { path: "/campaigns" };
