const STAGE_RE = /^(?:[1-9]\d{0,2}|finale)$/;
const SESSION_RE = /^[A-Za-z0-9-]{8,80}$/;
const SEEN_TTL_SECONDS = 60 * 60 * 24 * 21;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function bearerToken(request) {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return "";
  return header.slice(7).trim();
}

/** Records one unlock per browser session per stage. The client ignores the response. */
async function handleEvent(request, env) {
  if (!env.HUNT_STATS) {
    return new Response(null, { status: 503 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }

  const stage = String(body?.stage ?? "");
  const sessionId = String(body?.sessionId ?? "");
  if (!STAGE_RE.test(stage) || !SESSION_RE.test(sessionId)) {
    return new Response(null, { status: 400 });
  }

  const seenKey = `seen:${stage}:${sessionId}`;
  if (await env.HUNT_STATS.get(seenKey)) {
    return new Response(null, { status: 204 });
  }

  const countKey = `count:${stage}`;
  const current = Number(await env.HUNT_STATS.get(countKey)) || 0;
  await env.HUNT_STATS.put(seenKey, "1", { expirationTtl: SEEN_TTL_SECONDS });
  await env.HUNT_STATS.put(countKey, String(current + 1));

  return new Response(null, { status: 204 });
}

/** Returns total unlocks per stage. Requires `Authorization: Bearer <STATS_TOKEN>`. */
async function handleStats(request, env) {
  if (!env.STATS_TOKEN || bearerToken(request) !== env.STATS_TOKEN) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!env.HUNT_STATS) {
    return json({ error: "stats storage is not configured" }, 503);
  }

  const counts = {};
  const listed = await env.HUNT_STATS.list({ prefix: "count:" });
  for (const key of listed.keys) {
    const stage = key.name.slice("count:".length);
    counts[stage] = Number(await env.HUNT_STATS.get(key.name)) || 0;
  }

  return json({ counts });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/event" && request.method === "POST") {
      try {
        return await handleEvent(request, env);
      } catch {
        return new Response(null, { status: 500 });
      }
    }

    if (url.pathname === "/api/stats" && request.method === "GET") {
      try {
        return await handleStats(request, env);
      } catch {
        return json({ error: "stats failed" }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
