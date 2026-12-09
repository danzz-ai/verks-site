// Vercel serverless function: GET /api/markets?mode=pons|montra
// The Verks page fetches market data from its own origin through this
// endpoint instead of calling third-party APIs directly from the browser,
// because direct browser fetches to those hosts hang on some networks
// (stuck on "Loading live data" forever). This function fetches the
// upstream APIs server-side with a timeout and returns normalized rows.
//
// Response: { mode, top: [...], launches: [...], at }
//   top row:     { name, sym, img, price, chg, vol, liq, mcap }
//   launch row:  { name, sym, img, addr, at }  (at = unix ms timestamp)

const TIMEOUT_MS = 8000;

function num(v) {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return typeof n === "number" && isFinite(n) ? n : null;
}

async function getJSON(url) {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
  return res.json();
}

async function ponsTop() {
  const j = await getJSON(
    "https://api.geckoterminal.com/api/v2/networks/robinhood/trending_pools?include=base_token"
  );
  const inc = {};
  (j.included || []).forEach((t) => {
    if (t.type === "token") inc[t.id] = t.attributes;
  });
  return (j.data || []).map((p) => {
    const a = p.attributes || {};
    const rel =
      p.relationships && p.relationships.base_token && p.relationships.base_token.data;
    const bt = (rel && inc[rel.id]) || {};
    const nm = bt.name || String(a.name || "").split(" / ")[0] || "?";
    const mc = num(a.market_cap_usd);
    return {
      name: nm,
      sym: bt.symbol || nm,
      img: bt.image_url || null,
      price: num(a.base_token_price_usd),
      chg: num(a.price_change_percentage && a.price_change_percentage.h24),
      vol: num(a.volume_usd && a.volume_usd.h24),
      liq: num(a.reserve_in_usd),
      mcap: mc != null ? mc : num(a.fdv_usd),
    };
  });
}

async function ponsLaunches() {
  const j = await getJSON("https://www.ponsvolumebot.com/api/v1/launches?limit=10");
  return (j.items || []).map((t) => ({
    name: t.name || "?",
    sym: t.symbol || "?",
    img: t.logo || null,
    addr: t.token || "",
    at: t.at ? Date.parse(t.at) : null,
  }));
}

async function montraTokens(limit) {
  const j = await getJSON(
    "https://api.montramarkets.xyz/api/tokens?limit=" + limit
  );
  return (j.tokens || []).map((t) => ({
    name: t.name || "?",
    sym: t.symbol || "?",
    img: t.imageUrl || null,
    price: num(t.priceUsd),
    chg: num(t.change24hPct),
    vol: num(t.volume24hUsd),
    liq: null,
    mcap: num(t.marketCapUsd),
    addr: t.address || "",
    at: t.launchedAt || null,
  }));
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
  const mode = req.query && req.query.mode === "montra" ? "montra" : "pons";
  try {
    let top;
    let launches;
    if (mode === "pons") {
      [top, launches] = await Promise.all([ponsTop(), ponsLaunches()]);
    } else {
      const tokens = await montraTokens(30);
      top = tokens.slice(0, 20);
      launches = tokens
        .slice()
        .sort((a, b) => (b.at || 0) - (a.at || 0))
        .slice(0, 10);
    }
    res.status(200).json({ mode, top, launches, at: Date.now() });
  } catch (e) {
    res.status(502).json({
      error: "upstream failed",
      detail: String((e && e.message) || e),
    });
  }
};
