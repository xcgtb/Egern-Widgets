/**
 * ==========================================
 * 📌 代码名称: ⛽ 全国油价及调价预测 (统一 UI 版)
 * ==========================================
 */
export default async function (ctx) {
  try {
    // 🌟 环境变量读取：优先读取 YAML 配置中的 GAS_REGION
    const regionParam = ctx.env.GAS_REGION || "sichuan/chengdu"; 
    const SHOW_TREND = (ctx.env.SHOW_TREND || "true").trim() !== "false";

    // 🎨 统一 UI 规范颜色
    const BG_MAIN = { light: '#FFFFFF', dark: '#121212' }; 
    const BLOCK_BG = { light: '#F2F2F7', dark: '#1C1C1E' }; 
    const TEXT_MAIN = { light: '#1C1C1E', dark: '#FFFFFF' };
    const TEXT_SUB = { light: '#48484A', dark: '#D1D1D6' }; 
    const TEXT_MUTED = { light: '#8E8E93', dark: '#8E8E93' }; 

    const COLOR_GOLD = { light: '#B58A28', dark: '#D6A53A' }; 
    const COLOR_RED = { light: '#CA3B32', dark: '#FF453A' };   
    const COLOR_BLUE = { light: '#3A5F85', dark: '#5E8EB8' };  
    const COLOR_TEAL = { light: '#628C7B', dark: '#73A491' };  

    // 📅 2026 年调价日历
    const CALENDAR_2026 = [
      {m: 1, d: 12}, {m: 1, d: 23}, {m: 2, d: 9},  {m: 2, d: 23}, {m: 3, d: 9},  {m: 3, d: 23}, {m: 4, d: 7},  {m: 4, d: 21}, 
      {m: 5, d: 8},  {m: 5, d: 22}, {m: 6, d: 5},  {m: 6, d: 19}, {m: 7, d: 3},  {m: 7, d: 17}, {m: 7, d: 31}, {m: 8, d: 14}, 
      {m: 8, d: 28}, {m: 9, d: 11}, {m: 9, d: 25}, {m: 10, d: 14}, {m: 10, d: 28}, {m: 11, d: 11}, {m: 11, d: 25}, {m: 12, d: 9}, {m: 12, d: 23}
    ];

    const now = new Date(Date.now() + (new Date().getTimezoneOffset() + 480) * 60000);
    const updateTimeStr = `${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    const getNextAdjust = () => {
      for (const item of CALENDAR_2026) {
        const target = new Date(now.getFullYear(), item.m - 1, item.d, 23, 59, 59);
        if (target > now) {
          const totalHours = Math.floor((target - now) / (1000 * 60 * 60));
          const days = Math.floor(totalHours / 24);
          const hours = totalHours % 24;
          const dateStr = `${String(item.m).padStart(2, "0")}.${String(item.d).padStart(2, "0")} 24:00`;
          return { dateStr, days, hours, isUrgent: totalHours < 72, hasCountdown: true };
        }
      }
      return { dateStr: "待更新", isUrgent: false, hasCountdown: false };
    };

    const nextAdjust = getNextAdjust();
    const infoColor = nextAdjust.isUrgent ? COLOR_RED : COLOR_GOLD;
    
    let prices = { p92: null, p95: null, p98: null, diesel: null };
    let regionName = "";
    let trendInfo = "暂无数据";
    let trendColor = TEXT_SUB; 

    try {
      const _ck = `gas_${regionParam}`;
      const _c = ctx.storage.getJSON(_ck);
      if (_c && Date.now() - _c.t < 6*3600*1000) { prices = _c.prices; regionName = _c.regionName; trendInfo = _c.trendInfo; throw 'cached'; }
      const resp = await ctx.http.get(`http://m.qiyoujiage.com/${regionParam}.shtml`, { timeout: 5000 });
      const html = await resp.text();
      const titleMatch = html.match(/<title>([^_]+)_/);
      if (titleMatch) regionName = titleMatch[1].trim().replace(/(油价|实时|今日|最新|价格)/g, '').trim();
      
      const regPrice = /<dl>[\s\S]+?<dt>(.*油)<\/dt>[\s\S]+?<dd>(.*)\(元\)<\/dd>/gm;
      let m;
      while ((m = regPrice.exec(html)) !== null) {
        const val = parseFloat(m[2]);
        if (m[1].includes("92")) prices.p92 = val;
        if (m[1].includes("95")) prices.p95 = val;
        if (m[1].includes("98")) prices.p98 = val;
        if (m[1].includes("柴") || m[1].includes("0号")) prices.diesel = val;
      }
      
      if (SHOW_TREND) {
        const trendMatch = html.match(/<div class="tishi">[\s\S]*?<span>([^<]+)<\/span>[\s\S]*?<br\/>([\s\S]+?)<br\/>/);
        if (trendMatch) {
          const priceText = trendMatch[2];
          let adjustDate = "近期";
          const isUp = priceText.includes("上调");
          const isDown = priceText.includes("下调");
          const trendIcon = isUp ? "↑" : (isDown ? "↓" : "-");
          trendColor = isUp ? COLOR_RED : (isDown ? COLOR_TEAL : TEXT_MUTED);
          const allPrices = priceText.match(/[\d\.]+\s*元\/升/g);
          let amount = allPrices && allPrices.length > 0 ? (allPrices.length >= 2 ? `${allPrices[0].match(/[\d\.]+/)[0]}-${allPrices[1].match(/[\d\.]+/)[0]}` : `${allPrices[0].match(/[\d\.]+/)[0]}`) : "";
          trendInfo = `${trendIcon} ${amount}元/升`.trim();
        }
      }
    } catch (e) {
        if (e !== 'cached') { const _c2 = ctx.storage.getJSON(`gas_${regionParam}`); if (_c2) { prices=_c2.prices; regionName=_c2.regionName; trendInfo=_c2.trendInfo; } else trendInfo = "获取失败"; }
    }

    if (prices.p92) ctx.storage.setJSON(`gas_${regionParam}`, {t: Date.now(), prices, regionName, trendInfo});
    const priceItems = [
      { label: "92号", val: prices.p92, color: COLOR_GOLD },
      { label: "95号", val: prices.p95, color: COLOR_RED },
      { label: "98号", val: prices.p98, color: COLOR_BLUE },
      { label: "柴油", val: prices.diesel, color: COLOR_TEAL }
    ].filter(i => i.val);

    return {
      type: "widget", refreshAfter: new Date(Date.now()+6*3600*1000).toISOString(), padding: [14, 16],
      url: "hellobike://",
      backgroundColor: BG_MAIN, 
      children: [
        { type: "stack", direction: "row", alignItems: "center", children: [
            { type: "stack", direction: "row", alignItems: "center", gap: 6, children: [
                { type: "image", src: "sf-symbol:fuelpump.circle.fill", width: 16, height: 16, color: TEXT_MAIN },
                { type: "text", text: `${regionName || "查询中"}油价`, font: { size: 16, weight: "heavy", family: "rounded" }, textColor: TEXT_MAIN }
            ]},
            { type: "spacer" }, 
            { type: "stack", direction: "row", alignItems: "center", children: [
                { type: "text", text: "下轮调价: ", font: { size: 11, weight: "medium" }, textColor: infoColor },
                { type: "text", text: nextAdjust.dateStr.split(' ')[0], font: { size: 11, weight: "bold" }, textColor: infoColor },
                ...(nextAdjust.hasCountdown ? [
                    { type: "text", text: ` (${nextAdjust.days}d${nextAdjust.hours}h)`, font: { size: 11, weight: "bold" }, textColor: infoColor }
                ] : [])
            ]}
        ]},
        { type: 'spacer', length: 12 },
        {
          type: "stack", direction: "row", gap: 6,
          children: priceItems.map(row => ({
            type: "stack", direction: "column", alignItems: "center", flex: 1, padding: [10, 0], backgroundColor: BLOCK_BG, borderRadius: 12,
            children: [
              { type: "text", text: row.label, font: { size: 11, weight: "heavy" }, textColor: row.color },
              { type: "spacer", length: 4 },
              { type: "text", text: row.val?.toFixed(2) || "--", font: { size: 16, weight: "heavy", family: "rounded" }, textColor: TEXT_MAIN }
            ]
          }))
        },
        { type: 'spacer', length: 12 },
        {
          type: "stack", direction: "row", alignItems: "center",
          children: [
            { type: "stack", direction: "row", alignItems: "center", gap: 4, children: [
                { type: "image", src: "sf-symbol:arrow.triangle.2.circlepath", width: 11, height: 11, color: TEXT_MUTED },
                { type: "text", text: updateTimeStr, font: { size: 10, weight: 'bold' }, textColor: TEXT_MUTED }
            ]},
            { type: "spacer" },
            { type: "stack", direction: "row", alignItems: "center", gap: 2, children: [
                { type: "text", text: "趋势预估: ", font: { size: 10, weight: 'medium' }, textColor: TEXT_MUTED },
                { type: "text", text: trendInfo, font: { size: 10, weight: "bold" }, textColor: trendColor, lineLimit: 1, minScale: 0.7 }
            ]}
          ]
        }
      ]
    };
  } catch (err) {
    return {
      type: 'widget', padding: [14, 16],
      backgroundColor: { light: '#FFFFFF', dark: '#121212' }, 
      children: [
        { type: 'text', text: '油价异常', font: { size: 14, weight: 'heavy' }, textColor: '#FF453A' },
        { type: 'text', text: String(err), font: { size: 10 }, textColor: '#FF453A' }
      ]
    };
  }
}