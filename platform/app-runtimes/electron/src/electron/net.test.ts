import { afterAll, describe, expect, it } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json, text } from "node:stream/consumers";
import { cookieSession, siteCookie } from "./cookies.fixture.ts";
import { createNet } from "./net.ts";
import { NETWORK } from "./network.fixture.ts";

const net = createNet(NETWORK, undefined);

const server = Bun.serve({
  fetch: async (request) =>
    new URL(request.url).pathname === "/slow"
      ? new Response(
          new ReadableStream({
            start: (controller) => {
              controller.enqueue(new TextEncoder().encode("first"));
            },
          }),
        )
      : new Response(
          `${request.method} ${new URL(request.url).pathname} ${await request.text()} ${request.headers.get("x-app")}`,
          {
            headers: { "x-answer": "yes" },
            status: 201,
          },
        ),
  port: 0,
});
afterAll(() => server.stop());

/** Answers 401 with a Basic challenge until it is given me:secret. */
const guarded = Bun.serve({
  fetch: (request) =>
    request.headers.get("authorization") ===
    `Basic ${Buffer.from("me:secret").toString("base64")}`
      ? new Response("in")
      : new Response("out", {
          headers: { "www-authenticate": 'Basic realm="office"' },
          status: 401,
        }),
  port: 0,
});
afterAll(() => guarded.stop());

/**
 * `/hop` redirects to `/seen`, setting two cookies, and `/loop` to itself,
 * with the status their query gives; `/away` to `/seen` on another origin and
 * `/data` to a `data:` URL. `/seen` answers what reached it.
 */
const redirecting = Bun.serve({
  fetch: async (request) => {
    const { pathname, port, search } = new URL(request.url);
    const locations: Readonly<Record<string, string>> = {
      "/away": `http://127.0.0.1:${port}/seen`,
      "/data": "data:text/plain,hi",
      "/hop": "/seen",
      "/loop": `/loop${search}`,
    };
    const location = locations[pathname];
    return location === undefined
      ? Response.json({
          authorization: request.headers.get("authorization"),
          body: await request.text(),
          cookie: request.headers.get("cookie"),
          kept: request.headers.get("x-app"),
          method: request.method,
          userAgent: request.headers.get("user-agent"),
        })
      : new Response("moved", {
          headers: [
            ["location", location],
            ["set-cookie", "a=1"],
            ["set-cookie", "b=2"],
          ],
          status: Number(search.slice(1)),
        });
  },
  port: 0,
});
afterAll(() => redirecting.stop());

/** Requests `path` with redirects left to the app, whose `redirect` listener is `heard`. */
const byHand = (
  method: string,
  path: string,
  heard: (
    request: ReturnType<typeof net.request>,
    redirect: { status: number; method: string; url: string },
  ) => void,
) => {
  const request = net.request({
    headers: { authorization: "Bearer a", cookie: "a=1", "x-app": "slack" },
    method,
    redirect: "manual",
    url: `http://localhost:${redirecting.port}${path}`,
  });
  request.on("redirect", (status, next, url) =>
    heard(request, { method: next, status, url }),
  );
  return request;
};

/** What `/seen` saw of `request`, once followed there. */
const seenOf = (request: ReturnType<typeof net.request>) =>
  new Promise<unknown>((resolve, reject) => {
    request.on("error", reject);
    request.on("response", (response) => {
      json(response).then(resolve, reject);
    });
  });

const statusOf = (request: ReturnType<typeof net.request>) =>
  new Promise<number>((resolve) => {
    request.on("response", (response) => resolve(response.statusCode));
  });

