import { describe, expect, it, vi } from "vitest";
import { createPublicProfileGatewayClient, resolvePublicProfileGatewayOrigin, parseRetryAfterMs, isPublicProfileNotFound } from "../publicProfileGatewayClient";

describe("public profile gateway client", () => {
  it("uses a dedicated public-profile gateway origin before the Music origin", () => {
    expect(resolvePublicProfileGatewayOrigin({
      VITE_PUBLIC_PROFILE_GATEWAY_URL: "http://127.0.0.1:5001",
      VITE_LOCAL_TUNES_API_URL: "https://music.localhost",
    })).toBe("http://127.0.0.1:5001");
  });

  it("keeps the existing Music origin as the fallback when no dedicated profile gateway is configured", () => {
    expect(resolvePublicProfileGatewayOrigin({ VITE_LOCAL_TUNES_API_URL: "https://music.localhost" })).toBe("https://music.localhost");
  });

  it("encodes usernames and uses the versioned category endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ lists: [] }), { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.category("tk 2727", "apps");
    expect(fetchImpl).toHaveBeenCalledWith("https://localtunes.example/api/explorers/v1/profiles/tk%202727/recommendations/apps", expect.objectContaining({ headers: { Accept: "application/json" } }));
  });

  it("loads the public shell without an authorization header", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ username: "tk2727" }), { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.shell("tk2727");
    expect(fetchImpl).toHaveBeenCalledWith("https://localtunes.example/api/explorers/v1/profiles/tk2727", { cache: "no-store", headers: { Accept: "application/json" }, signal: expect.any(AbortSignal) });
  });

  it("uses a cached ETag and returns its cached body for a 304 response", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ appLists: [] }), { status: 200, headers: { ETag: '"apps-v1"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.category("tk2727", "apps");
    await expect(client.category("tk2727", "apps")).resolves.toEqual({ appLists: [] });
    expect(fetchImpl.mock.calls[1][1].headers).toEqual({ Accept: "application/json", "If-None-Match": '"apps-v1"' });
  });

  it("bounds a stalled category check and forgets its validator", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn()
        .mockResolvedValueOnce(Response.json({ appLists: [] }, { headers: { ETag: '"prior"' } }))
        .mockImplementationOnce(() => new Promise<Response>(() => {}))
        .mockResolvedValueOnce(new Response(null, { status: 304 }));
      const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
      await client.category("alice", "apps");
      const stalled = client.category("alice", "apps").then(() => "visible", () => "blocked");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await Promise.race([stalled, Promise.resolve("pending")])).toBe("blocked");
      await expect(client.category("alice", "apps")).rejects.toThrow("PUBLIC_PROFILE_304");
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks the revision on a 304 before attaching a cached child page", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ appLists: [] }, { headers: { ETag: '"same"', "X-Explorers-Revision": "a".repeat(64) } }))
      .mockResolvedValueOnce(Response.json({ appLists: [] }, { headers: { "X-Explorers-Revision": "a".repeat(64) } }))
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"same"', "X-Explorers-Revision": "b".repeat(64) } }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    const signal = new AbortController().signal;
    await client.detailPage("alice", "apps", "tools", { cursor: "o12" });
    await client.category("alice", "apps", signal);
    await expect(client.detailPage("alice", "apps", "tools", { cursor: "o12" }, signal)).rejects.toThrow("PUBLIC_PROFILE_409");
  });

  it("rejects a 304 when the previous answer had no validator", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ appLists: [{ documentId: "old" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    await client.category("alice", "apps");
    await expect(client.category("alice", "apps")).rejects.toThrow("PUBLIC_PROFILE_304");
  });

  it("rejects a 304 with a different validator", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ username: "alice" }, { headers: { ETag: '"old"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"other"' } }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    await client.shell("alice");
    await expect(client.shell("alice")).rejects.toThrow("PUBLIC_PROFILE_304");
  });

  it.each([403, 404, 429, 503])("forgets validators after a %i, including child pages", async (status) => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({ appLists: [{ documentId: "old" }] }, { headers: { ETag: '"old"' } }))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    await client.detail("alice", "apps", "tools");
    await expect(client.shell("alice")).rejects.toMatchObject({ status });
    await expect(client.detail("alice", "apps", "tools")).rejects.toThrow("PUBLIC_PROFILE_304");
    expect(fetchImpl.mock.calls[2][1].headers).not.toHaveProperty("If-None-Match");
  });

  it("a delayed page cannot restore a category after a newer denial", async () => {
    let release!: (value: Response) => void;
    const fetchImpl = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    const stale = client.categoryPage("alice", "apps", { cursor: "o12" });
    await expect(client.category("alice", "apps", undefined, true)).rejects.toThrow("PUBLIC_PROFILE_404");
    release(Response.json({ appLists: [{ documentId: "old" }] }, { headers: { ETag: '"stale"' } }));
    await expect(stale).rejects.toThrow("PUBLIC_PROFILE_ABORTED");
    await expect(client.categoryPage("alice", "apps", { cursor: "o12" })).rejects.toThrow("PUBLIC_PROFILE_304");
  });

  it("a later visit never joins an old in-flight prefetch", async () => {
    let release!: (value: Response) => void;
    const fetchImpl = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const client = createPublicProfileGatewayClient("https://gateway.example", fetchImpl);
    const prefetch = client.category("alice", "apps").catch(error => error);
    await Promise.resolve();
    const opening = client.category("alice", "apps");
    release(Response.json({ appLists: [{ documentId: "old" }] }));
    await expect(opening).rejects.toThrow("PUBLIC_PROFILE_404");
    await prefetch;
  });

  it("asks the gateway to bypass its cache for creator revalidation", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ username: "tk2727" }), { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.shell("tk2727", undefined, true);
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({ Accept: "application/json", "Cache-Control": "no-cache" });
  });

  it("does not parse an uncacheable 304 response as JSON", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await expect(client.shell("tk2727")).rejects.toThrow("PUBLIC_PROFILE_304");
  });

  it("rejects an HTML fallback from a misrouted gateway instead of treating it as profile JSON", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("<!doctype html><html></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);

    await expect(client.shell("tk2727")).rejects.toThrow("PUBLIC_PROFILE_INVALID_RESPONSE");
  });

  it("uses the safe category detail endpoint for a public list slug", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ appLists: [] }), { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.detail("tk2727", "apps", "useful-apps");
    expect(fetchImpl).toHaveBeenCalledWith("https://localtunes.example/api/explorers/v1/profiles/tk2727/recommendations/apps/useful-apps", expect.any(Object));
  });

  it("encodes bounded page requests as gateway query parameters rather than Strapi filters", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ appLists: [] }), { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await client.detailPage("tk2727", "apps", "useful-apps", { limit: 12, cursor: "o24" });

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://localtunes.example/api/explorers/v1/profiles/tk2727/recommendations/apps/useful-apps?limit=12&cursor=o24",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
  });

  it.each(["places", "movies", "books", "games", "guides", "apps", "products", "people"] as const)(
    "routes %s through the versioned gateway instead of a direct CMS endpoint",
    async (category) => {
      const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify(category==='games'?{version:'explorers-manual-games-page/v1',gameLists:[],topPicks:[],nextCursor:null}:{}), { status: 200 }));
      const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);

      await client.category("tk2727", category);

      expect(fetchImpl).toHaveBeenCalledWith(
        `https://localtunes.example/api/explorers/v1/profiles/tk2727/recommendations/${category}`,
        expect.objectContaining({ headers: { Accept: "application/json" } }),
      );
    },
  );
});

