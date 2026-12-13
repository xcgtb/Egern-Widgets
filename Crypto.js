// Binance 现货行情，按交易对独立处理缺失数据。
export default async function(ctx) {
  // 🎨 苹果原生 UI 规范颜色
  const THEME = {
    bg:      { light: '#FFFFFF', dark: '#121212' },
    text:    { light: '#1C1C1E', dark: '#FFFFFF' },
    textSec: { light: '#8E8E93', dark: '#8E8E93' },
    white:   { light: '#FFFFFF', dark: '#FFFFFF' },
    green:   { light: '#168248', dark: '#228552' },
    red:     { light: '#C4362A', dark: '#CD4237' }
  };

  const COIN_MAP = {
    "BTCUSDT": { symbol: "BTC", icon: "bitcoinsign.circle.fill", color: "#F7931A" },
    "ETHUSDT": { symbol: "ETH", icon: "diamond.fill",            color: "#627EEA" },
    "BNBUSDT": { symbol: "BNB", icon: "hexagon.fill",            color: "#F3BA2F" }
  };

  const RENDER_ORDER = Object.keys(COIN_MAP);
  const API_URL = "https://api.binance.com/api/v3/ticker/24hr?symbols=" + encodeURIComponent(JSON.stringify(RENDER_ORDER));
  const small = ctx.widgetFamily === "systemSmall";
  const number = value => {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
    return Number.isFinite(Number(value)) ? Number(value) : null;
  };

  const formatPrice = (price, decimals = 2) => {
    if (price == null || price <= 0) return "—";
    if (price < 1) return "$" + price.toFixed(4);
    return "$" + price.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  };

  const formatChange = (change) => {
    if (change == null) return "—";
    const sign = change >= 0 ? "+" : "";
    return sign + change.toFixed(2) + "%";
  };

  const formatVol = (vol) => {
    if (vol == null || vol < 0) return "—";
    if (vol >= 1e9) return (vol / 1e9).toFixed(1) + "B";
    if (vol >= 1e6) return (vol / 1e6).toFixed(1) + "M";
    if (vol >= 1e3) return (vol / 1e3).toFixed(1) + "K";
    return vol.toFixed(0);
  };

  const changeColor = (change) => change == null || change === 0 ? THEME.textSec : change > 0 ? THEME.green : THEME.red;

  const txt = (text, fontSize, weight, color, opts) => ({
    type: "text",
    text, maxLines: 1, minScale: 0.75,
    font: { weight: weight || "regular", size: fontSize },
    textColor: color || THEME.text,
    ...opts
  });

  const icon = (systemName, size, tintColor, opts) => ({
    type: "image",
    src: "sf-symbol:" + systemName,
    width: size,
    height: size,
    color: tintColor || THEME.text,
    ...opts
  });

  const hstack = (children, opts) => ({ type: "stack", direction: "row", alignItems: "center", children, ...opts });
  const vstack = (children, opts) => ({ type: "stack", direction: "column", alignItems: "start", children, ...opts });
  const spacer = (length) => length != null ? { type: "spacer", length } : { type: "spacer" };

  const dateTxt = (dateStr, style, fontSize, weight, color) => ({
    type: "date",
    date: dateStr,
    format: style,
    font: { size: fontSize, weight: weight || "medium" },
    textColor: color || THEME.textSec,
  });

  const coinIcon = (info, size) => {
    const pad = Math.round(size * 0.25);
    const total = size + pad * 2;
    return vstack([icon(info.icon, size, info.color)], {
      alignItems: "center",
      padding: [pad, pad, pad, pad],
      backgroundColor: info.color + "20",
      borderRadius: total / 2,
    });
  };

  const headerBar = (timestamp, cached) => hstack([
    icon("chart.line.uptrend.xyaxis.circle.fill", 13, THEME.text),
    spacer(4),
    txt(small ? "行情" : "加密货币 · USDT · 24h", 13, "bold"),
    spacer(),
    ...(cached ? [txt("缓存 ", 10, "bold", THEME.textSec)] : []),
    dateTxt(new Date(timestamp).toISOString(), "time", 10, "medium", THEME.textSec)
  ]);

  const coinListItem = (id, item) => {
    const info = COIN_MAP[id];
    const price = number(item?.lastPrice);
    const high = number(item?.highPrice);
    const low = number(item?.lowPrice);
    const change = price > 0 ? number(item.priceChangePercent) : null;
    const quoteVol = number(item?.quoteVolume);
    if (small) return hstack([
      coinIcon(info, 14), spacer(6),
      vstack([txt(info.symbol, 11, "bold"), txt(formatChange(change), 10, "bold", changeColor(change))]),
      spacer(), txt(formatPrice(price), 12, "bold")
    ]);

    const leftCol = hstack([
      coinIcon(info, 16),
      spacer(8),
      vstack([
        txt(info.symbol, 14, "bold", THEME.text),
        spacer(1),
        txt("量 " + formatVol(quoteVol), 9, "medium", THEME.textSec)
      ])
    ]);

    const midCol = vstack([
      txt(formatPrice(price), 14, "bold", THEME.text),
      spacer(1),
      txt(`高 ${formatPrice(high).replace('$', '')} 低 ${formatPrice(low).replace('$', '')}`, 9, "medium", THEME.textSec)
    ], { alignItems: "end" });

    const rightPill = vstack([
      txt(formatChange(change), 11, "bold", THEME.white)
    ], {
      backgroundColor: changeColor(change),
      borderRadius: 4,
      padding: [3, 6, 3, 6],
      alignItems: "center"
    });

    return hstack([
      leftCol,
      spacer(),
      midCol,
      spacer(10),
      rightPill
    ]);
  };

  const key = "crypto.binance.24hr";
  let snapshot, cached = false;
  try {
    const resp = await ctx.http.get(API_URL, { timeout: 5000 });
    if (resp.status >= 400) throw new Error();
    const rows = await resp.json();
    const prices = {};
    if (Array.isArray(rows)) {
      for (const item of rows) {
        if (RENDER_ORDER.includes(item?.symbol) && number(item.lastPrice) > 0) prices[item.symbol] = item;
      }
    }
    if (!Object.keys(prices).length) throw new Error();
    snapshot = { prices, timestamp: Date.now() };
    try { ctx.storage?.setJSON(key, snapshot); } catch {}
  } catch {
    try { snapshot = ctx.storage?.getJSON(key); } catch {}
    const age = Date.now() - snapshot?.timestamp;
    if (!snapshot?.prices || !(age >= 0 && age < 15 * 60000)) snapshot = null;
    cached = true;
  }

  const root = {
    type: "widget", padding: small ? 10 : [12, 16], backgroundColor: THEME.bg,
    refreshAfter: new Date(Date.now() + 60000).toISOString()
  };
  if (!snapshot) return { ...root, gap: 8, children: [
    txt("加密货币 · USDT", 14, "bold"), txt("暂无行情，稍后重试", 12, "medium", THEME.textSec)
  ] };
  return {
    ...root,
    children: [
      headerBar(snapshot.timestamp, cached),
      ...RENDER_ORDER.flatMap(id => [spacer(), coinListItem(id, snapshot.prices[id])])
    ]
  };
}