describe("net.request", () => {
  it("sends what was written and gives the response as Electron's", async () => {
    const request = net.request({
      method: "POST",
      url: `http://localhost:${server.port}/upload`,
    });
    request.setHeader("x-app", "slack");
    const answer = new Promise<{
      status: number;
      header: unknown;
      body: string;
    }>((resolve) => {
      request.on("response", (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        response.on("end", () =>
          resolve({
            body,
            header: response.headers["x-answer"],
            status: response.statusCode,
          }),
        );
      });
    });
    request.write("hello ");
    request.end("world");

    expect(await answer).toEqual({
      body: "POST /upload hello world slack",
      header: "yes",
      status: 201,
    });
  });

  it("gives the response to a callback, as Node's http.request does", async () => {
    const status = await new Promise((resolve) => {
      net
        .request(`http://localhost:${server.port}/`, (response) => {
          resolve(response.statusCode);
          response.resume();
        })
        .end();
    });

    expect(status).toBe(201);
  });

  it("reaches the host and port it is given, a host's own port first, as Electron does", async () => {
    const bodyOf = (options: Parameters<typeof net.request>[0]) =>
      new Promise<string>((resolve) => {
        const request = net.request(options);
        request.on("response", (response) => {
          let body = "";
          response.on("data", (chunk: Buffer) => {
            body += chunk.toString();
          });
          response.on("end", () => resolve(body));
        });
        request.end();
      });

    expect(
      await bodyOf({
        hostname: "localhost",
        path: "/a",
        port: Number(server.port),
      }),
    ).toStartWith("GET /a");
    expect(
      await bodyOf({
        host: `localhost:${server.port}`,
        hostname: "localhost",
        path: "/b",
      }),
    ).toStartWith("GET /b");
  });

  it("says its response was aborted when the request is aborted mid-body", async () => {
    const request = net.request(`http://localhost:${server.port}/slow`);
    const heard: string[] = [];
    const closed = new Promise<void>((resolve) => {
      request.on("response", (response) => {
        response.once("data", () => request.abort());
        response.on("aborted", () => heard.push("aborted"));
      });
      request.on("abort", () => heard.push("abort"));
      request.on("close", () => resolve());
    });
    request.end();
    await closed;

    expect(heard).toEqual(["aborted", "abort"]);
  });

  it("emits error, then close, when the connection is lost mid-body", async () => {
    let lose: () => unknown = () => undefined;
    const broken = createServer((_request, response) => {
      lose = () => response.destroy();
      response.writeHead(200, { "content-length": "100" });
      response.write("part");
    });
    await new Promise<void>((resolve) => broken.listen(0, resolve));
    const { port } = broken.address() as AddressInfo;
    const request = net.request(`http://localhost:${port}/`);
    const heard: string[] = [];
    const closed = new Promise<void>((resolve) => {
      request.on("response", (response) => {
        response.on("data", () => {
          heard.push("data");
          lose();
        });
        response.on("end", () => heard.push("end"));
      });
      request.on("error", () => heard.push("error"));
      request.on("close", () => resolve());
    });
    request.end();
    await closed;
    broken.close();

    expect(heard).toEqual(["data", "error"]);
  });

  it("takes a callback in place of a chunk or an encoding, as a Writable does", async () => {
    const request = net.request({
      method: "POST",
      url: `http://localhost:${server.port}/api`,
    });
    const called: string[] = [];
    const answered = new Promise<string>((resolve, reject) => {
      request.on("response", (response) => {
        text(response).then(resolve, reject);
      });
      request.on("error", reject);
    });

    request.write("hi", () => called.push("write"));
    request.end(() => called.push("end"));

    expect(await answered).toBe("POST /api hi null");
    expect(called).toEqual(["write", "end"]);
  });

  it("sends no body for an empty one, which fetch refuses for a GET", async () => {
    const bodies: unknown[] = [];
    const request = createNet(
      {
        ...NETWORK,
        fetch: (_input, init) => {
          bodies.push(init?.body);
          return Promise.resolve(new Response("hi"));
        },
      },
      undefined,
    ).request("http://a.test/");
    const status = statusOf(request);

    request.end("");

    expect(await status).toBe(200);
    expect(bodies).toEqual([undefined]);
  });

  it("emits error when the request can't be made", async () => {
    const request = net.request("http://localhost:1/nothing");
    const failed = new Promise((resolve) => request.on("error", resolve));
    request.end();
    expect((await failed) instanceof Error).toBe(true);
  });
});