const nativeGamesPage={version:'explorers-manual-games-page/v1',gameLists:[],topPicks:[],nextCursor:null};
it('Games never exposes warm cached privacy authority and clears a fresh denied page',async()=>{const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(nativeGamesPage),{status:200,headers:{etag:'"games-v1"'}})).mockResolvedValueOnce(new Response('{}',{status:404}));const client=createPublicProfileGatewayClient('https://localtunes.example',fetchImpl);expect(await client.category('owner','games')).toMatchObject({gameLists:[]});await expect(client.category('owner','games')).rejects.toThrow('PUBLIC_PROFILE_404');});
it('Games strict public projection rejects provider-fact forgery and old compatibility empty responses',async()=>{for(const page of [{gameLists:[]},{...nativeGamesPage,authority:true}]){const client=createPublicProfileGatewayClient('https://localtunes.example',vi.fn().mockResolvedValue(new Response(JSON.stringify(page),{status:200})));await expect(client.category('owner','games')).rejects.toThrow();}});
it('Games bounded response denies oversized bytes before JSON projection',async()=>{const client=createPublicProfileGatewayClient('https://localtunes.example',vi.fn().mockResolvedValue(new Response('x'.repeat(4*1024*1024+1),{status:200})));await expect(client.category('owner','games')).rejects.toThrow('PUBLIC_PROFILE_READ_LIMIT');});
it('Games caller abort settles a stalled native body even when stream cancellation never acknowledges',async()=>{
 const controller=new AbortController(),stream=new ReadableStream<Uint8Array>({pull:()=>new Promise(()=>{}),cancel:()=>new Promise(()=>{})}),client=createPublicProfileGatewayClient('https://localtunes.example',vi.fn().mockResolvedValue(new Response(stream,{status:200})));
 const work=client.category('owner','games',controller.signal).then(()=> 'accepted',error=>error.message);await Promise.resolve();controller.abort();
 expect(await Promise.race([work,new Promise(resolve=>setTimeout(()=>resolve('still pending'),30))])).toBe('PUBLIC_PROFILE_ABORTED');
});
it('Games declared body limit denies before awaiting a stalled stream',async()=>{
 const stream=new ReadableStream<Uint8Array>({pull:()=>new Promise(()=>{}),cancel:()=>new Promise(()=>{})}),client=createPublicProfileGatewayClient('https://localtunes.example',vi.fn().mockResolvedValue(new Response(stream,{status:200,headers:{'content-length':String(4*1024*1024+1)}})));
 const result=client.category('owner','games').then(()=> 'accepted',error=>error.message);
 expect(await Promise.race([result,new Promise(resolve=>setTimeout(()=>resolve('still pending'),30))])).toBe('PUBLIC_PROFILE_READ_LIMIT');
});

