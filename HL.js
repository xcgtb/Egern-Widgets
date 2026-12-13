// 北京时间黄历，农历和节气可离线计算。
export default async function(ctx) {
  const C = {
    bg: { light: '#FFFFFF', dark: '#121212' },
    cardBg: { light: '#F2F2F7', dark: '#1C1C1E' },
    bubbleBg: { light: '#8E8E9315', dark: '#FFFFFF15' },
    main: { light: '#1C1C1E', dark: '#FFFFFF' },
    sub: { light: '#48484A', dark: '#D1D1D6' },
    muted: { light: '#8E8E93', dark: '#8E8E93' },
    gold: { light: '#A26708', dark: '#FFD700' },
    yi: { light: '#16804A', dark: '#30D158' },
    ji: { light: '#FF3B30', dark: '#FF453A' },
    term: { light: '#34C759', dark: '#30D158' },
    holiday: { light: '#007AFF', dark: '#0A84FF' }
  };

  const hour = 3600000;
  const now = new Date(Date.now() + 8 * hour);
  const [Y, M, D] = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()];
  const WEEK = "日一二三四五六"[now.getUTCDay()];
  const P = n => n < 10 ? `0${n}` : n;

  // 每次渲染只计算一次农历年长度，避免节日倒计时按天重复累加。
  const yearStarts = [0];
  const Lunar = {
    info: [0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,0x06566,0x0d4a0,0x0ea50,0x06e95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557,0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0,0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x05ac0,0x0ab60,0x096d5,0x092e0,0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5,0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930,0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0,0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06b20,0x1a6c4,0x0aae0,0x092e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4,0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0,0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160,0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252,0x0d520],
    termNames: ["小寒","大寒","立春","雨水","惊蛰","春分","清明","谷雨","立夏","小满","芒种","夏至","小暑","大暑","立秋","处暑","白露","秋分","寒露","霜降","立冬","小雪","大雪","冬至"],
    getTerm(y, n) { return new Date((31556925974.7*(y-1900)+[0,21208,42467,63836,85337,107014,128867,150921,173149,195551,218072,240693,263343,285989,308563,331033,353350,375494,397447,419210,440795,462224,483532,504758][n-1]*60000)+Date.UTC(1900,0,6,2,5)).getUTCDate() },
    parse(y, m, d) {
      const days = (Date.UTC(y, m-1, d) - Date.UTC(1900, 0, 31)) / 86400000;
      while (yearStarts[yearStarts.length - 1] <= days && yearStarts.length <= this.info.length) {
        const bits = this.info[yearStarts.length - 1];
        let length = 348;
        for (let mask = 0x8000; mask > 0x8; mask >>= 1) if (bits & mask) length++;
        if (bits & 0xf) length += (bits & 0x10000) ? 30 : 29;
        yearStarts.push(yearStarts[yearStarts.length - 1] + length);
      }
      let index = yearStarts.length - 2;
      while (index > 0 && days < yearStarts[index]) index--;
      const lYear = 1900 + index, leap = this.info[index] & 0xf;
      let offset = days - yearStarts[index], i, temp = 0;
      let isLeap = false;
      for(i=1; i<13 && offset>0; i++) {
        if(leap>0 && i==(leap+1) && !isLeap) { --i; isLeap=true; temp = (this.info[lYear-1900] & 0x10000) ? 30 : 29; }
        else temp = (this.info[lYear-1900] & (0x10000 >> i)) ? 30 : 29;
        if(isLeap && i==(leap+1)) isLeap = false;
        offset -= temp;
      }
      if(offset==0 && leap>0 && i==leap+1) if(isLeap) isLeap=false; else { isLeap=true; --i; }
      if(offset<0) { offset+=temp; i--; }
      const lD = offset + 1;
      const gz = "甲乙丙丁戊己庚辛壬癸"[(lYear-4)%10] + "子丑寅卯辰巳午未申酉戌亥"[(lYear-4)%12];
      const ani = "鼠牛虎兔龙蛇马羊猴鸡狗猪"[(lYear-4)%12];
      const cnMonth = `${isLeap?"闰":""}${["正","二","三","四","五","六","七","八","九","十","冬","腊"][i-1]}月`;
      const cnDay = lD==10?"初十":lD==20?"二十":lD==30?"三十":["初","十","廿","卅"][Math.floor(lD/10)] + ["日","一","二","三","四","五","六","七","八","九","十"][lD%10];
      return { gz, ani, cn: `${cnMonth}${cnDay}` };
    }
  };

  const small = ctx.widgetFamily === "systemSmall";
  const count = small ? 1 : ctx.widgetFamily === "systemMedium" || !ctx.widgetFamily ? 4 : 5;
  const allTerms = [];
  [-1, 0, 1].forEach(offset => {
    for(let i=1; i<=24; i++) allTerms.push({ name: Lunar.termNames[i-1], date: Date.UTC(Y + offset, Math.floor((i-1)/2), Lunar.getTerm(Y + offset, i)) });
  });

  const todayMs = Date.UTC(Y, M-1, D);
  const todayTerm = allTerms.find(t => t.date === todayMs)?.name;
  let currentTerm = "", upcomingTerms = [];
  for (let i = 0; i < allTerms.length; i++) {
    const diff = Math.round((allTerms[i].date - todayMs) / 86400000);
    if (diff >= 0) {
      currentTerm = diff === 0 ? allTerms[i].name : allTerms[i-1].name;
      const startIdx = diff === 0 ? i + 1 : i;
      upcomingTerms = allTerms.slice(startIdx, startIdx + count).map(t => `${t.name} ${Math.round((t.date - todayMs) / 86400000)}天`);
      break;
    }
  }

  const obj = Lunar.parse(Y, M, D);
  const shichenStr = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"][Math.floor((now.getUTCHours() + 1) % 24 / 2)] + "时";
  // 月文件还包含相邻月份。优先用北京时间的年月日，oDate 是前一天的 UTC 时间。
  const dateKey = `${Y}-${P(M)}-${P(D)}`;
  const cacheKey = 'almanac.today';
  let apiData;
  try {
    const cached = ctx.storage?.getJSON(cacheKey);
    if (cached?.date === dateKey) apiData = cached.data;
  } catch {}
  if (!apiData) {
    try {
      const resp = await ctx.http.get(`https://raw.githubusercontent.com/zqzess/openApiData/main/calendar_new/${Y}/${Y}${P(M)}.json`, { timeout: 5000 });
      if (resp.status >= 400) throw new Error();
      const json = JSON.parse(await resp.text());
      const days = json.Result?.[0]?.DisplayData?.resultData?.tplData?.data?.almanac ?? json;
      if (Array.isArray(days)) {
        apiData = days.find(row => row && (
          Number(row.year) === Y && Number(row.month) === M && Number(row.day) === D ||
          row.date === dateKey
        ));
      } else {
        apiData = days[dateKey];
      }
      if (apiData) ctx.storage?.setJSON(cacheKey, { date: dateKey, data: apiData });
    } catch {}
  }
  const getVal = (...keys) => {
    for (const key of keys) {
      const value = apiData?.[key];
      if (Array.isArray(value)) return value.join(" ");
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  };
  const rawYi = getVal("yi", "Yi", "suit").replace(/\./g, " ");
  const rawJi = getVal("ji", "Ji", "avoid").replace(/\./g, " ");

  const stems = "甲乙丙丁戊己庚辛壬癸";
  const branches = "子丑寅卯辰巳午未申酉戌亥";
  const animals = "鼠牛虎兔龙蛇马羊猴鸡狗猪";

  let dOffset = Math.floor((Date.UTC(Y, M-1, D) - Date.UTC(2024, 0, 1)) / 86400000) % 60;
  if (dOffset < 0) dOffset += 60;

  const rawGzMonth = getVal("gzMonth", "gz_month") || "";
  const rawGzDate = getVal("gzDate", "gz_day") || (stems[dOffset % 10] + branches[dOffset % 12]);
  const ganzhiFull = rawGzMonth ? `${obj.gz}(${obj.ani})年 ${rawGzMonth}月 ${rawGzDate}日` : `${obj.gz}(${obj.ani})年 ${rawGzDate}日`;

  const cIndex = (dOffset + 54) % 60;
  const dZhi = dOffset % 12;
  const chongshaInfo = `冲${animals[(dZhi + 6) % 12]}(${stems[cIndex % 10]}${branches[cIndex % 12]})煞${["南","东","北","西"][dZhi % 4]}`;

  const todayHoliday = getVal("holiday", "festival", "festivalList", "jiejiari");

  const targetHolidays = [
    { name: "元旦", match: (m, d, l) => m === 1 && d === 1 },
    { name: "春节", match: (m, d, l) => l.cn === "正月初一" },
    { name: "清明", match: (m, d, l, year) => m === 4 && d === Lunar.getTerm(year, 7) },
    { name: "劳动", match: (m, d, l) => m === 5 && d === 1 },
    { name: "端午", match: (m, d, l) => l.cn === "五月初五" },
    { name: "中秋", match: (m, d, l) => l.cn === "八月十五" },
    { name: "国庆", match: (m, d, l) => m === 10 && d === 1 }
  ];

  let upcomingHolidays = [];
  let foundHolidays = new Set();
  for (let i = 1; i <= 365; i++) {
    let tempDate = new Date(todayMs + i * 86400000);
    let ty = tempDate.getUTCFullYear(), tm = tempDate.getUTCMonth() + 1, td = tempDate.getUTCDate();
    let tl = Lunar.parse(ty, tm, td);
    for (let h of targetHolidays) {
      if (!foundHolidays.has(h.name) && h.match(tm, td, tl, ty)) {
        upcomingHolidays.push(`${h.name} ${i}天`);
        foundHolidays.add(h.name);
      }
    }
    if (upcomingHolidays.length >= count) break;
  }

  const finalHolidayText = (todayHoliday ? `今日${todayHoliday} · ` : "") + upcomingHolidays.join(" · ");
  // 下一时辰或北京时间零点切换，接口暂不可用时半小时后重试。
  const h = now.getUTCHours();
  const nextHour = Math.min(24, h + 1 + h % 2);
  const refreshAfter = new Date(Math.min(todayMs + (nextHour - 8) * hour, Date.now() + (apiData ? 2 : 0.5) * hour)).toISOString();
  const root = { type: "widget", padding: [10, 12], url: "calshow://", backgroundColor: C.bg, refreshAfter };
  if (small) {
    const label = (text, size, textColor) => ({ type: "text", text, textColor, font: { size, weight: "bold" }, maxLines: 1, minScale: 0.7 });
    return { ...root, gap: 5, children: [
      label(`${M}月${D}日 周${WEEK} · ${shichenStr}`, 12, C.main),
      label(`${obj.cn} · ${currentTerm}`, 15, C.gold),
      { type: "spacer" },
      label("宜  " + (rawYi || "暂无数据"), 11, C.yi),
      label("忌  " + (rawJi || "暂无数据"), 11, C.ji),
      { type: "spacer" },
      label(finalHolidayText, 11, C.holiday)
    ] };
  }
  return {
    ...root,
    children: [
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 4,
        children: [
          { type: 'image', src: 'sf-symbol:calendar.circle.fill', color: C.main, width: 14, height: 14 },
          { type: 'text', text: `${Y}年${M}月${D}日`, font: { size: 13, weight: 'heavy' }, textColor: C.main, minScale: 0.8 },
          { type: 'spacer' },
          { type: 'text', text: shichenStr, font: { size: 11, weight: 'bold' }, textColor: C.muted, minScale: 0.8 }
        ]
      },
      { type: 'spacer', length: 6 },
      {
        type: 'stack', direction: 'row', alignItems: 'center', gap: 8,
        children: [
          {
            type: 'stack', direction: 'column', alignItems: 'center', justifyContent: 'center',
            backgroundColor: C.cardBg, borderRadius: 10, padding: [4, 4],
            children: [
              { type: 'text', text: `周${WEEK}`, font: { size: 10, weight: 'bold' }, textColor: C.holiday, maxLines: 1, minScale: 0.6 },
              { type: 'spacer', length: 1 },
              { type: 'text', text: `${D}`, font: { size: 22, weight: 'heavy', family: 'rounded' }, textColor: C.main, maxLines: 1, minScale: 0.6 },
              { type: 'spacer', length: 1 },
              { type: 'text', text: obj.cn, font: { size: 10, weight: 'bold' }, textColor: C.gold, maxLines: 1, minScale: 0.6 }
            ]
          },
          {
            type: 'stack', direction: 'column', gap: 3, flex: 1,
            children: [
              { type: 'text', text: `${ganzhiFull} · ${todayTerm ? `今日${todayTerm}` : `当前${currentTerm}`}`, font: { size: 11, weight: 'bold' }, textColor: C.gold, minScale: 0.6 },
              {
                type: 'stack', direction: 'row', alignItems: 'start', gap: 4,
                children: [
                  { type: 'stack', width: 16, alignItems: 'center', backgroundColor: C.yi, borderRadius: 4, padding: [1, 0], children: [{ type: 'text', text: "宜", font: { size: 9, weight: 'heavy' }, textColor: '#FFFFFF' }] },
                  { type: 'text', text: rawYi || "暂无数据", font: { size: 11, weight: 'medium' }, textColor: C.sub, maxLines: 2, flex: 1, minScale: 0.75 }
                ]
              },
              {
                type: 'stack', direction: 'row', alignItems: 'start', gap: 4,
                children: [
                  { type: 'stack', width: 16, alignItems: 'center', backgroundColor: C.ji, borderRadius: 4, padding: [1, 0], children: [{ type: 'text', text: "忌", font: { size: 9, weight: 'heavy' }, textColor: '#FFFFFF' }] },
                  { type: 'text', text: rawJi || "暂无数据", font: { size: 11, weight: 'medium' }, textColor: C.sub, maxLines: 2, flex: 1, minScale: 0.75 }
                ]
              },
              {
                type: 'stack', direction: 'row', alignItems: 'center', gap: 4,
                children: [
                  { type: 'stack', width: 16, alignItems: 'center', children: [{ type: 'image', src: 'sf-symbol:flame.fill', color: C.ji, width: 11, height: 11 }] },
                  { type: 'text', text: chongshaInfo, font: { size: 11, weight: 'medium' }, textColor: C.sub, minScale: 0.7 },
                  { type: 'spacer' }
                ]
              }
            ]
          }
        ]
      },
      { type: 'spacer', length: 6 },
      {
        type: 'stack', direction: 'column', gap: 6, padding: [7, 8], backgroundColor: C.bubbleBg, borderRadius: 8,
        children: [
          {
            type: 'stack', direction: 'row', alignItems: 'start', gap: 4,
            children: [
              { type: 'image', src: 'sf-symbol:leaf.fill', color: C.term, width: 11, height: 11 },
              { type: 'text', text: upcomingTerms.join(" · "), font: { size: 10, weight: 'medium' }, textColor: C.sub, maxLines: 1, flex: 1, minScale: 0.7 }
            ]
          },
          {
            type: 'stack', direction: 'row', alignItems: 'start', gap: 4,
            children: [
              { type: 'image', src: 'sf-symbol:paperplane.fill', color: C.holiday, width: 11, height: 11 },
              { type: 'text', text: finalHolidayText, font: { size: 10, weight: 'medium' }, textColor: C.sub, maxLines: 1, flex: 1, minScale: 0.7 }
            ]
          }
        ]
      }
    ]
  };
}