describe("ClientRequest's login", () => {
  it("asks for a sign-in and sends again with what the callback gives", async () => {
    const request = net.request(`http://localhost:${guarded.port}/`);
    const asked = new Promise((resolve) => {
      request.on("login", (authInfo, callback) => {
        resolve(authInfo);
        callback("me", "secret");
      });
    });
    const status = statusOf(request);
    request.end();

    expect(await asked).toEqual({
      host: "localhost",
      isProxy: false,
      port: guarded.port,
      realm: "office",
      scheme: "basic",
    });
    expect(await status).toBe(200);
  });

  it("gives the 401 when the callback gives nothing, or nothing listens", async () => {
    const canceled = net.request(`http://localhost:${guarded.port}/`);
    canceled.on("login", (_authInfo, callback) => callback());
    const unheard = net.request(`http://localhost:${guarded.port}/`);
    const statuses = Promise.all([statusOf(canceled), statusOf(unheard)]);
    canceled.end();
    unheard.end();

    expect(await statuses).toEqual([401, 401]);
  });
});

describe("ClientRequest's redirects, left to the app", () => {
  it("goes on where the redirect points when the listener follows it", async () => {
    const heard: unknown[] = [];
    const request = byHand("POST", "/hop?307", (asked, redirect) => {
      heard.push(redirect);
      asked.followRedirect();
    });
    const seen = seenOf(request);
    request.end("hello");

    expect(await seen).toEqual({
      authorization: "Bearer a",
      body: "hello",
      cookie: "a=1",
      kept: "slack",
      method: "POST",
      userAgent: expect.any(String),
    });
    expect(heard).toEqual([
      {
        method: "POST",
        status: 307,
        url: `http://localhost:${redirecting.port}/seen`,
      },
    ]);
  });

  it.each([
    ["POST", 301, "GET"],
    ["POST", 302, "GET"],
    ["PUT", 302, "PUT"],
    ["PUT", 303, "GET"],
  ])(
    "follows a %s's %d with a %s, as fetch does",
    async (method, status, next) => {
      const request = byHand(method, `/hop?${status}`, (asked) =>
        asked.followRedirect(),
      );
      const seen = seenOf(request);
      request.end("hello");

      expect(await seen).toMatchObject({
        body: next === "GET" ? "" : "hello",
        method: next,
      });
    },
  );

  it("keeps the app's credentials from another origin", async () => {
    const request = byHand("GET", "/away?302", (asked) =>
      asked.followRedirect(),
    );
    const seen = seenOf(request);
    request.end();

    expect(await seen).toMatchObject({
      authorization: null,
      cookie: null,
      kept: "slack",
    });
  });

  it("fails with no response when the listener doesn't follow", async () => {
    const request = byHand("GET", "/hop?302", () => undefined);
    const seen = seenOf(request);
    request.end();

    await expect(seen).rejects.toThrow("Redirect was canceled");
  });

  it("says only that it was aborted when the listener aborts", async () => {
    const heard: string[] = [];
    const request = byHand("GET", "/hop?302", (asked) => {
      asked.followRedirect();
      asked.abort();
    });
    for (const event of ["abort", "error", "response"]) {
      request.on(event, () => heard.push(event));
    }
    const closed = new Promise<void>((resolve) => {
      request.on("close", () => resolve());
    });
    request.end();
    await closed;

    expect(heard).toEqual(["abort"]);
  });

  it("gives up after fetch's 20 redirects", async () => {
    let redirects = 0;
    const request = byHand("GET", "/loop?302", (asked) => {
      redirects += 1;
      asked.followRedirect();
    });
    const seen = seenOf(request);
    request.end();

    await expect(seen).rejects.toThrow("net::ERR_TOO_MANY_REDIRECTS");
    expect(redirects).toBe(20);
  });
});

