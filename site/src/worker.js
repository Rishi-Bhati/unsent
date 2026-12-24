// Unsent's product page. Static files come from ./public. Requests under /api/ go to an Unsent Worker
// through the optional UNSENT service binding, so apps that still use this host keep sending mail.
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      if (env.UNSENT) return env.UNSENT.fetch(request);
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
