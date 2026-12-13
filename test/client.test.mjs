import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GoogleAdsClient,
  GoogleAdsApiError,
  GoogleAdsAuthError,
  RefreshTokenProvider,
  parseJsonArrayStream,
  normalizeCustomerId,
  fromMicros,
  toMicros,
  DEFAULT_API_VERSION,
} from "../dist/index.js";

const enc = new TextEncoder();

/** A ReadableStream that delivers `text` cut into the given chunk sizes. */
function chunked(text, size = 7) {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < text.length; i += size) controller.enqueue(enc.encode(text.slice(i, i + size)));
      controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, wasCancelled: () => cancelled };
}

/** Records requests; answers each with the next responder. */
function mockFetch(...responders) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? safeJson(init.body) : undefined });
    const next = responders.shift();
    if (!next) throw new Error(`Unexpected request to ${url}`);
    return typeof next === "function" ? next(url, init) : next;
  };
  return { fetch, calls };
}

function safeJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tokenOk = () => json(200, { access_token: "tok-1", expires_in: 3599 });
const creds = { clientId: "cid", clientSecret: "secret", refreshToken: "refresh" };

test("refreshes the token once and caches it", async () => {
  const { fetch, calls } = mockFetch(tokenOk(), json(200, { results: [{ a: 1 }] }), json(200, { results: [{ a: 2 }] }));
  const client = new GoogleAdsClient({ ...creds, fetch });
  const customer = client.customer("123-456-7890");
  await customer.search("SELECT customer.id FROM customer");
  await customer.search("SELECT customer.id FROM customer");
  const tokenCalls = calls.filter((c) => c.url.includes("oauth2.googleapis.com"));
  assert.equal(tokenCalls.length, 1);
  assert.match(tokenCalls[0].init.body, /grant_type=refresh_token/);
  assert.match(tokenCalls[0].init.body, /refresh_token=refresh/);
});

test("concurrent callers share one in-flight refresh", async () => {
  let refreshes = 0;
  const fetch = async () => {
    refreshes++;
    await new Promise((r) => setTimeout(r, 10));
    return tokenOk();
  };
  const provider = new RefreshTokenProvider(creds, fetch);
  const tokens = await Promise.all([provider.getAccessToken(), provider.getAccessToken(), provider.getAccessToken()]);
  assert.deepEqual(tokens, ["tok-1", "tok-1", "tok-1"]);
  assert.equal(refreshes, 1);
});

test("refreshes again once the token is near expiry", async () => {
  let now = 1_000_000;
  let n = 0;
  const fetch = async () => json(200, { access_token: `tok-${++n}`, expires_in: 120 });
  const provider = new RefreshTokenProvider(creds, fetch, () => now);
  assert.equal(await provider.getAccessToken(), "tok-1");
  now += 30_000;
  assert.equal(await provider.getAccessToken(), "tok-1");
  now += 40_000; // within the 60 s margin of the 120 s expiry
  assert.equal(await provider.getAccessToken(), "tok-2");
});

test("a revoked refresh token surfaces as GoogleAdsAuthError, not a parser error", async () => {
  const { fetch } = mockFetch(json(400, { error: "invalid_grant", error_description: "Bad Request" }));
  const client = new GoogleAdsClient({ ...creds, fetch });
  const consume = async () => {
    for await (const _row of client.customer("1234567890").searchStream("SELECT customer.id FROM customer")) {
      // no rows expected
    }
  };
  await assert.rejects(consume, (err) => {
    assert.ok(err instanceof GoogleAdsAuthError);
    assert.equal(err.error, "invalid_grant");
    assert.equal(err.status, 400);
    return true;
  });
});

test("sends the expected URL and headers", async () => {
  const { fetch, calls } = mockFetch(json(200, { results: [] }));
  const client = new GoogleAdsClient({
    accessToken: "static-token",
    developerToken: "dev-token",
    loginCustomerId: "111-222-3333",
    fetch,
  });
  await client.customer("123-456-7890").search("SELECT campaign.id FROM campaign");
  const [call] = calls;
  assert.equal(call.url, `https://googleads.googleapis.com/${DEFAULT_API_VERSION}/customers/1234567890/googleAds:search`);
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.authorization, "Bearer static-token");
  assert.equal(call.init.headers["developer-token"], "dev-token");
  assert.equal(call.init.headers["login-customer-id"], "1112223333");
  assert.deepEqual(call.body, { query: "SELECT campaign.id FROM campaign" });
});