describe("ClientRequest's redirects, followed by itself", () => {
  const following = (path: string) =>
    net.request({
      headers: { authorization: "Bearer a", "x-app": "slack" },
      url: `http://localhost:${redirecting.port}${path}`,
    });

  it("says where each redirect goes, with its headers, and goes on", async () => {
    const request = following("/away?302");
    const heard: unknown[][] = [];
    request.on("redirect", (...redirect) => heard.push(redirect));
    const seen = seenOf(request);
    request.end();

    expect(await seen).toMatchObject({ authorization: null, kept: "slack" });
    const url = `http://127.0.0.1:${redirecting.port}/seen`;
    expect(heard).toEqual([
      [
        302,
        "GET",
        url,
        expect.objectContaining({
          location: [url],
          "set-cookie": ["a=1", "b=2"],
        }),
      ],
    ]);
  });

  it("fails on a redirect to what isn't HTTP, as Chromium does", async () => {
    const request = following("/data?302");
    const seen = seenOf(request);
    request.end();

    await expect(seen).rejects.toThrow("net::ERR_UNSAFE_REDIRECT");
  });
});

describe("ClientRequest's session cookies", () => {
  /** What `/seen` saw of a request with `options` through `path`, and its session. */
  const send = async (
    path: string,
    options: Partial<Parameters<typeof net.request>[0] & object>,
  ) => {
    const session = cookieSession([siteCookie("sid", "localhost")]);
    const request = net.request({
      session,
      url: `http://localhost:${redirecting.port}${path}`,
      ...options,
    });
    const seen = seenOf(request);
    request.end();
    const answered = await seen;
    return { kept: session.kept, seen: answered };
  };

  it("sends and keeps them when the app asks, each redirect's too", async () => {
    const { kept, seen } = await send("/hop?302", { useSessionCookies: true });

    expect(seen).toMatchObject({ cookie: "sid=1; a=1; b=2" });
    expect(kept).toEqual(["sid", "a", "b"]);
    expect(
      (await send("/hop?302", { credentials: "include" })).seen,
    ).toMatchObject({ cookie: "sid=1; a=1; b=2" });
  });

  it("neither sends nor keeps any unless asked, as Electron doesn't", async () => {
    for (const options of [
      {},
      { useSessionCookies: false },
      { credentials: "omit", useSessionCookies: true },
      { credentials: "same-origin", origin: "https://a.test" },
    ] as const) {
      const { kept, seen } = await send("/hop?302", options);

      expect(seen).toMatchObject({ cookie: null });
      expect(kept).toEqual(["sid"]);
    }
  });

  it("sends the app's own Cookie header over them", async () => {
    const { seen } = await send("/seen", {
      headers: { cookie: "mine=1" },
      useSessionCookies: true,
    });

    expect(seen).toMatchObject({ cookie: "mine=1" });
  });

  it("sends the session's user agent, on each redirect too, or the app's own over it", async () => {
    for (const path of ["/seen", "/hop?302"]) {
      expect((await send(path, {})).seen).toMatchObject({
        userAgent: "Notes/1 Electron/45",
      });
      expect(
        (await send(path, { headers: { "User-Agent": "Mine/1" } })).seen,
      ).toMatchObject({ userAgent: "Mine/1" });
    }
  });

  it("goes by the default session, or the partition named", async () => {
    const own = cookieSession([siteCookie("own", "localhost")]);
    const named = cookieSession([siteCookie("a", "localhost")]);
    const withSessions = createNet(NETWORK, undefined, {
      defaultSession: own,
      fromPartition: (partition) => (partition === "" ? own : named),
    });
    const url = `http://localhost:${redirecting.port}/seen`;
    const cookieOf = (options: object) => {
      const request = withSessions.request({
        url,
        useSessionCookies: true,
        ...options,
      });
      const seen = seenOf(request);
      request.end();
      return seen;
    };

    expect(await cookieOf({})).toMatchObject({ cookie: "own=1" });
    expect(await cookieOf({ partition: "persist:a" })).toMatchObject({
      cookie: "a=1",
    });
    expect(await (await withSessions.fetch(new URL(url))).text()).toBe(
      `sent ${url}`,
    );
  });
});
