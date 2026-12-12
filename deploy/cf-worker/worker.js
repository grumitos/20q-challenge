const PUBLIC_PATHS = new Set(["/healthz", "/api/leaderboard"]);

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!PUBLIC_PATHS.has(url.pathname)) {
      return new Response("Not found", { status: 404 });
    }
    if (request.method !== "GET" && request.method !== "OPTIONS") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const backend = (env.BACKEND_URL || "").trim().replace(/\/+$/, "");
    const token = (env.ORIGIN_TOKEN || "").trim();
    if (!backend || !token) {
      return new Response("Bad Gateway", { status: 502 });
    }

    const target = new URL(url.pathname + url.search, backend);
    const headers = new Headers();
    for (const name of ["origin", "accept", "cache-control"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("x-origin-token", token);

    try {
      const res = await fetch(target.toString(), {
        method: request.method,
        headers,
        redirect: "manual",
        signal: request.signal,
      });
      const out = new Headers(res.headers);
      out.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers: out,
      });
    } catch {
      return new Response("Bad Gateway", { status: 502 });
    }
  },
};

export default worker;