test("omits optional headers when not configured and honours apiVersion", async () => {
  const { fetch, calls } = mockFetch(json(200, { results: [] }));
  const client = new GoogleAdsClient({ accessToken: async () => "fn-token", apiVersion: "v99", fetch });
  await client.customer(1234567890).search("SELECT customer.id FROM customer");
  const [call] = calls;
  assert.match(call.url, /\/v99\//);
  assert.equal(call.init.headers.authorization, "Bearer fn-token");
  assert.equal("developer-token" in call.init.headers, false);
  assert.equal("login-customer-id" in call.init.headers, false);
});

test("search follows nextPageToken and returns every row", async () => {
  const { fetch, calls } = mockFetch(
    json(200, { results: [{ id: 1 }, { id: 2 }], nextPageToken: "p2" }),
    json(200, { results: [{ id: 3 }], nextPageToken: "" }),
  );
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  const rows = await client.customer("1234567890").search("SELECT campaign.id FROM campaign");
  assert.deepEqual(rows, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.equal(calls[1].body.pageToken, "p2");
  assert.equal("pageToken" in calls[0].body, false);
});

test("searchStream yields rows split across awkward chunk boundaries", async () => {
  const body = JSON.stringify([
    { results: [{ campaign: { name: 'a}b"{c' } }, { campaign: { name: "x\\\"y]" } }], fieldMask: "campaign.name" },
    { results: [{ campaign: { name: "last" } }] },
  ]);
  for (const size of [1, 3, 7, 64]) {
    const { stream } = chunked(body, size);
    const { fetch } = mockFetch(new Response(stream, { status: 200 }));
    const client = new GoogleAdsClient({ accessToken: "t", fetch });
    const names = [];
    for await (const row of client.customer("1234567890").searchStream("SELECT campaign.name FROM campaign")) {
      names.push(row.campaign.name);
    }
    assert.deepEqual(names, ['a}b"{c', 'x\\"y]', "last"], `chunk size ${size}`);
  }
});

test("searchStream turns an HTTP error with a GoogleAdsFailure into GoogleAdsApiError", async () => {
  const body = [
    {
      error: {
        code: 400,
        message: "Request contains an invalid argument.",
        status: "INVALID_ARGUMENT",
        details: [
          {
            "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
            errors: [{ errorCode: { queryError: "UNRECOGNIZED_FIELD" }, message: "Unrecognized field in the query: 'campaign.bogus'." }],
            requestId: "req-123",
          },
        ],
      },
    },
  ];
  const { fetch } = mockFetch(json(400, body));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  const consume = async () => {
    for await (const _ of client.customer("1234567890").searchStream("SELECT campaign.bogus FROM campaign")) {
      // none
    }
  };
  await assert.rejects(consume, (err) => {
    assert.ok(err instanceof GoogleAdsApiError);
    assert.equal(err.status, 400);
    assert.equal(err.apiStatus, "INVALID_ARGUMENT");
    assert.equal(err.requestId, "req-123");
    assert.equal(err.errors[0].errorCode.queryError, "UNRECOGNIZED_FIELD");
    assert.match(err.message, /campaign\.bogus/);
    return true;
  });
});

test("an error object inside a 200 stream is thrown after earlier rows", async () => {
  const body = JSON.stringify([
    { results: [{ id: 1 }] },
    { error: { code: 429, message: "Resource has been exhausted", status: "RESOURCE_EXHAUSTED" } },
  ]);
  const { stream } = chunked(body);
  const { fetch } = mockFetch(new Response(stream, { status: 200 }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  const seen = [];
  await assert.rejects(
    async () => {
      for await (const row of client.customer("1234567890").searchStream("q")) seen.push(row.id);
    },
    (err) => err instanceof GoogleAdsApiError && err.apiStatus === "RESOURCE_EXHAUSTED",
  );
  assert.deepEqual(seen, [1]);
});

test("keeps the message of errors that are not GoogleAdsFailures (SERVICE_DISABLED)", async () => {
  const errorInfo = { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED", domain: "googleapis.com" };
  const { fetch } = mockFetch(
    json(403, { error: { code: 403, message: "Google Ads API has not been used in project 1 before or it is disabled.", status: "PERMISSION_DENIED", details: [errorInfo] } }),
  );
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  await assert.rejects(client.customer("1234567890").search("q"), (err) => {
    assert.ok(err instanceof GoogleAdsApiError);
    assert.equal(err.status, 403);
    assert.equal(err.apiStatus, "PERMISSION_DENIED");
    assert.deepEqual(err.errors, []);
    assert.deepEqual(err.details, [errorInfo]);
    assert.match(err.message, /has not been used/);
    return true;
  });
});

test("a non-JSON error body keeps its text", async () => {
  const { fetch } = mockFetch(new Response("<html>502 Bad Gateway</html>", { status: 502 }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  await assert.rejects(client.customer("1234567890").search("q"), (err) => err instanceof GoogleAdsApiError && err.status === 502 && /502 Bad Gateway/.test(err.message));
});

test("a truncated stream is an error, not a silent partial result", async () => {
  const { stream } = chunked('[{"results":[{"id":1}]},{"results":[{"id"', 5);
  const { fetch } = mockFetch(new Response(stream, { status: 200 }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  const seen = [];
  await assert.rejects(async () => {
    for await (const row of client.customer("1234567890").searchStream("q")) seen.push(row.id);
  }, /JSON array was complete/);
  assert.deepEqual(seen, [1]);
});

test("breaking out of searchStream cancels the response stream", async () => {
  const body = JSON.stringify([{ results: [{ id: 1 }, { id: 2 }] }, { results: [{ id: 3 }] }]);
  // Deliver in pieces through a pull-based stream so the second batch is still pending.
  const cut = body.indexOf("]},{") + 2; // end of the first batch object
  const parts = [body.slice(0, cut), body.slice(cut)];
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      const next = parts.shift();
      if (next) controller.enqueue(enc.encode(next));
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const { fetch } = mockFetch(new Response(stream, { status: 200 }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  for await (const row of client.customer("1234567890").searchStream("q")) {
    if (row.id === 1) break;
  }
  // Node's Response wraps the source stream, so the cancel reaches it a tick later.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(cancelled, true);
});

test("mutate posts operations and options", async () => {
  const { fetch, calls } = mockFetch(json(200, { mutateOperationResponses: [{ campaignResult: { resourceName: "customers/1234567890/campaigns/1" } }] }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  const ops = [{ campaignOperation: { update: { resourceName: "customers/1234567890/campaigns/1", status: "PAUSED" }, updateMask: "status" } }];
  const res = await client.customer("1234567890").mutate(ops, { validateOnly: true, partialFailure: true });
  assert.equal(calls[0].url.endsWith("/customers/1234567890/googleAds:mutate"), true);
  assert.deepEqual(calls[0].body, { mutateOperations: ops, validateOnly: true, partialFailure: true });
  assert.equal(res.mutateOperationResponses[0].campaignResult.resourceName, "customers/1234567890/campaigns/1");
});

test("listAccessibleCustomers uses GET without a body", async () => {
  const { fetch, calls } = mockFetch(json(200, { resourceNames: ["customers/1234567890"] }));
  const client = new GoogleAdsClient({ accessToken: "t", fetch });
  assert.deepEqual(await client.listAccessibleCustomers(), ["customers/1234567890"]);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.body, undefined);
  assert.equal("content-type" in calls[0].init.headers, false);
});

test("constructor rejects missing credentials", () => {
  assert.throws(() => new GoogleAdsClient({ clientId: "only-id" }), /needs either `accessToken`/);
});

test("parseJsonArrayStream handles an empty array", async () => {
  const { stream } = chunked("[]");
  const out = [];
  for await (const x of parseJsonArrayStream(stream)) out.push(x);
  assert.deepEqual(out, []);
});

test("utilities", () => {
  assert.equal(normalizeCustomerId("123-456-7890"), "1234567890");
  assert.throws(() => normalizeCustomerId("12345"), /expected 10 digits/);
  assert.equal(fromMicros("1500000"), 1.5);
  assert.equal(fromMicros(undefined), 0);
  assert.equal(toMicros(2.345), 2345000);
});

test("micros conversions handle bigint, negatives, and rounding", () => {
  assert.equal(fromMicros(1500000n), 1.5);
  assert.equal(fromMicros(1500000), 1.5);
  assert.equal(fromMicros(null), 0);
  assert.equal(fromMicros(""), 0);
  assert.equal(toMicros(-1.5), -1500000);
  assert.equal(toMicros(0.0000015), 2);
});

test("normalizeCustomerId edge cases", () => {
  assert.equal(normalizeCustomerId(1234567890), "1234567890");
  assert.equal(normalizeCustomerId(" 123-456-7890 "), "1234567890");
  for (const bad of ["123456789", "12345678901", "123-456-789a"]) {
    assert.throws(() => normalizeCustomerId(bad), (err) => err instanceof TypeError && /expected 10 digits/.test(err.message), bad);
  }
});
