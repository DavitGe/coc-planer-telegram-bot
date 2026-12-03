const announcement = "https://supercell.com/en/games/clashofclans/blog/news/the-winter-hunt-has-begun/";

function parseApiDate(input: unknown) {
  if (typeof input !== "string") return NaN;
  const iso = input.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, "$1-$2-$3T$4:$5:$6");
  return Date.parse(iso);
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const headers = { "cache-control": "public, s-maxage=600" };
    const token = process.env.COC_API_TOKEN?.trim();
    if (token) {
      try {
        const response = await fetch("https://api.clashofclans.com/v1/goldpass/seasons/current", {
          headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3_000),
        });
        if (response.ok) {
          const data = await response.json() as { startTime?: string; endTime?: string };
          const start = parseApiDate(data.startTime);
          const end = parseApiDate(data.endTime);
          if (Number.isFinite(start) && end > start && end > Date.now()) {
            return Response.json({ start, end, source: "Supercell API", timed: true,
              link: "https://developer.clashofclans.com/" }, { headers });
          }
        }
      } catch {
        // The published calendar is still available if the optional API is unreachable.
      }
    }
    const date = new Date();
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const announced = start === Date.UTC(2026, 11, 1);
    return Response.json({ start, end, timed: false,
      source: announced ? "Supercell announcement" : "Monthly estimate",
      link: announced ? announcement : "https://support.supercell.com/clash-of-clans/en/game/index.html" }, { headers });
  },
};
