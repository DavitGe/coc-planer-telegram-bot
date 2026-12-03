export default {
  fetch(request: Request): Response {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    return new Response(
      request.method === "HEAD" ? null : "Clash of Clans Telegram planner\nOpen https://t.me/cocPlannerBot in Telegram to use the planner.\n",
      { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
    );
  },
};