it("bounds a hung shell read at 12s instead of waiting for a fetch that never settles", async () => {
  // The shell read had NO deadline: gamesUsername === undefined && !people yielded an
  // undefined signal, so a hung fetch left identity.status at "loading" and the cold-entry
  // overlay up until the window regained focus. 12s sits deliberately below the replatform
  // lanes' 15000ms expect budget, so a product failure stays distinguishable from a
  // harness timeout. Driven by firing the scheduled callback rather than with fake timers,
  // because other cases in this file rely on real setTimeout.
  const promptly = <T,>(work: Promise<T>) =>
    Promise.race([work, new Promise<string>((resolve) => setTimeout(() => resolve("still pending"), 30))]);
  const timers = vi.spyOn(globalThis, "setTimeout");
  const fetchImpl = vi.fn(() => new Promise<Response>(() => {}));
  const client = createPublicProfileGatewayClient("https://public.example", fetchImpl);
  const outcome = client.shell("someone").then(() => "accepted", (error: Error) => error.message);
  await Promise.resolve(); await Promise.resolve();
  const deadline = timers.mock.calls.find(([, delay]) => delay === 12_000);
  expect(deadline).toBeDefined();
  (deadline![0] as () => void)();
  expect(await promptly(outcome)).toBe("PUBLIC_PROFILE_ABORTED");
  expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
  timers.mockRestore();
});

describe("public profile gateway client: rate limits and duplicate reads", () => {
  it("shares one request between concurrent identical reads (nav + page + StrictMode)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchImpl = vi.fn().mockImplementation(async () => { await gate; return new Response(JSON.stringify({ appLists: [] }), { status: 200 }); });
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    const a = client.category("tk2727", "apps", new AbortController().signal);
    const b = client.category("tk2727", "apps", new AbortController().signal);
    const c = client.category("tk2727", "apps");
    release();
    await expect(Promise.all([a, b, c])).resolves.toEqual([{ appLists: [] }, { appLists: [] }, { appLists: [] }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("one caller aborting does not cancel the others, the last abort cancels the fetch", async () => {
    let fetchSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      fetchSignal = init.signal as AbortSignal;
      return new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}", { status: 200 })), 20));
    });
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    const first = new AbortController();
    const second = new AbortController();
    const p1 = client.category("tk2727", "books", first.signal);
    const p2 = client.category("tk2727", "books", second.signal);
    first.abort();
    await expect(p1).rejects.toThrow("PUBLIC_PROFILE_ABORTED");
    expect(fetchSignal?.aborted).toBe(false);
    await expect(p2).resolves.toEqual({});
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("a revalidation (bypassCache) never joins an in-flight or earlier read", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    await Promise.all([client.category("tk2727", "books"), client.category("tk2727", "books", undefined, true)]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("carries the status and Retry-After on a 429", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 429, headers: { "Retry-After": "12" } }));
    const client = createPublicProfileGatewayClient("https://localtunes.example", fetchImpl);
    const error = await client.shell("tk2727").catch((e) => e);
    expect(error.message).toBe("PUBLIC_PROFILE_429");
    expect(error.status).toBe(429);
    expect(error.retryAfterMs).toBe(12_000);
  });

  it("parses Retry-After seconds and dates and ignores garbage", () => {
    expect(parseRetryAfterMs("5")).toBe(5000);
    expect(parseRetryAfterMs(new Date(11_000).toUTCString(), 1_000)).toBe(10_000);
    expect(parseRetryAfterMs("soon")).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("999999")).toBe(300_000);
  });

  it("only PUBLIC_PROFILE_404 is not-found", () => {
    expect(isPublicProfileNotFound(new Error("PUBLIC_PROFILE_404"))).toBe(true);
    for (const m of ["PUBLIC_PROFILE_429", "PUBLIC_PROFILE_503", "Failed to fetch", "PUBLIC_PROFILE_INVALID_RESPONSE"]) {
      expect(isPublicProfileNotFound(new Error(m))).toBe(false);
    }
    expect(isPublicProfileNotFound(undefined)).toBe(false);
  });
});
