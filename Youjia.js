// 今日油价。按北京时间解释来源页面的日期与调价窗口。
export default async function (ctx) {
  const env = ctx.env || {};
  const region = String(env.GAS_REGION || "").trim().replace(/^\/+|\/+$/g, "") || "sichuan/chengdu";
  const showTrend = !/^(false|0|off)$/i.test(String(env.SHOW_TREND ?? true).trim());
  const small = ctx.widgetFamily === "systemSmall";
  const hour = 3600000;
  const now = Date.now();
  const today = new Date(now + 8 * hour).toISOString().slice(0, 10);
  const bg = { light: "#FFFFFF", dark: "#121212" };
  const card = { light: "#F2F2F7", dark: "#1C1C1E" };
  const ink = { light: "#1C1C1E", dark: "#FFFFFF" };
  const muted = { light: "#636366", dark: "#AEAEB2" };
  const gold = { light: "#986B12", dark: "#E2B650" };
  const red = { light: "#CA3B32", dark: "#FF6961" };
  const blue = { light: "#3A5F85", dark: "#82B4E0" };
  const teal = { light: "#387665", dark: "#79C2AB" };
  const text = (value, size, textColor = ink, weight = "bold") => ({
    type: "text", text: value, font: { size, weight }, textColor, maxLines: 1, minScale: 0.75
  });
  const row = children => ({ type: "stack", direction: "row", alignItems: "center", gap: 5, children });
  const spacer = { type: "spacer" };
  const root = { type: "widget", padding: small ? 11 : [14, 16], url: "hellobike://", backgroundColor: bg };
  const error = message => ({
    ...root, gap: 8, refreshAfter: new Date(now + hour / 4).toISOString(),
    children: [text("今日油价", 15), text(message, 12, muted)]
  });
  if (!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)?$/i.test(region)) return error("请检查油价地区代码");

  function parsePage(html) {
    const clean = str => str.replace(/<[^>]*>|&nbsp;/gi, " ").trim();
    const name = clean(html.match(/<title[^>]*>([^_<]*)/i)?.[1] || "").replace(/油价|实时|今日|最新|价格/g, "").trim();
    const date = html.match(/<\/h1>\s*(?:<br\s*\/?>\s*)?(\d{4}-\d{2}-\d{2})/i)?.[1];
    const prices = {};
    const pairs = /<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
    let m;
    while ((m = pairs.exec(html))) {
      const label = clean(m[1]);
      const key = label.includes("柴油") ? "diesel" : label.match(/(92|95|98)\s*[号#]?\s*汽油/)?.[1];
      const price = parseFloat(clean(m[2]));
      if (key && Number.isFinite(price) && price > 0) prices[key] = price;
    }
    if (!Object.keys(prices).length) throw new Error("无可用价格");
    const note = html.match(/<div\b[^>]*class=["']tishi["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
      || html.match(/var\s+tishiContent\s*=\s*["']([^"']+)/)?.[1] || "";
    const lines = note.split(/<br\s*\/?>/i).map(clean);
    const match = lines[0].match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日\s*24(?:时|:00)/);
    let target = null;
    if (match) {
      const base = date || today;
      const month = Number(match[2]), day = Number(match[3]);
      const year = Number(match[1]) || Number(base.slice(0, 4)) + (base.slice(5, 7) === "12" && month === 1 ? 1 : 0);
      const midnight = Date.UTC(year, month - 1, day);
      if (day > 0 && month >= 1 && month <= 12 && new Date(midnight).getUTCDate() === day) {
        target = midnight + 16 * hour;
      }
    }
    return { name, date, prices, target, trend: lines[1] || "", fetched: now };
  }

  let data, cached = false;
  const cacheKey = "oil." + region;
  try {
    const resp = await ctx.http.get("http://m.qiyoujiage.com/" + region + ".shtml", { timeout: 5000 });
    if (resp.status >= 400) throw new Error();
    data = parsePage(await resp.text());
    try { ctx.storage?.setJSON(cacheKey, data); } catch {}
  } catch {
    try { data = ctx.storage?.getJSON(cacheKey); } catch {}
    if (!data?.prices || !(now - data.fetched >= 0 && now - data.fetched < 24 * hour)) return error("暂时无法获取，请检查地区或网络");
    cached = true;
  }

  const { prices, trend, target } = data;
  const remaining = target - now;
  const valid = remaining > 0 && remaining <= 31 * 24 * hour;
  const hours = Math.floor(remaining / hour);
  const countdown = hours < 1 ? "不足1小时" : (hours >= 24 ? Math.floor(hours / 24) + "天" : "") + hours % 24 + "时";
  const next = valid ? new Date(target - 16 * hour).toISOString().slice(5, 10).replace("-", ".") : "";
  const adjust = valid ? "调价 " + next + " · " + countdown : "调价时间待更新";
  const up = /上调|上涨/.test(trend), down = /下调|下跌/.test(trend);
  const amounts = trend.match(/\d+(?:\.\d+)?(?=\s*元\/升)/g);
  let estimate = "趋势待更新", color = muted;
  if (valid && up !== down) {
    color = up ? red : teal;
    estimate = (up ? "预计上调" : "预计下调") + (amounts ? " " + amounts.slice(0, 2).join("–") + "元/升" : "");
  } else if (valid && !up && !down && /搁浅|不作调整/.test(trend)) {
    estimate = "预计搁浅";
  }
  const items = [
    ["92号", prices[92], gold], ["95号", prices[95], red],
    ["98号", prices[98], blue], ["柴油", prices.diesel, teal]
  ];
  const title = (data.name || "今日") + "油价";
  const stamp = data.date || new Date(data.fetched + 8 * hour).toISOString().slice(0, 10);
  const source = (cached ? "缓存 " : data.date ? "价格 " : "获取 ") + stamp.slice(5).replace("-", ".");
  const priceText = value => value?.toFixed(2) || "—";
  const children = small ? [
    row([text(title, 13), spacer, text(source, 9, muted)]),
    ...items.map(([name, value, tint]) => row([text(name, 11, tint), spacer, text(priceText(value), 13)])),
    text(showTrend && valid && estimate !== "趋势待更新" ? estimate : adjust, 10, valid ? color : muted)
  ] : [
    row([
      { type: "image", src: "sf-symbol:fuelpump.circle.fill", width: 16, height: 16, color: ink },
      text(title, 15), spacer, text(adjust, 11, valid && hours < 72 ? red : gold)
    ]),
    spacer,
    row(items.map(([name, value, tint]) => ({
      type: "stack", direction: "column", alignItems: "center", gap: 4, flex: 1,
      padding: [10, 0], backgroundColor: card, borderRadius: 10,
      children: [text(name, 11, tint), text(priceText(value), 16)]
    }))),
    spacer,
    row([text(source + " · 元/升", 10, muted), spacer, ...(showTrend ? [text(estimate, 10, color)] : [])])
  ];
  const refresh = Math.min(now + (cached ? hour / 4 : hour), valid ? target : Infinity);
  return { ...root, children, gap: small ? 4 : 5, refreshAfter: new Date(refresh).toISOString() };
}
