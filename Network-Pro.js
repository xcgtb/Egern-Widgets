// 网络诊断，站点检测仅表示连通性和观测到的区域。
export default async function(ctx) {
  // 1. 统一 UI 规范颜色 (全局 C 对象)
  const C = {
    bg: { light: '#FFFFFF', dark: '#121212' },
    barBg: { light: '#0000001A', dark: '#FFFFFF22' },
    text: { light: '#1C1C1E', dark: '#FFFFFF' },
    dim: { light: '#8E8E93', dark: '#8E8E93' },

    cpu: { light: '#007AFF', dark: '#0A84FF' },      // 用于左侧本地列
    mem: { light: '#AF52DE', dark: '#BF5AF2' },      // 用于右侧代理列
    disk: { light: '#FF9500', dark: '#FF9F0A' },     // 用于中危/机房
    netRx: { light: '#34C759', dark: '#30D158' },    // 住宅与较低风险分
    netTx: { light: '#5856D6', dark: '#5E5CE6' },

    yellow: { light: '#FFCC00', dark: '#FFD60A' },
    red: { light: '#FF3B30', dark: '#FF453A' }
  };

  const safeParse = (text) => {
    try { return JSON.parse(text) || {}; } catch { return {}; }
  };

  // IP 地址动态缩短优化函数（防止 IPv6 挤压字号）
  const fmtIP = (ip) => {
    if (!ip || typeof ip !== 'string') return "获取失败";
    if (ip.includes(':') && ip.length > 16) {
      const parts = ip.split(':');
      return parts.length > 2 ? `${parts[0]}:${parts[1]}...${parts[parts.length - 1]}` : ip;
    }
    return ip;
  };

  const fmtProxyISP = (isp) => {
    if (!isp) return "未知";
    let s = String(isp);
    return s.length > 11 ? s.substring(0, 11) + "..." : s;
  };

  // 只接受 ISO 3166-1 两字母地区代码，排除 XX、ZZ、语言标记等占位值。
  const codes = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' '));
  function getFlag(code) {
    if (typeof code !== 'string') return '';
    const cc = code.toUpperCase();
    if (!codes.has(cc)) return '';
    return String.fromCodePoint(...cc.split('').map(c => 127397 + c.charCodeAt()));
  }

  const small = ctx.widgetFamily === "systemSmall";
  const checkServices = !small && !/^(false|off|0)$/i.test(String(ctx.env?.CHECK_SERVICES ?? true).trim());
  const policy = String(ctx.env?.NETWORK_POLICY || '').trim();
  // 默认遵循用户分流。指定策略时，出口与六项站点检查使用同一策略，IPIP 保留原分流。
  const get = (url, timeout, usePolicy = true) => ctx.http.get(url, {
    timeout, credentials: "omit", redirect: "manual",
    headers: { "Cache-Control": "no-cache", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
    ...(usePolicy && policy ? { policy } : {})
  });

  // 2. 获取本地网络状态
  const d = ctx.device || {};
  const isWifi = !!d.wifi?.ssid;
  let netName = "未知", netIcon = "antenna.radiowaves.left.and.right";

  const netInfo = (typeof $network !== 'undefined') ? $network : (ctx.network || {});
  let localIp = netInfo.v4?.primaryAddress || d.ipv4?.address || d.ipv6?.address || "获取失败";
  let gateway = netInfo.v4?.primaryRouter || d.ipv4?.gateway || "无网关";

  if (isWifi) {
    netName = d.wifi.ssid;
    netIcon = "wifi";
  } else if (d.cellular?.radio) {
    const radioMap = { "GPRS": "2.5G", "EDGE": "2.75G", "WCDMA": "3G", "LTE": "4G", "NR": "5G", "NRNSA": "5G" };
    const cellType = radioMap[d.cellular.radio.toUpperCase().replace(/\s+/g, "")] || d.cellular.radio;
    netName = cellType;
    gateway = "蜂窝内网";
  }

  // 左右两列分别显示查询站实际看到的地址，耗时包含 HTTP 请求与响应体读取。
  function validIP(ip) {
    if (typeof ip !== "string" || ip.length > 45) return false;
    const v4 = value => value.split('.').length === 4 &&
      value.split('.').every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) < 256);
    if (!ip.includes(':')) return v4(ip);
    const last = ip.slice(ip.lastIndexOf(':') + 1);
    if (last.includes('.') && v4(last)) ip = ip.slice(0, -last.length) + '0:0';
    const halves = ip.split('::');
    const parts = halves.flatMap(h => h ? h.split(':') : []);
    return parts.every(h => /^[a-f\d]{1,4}$/i.test(h)) &&
      (halves.length === 1 ? parts.length === 8 : halves.length === 2 && parts.length < 8);
  }

  async function queryIP(url, parse, usePolicy = true) {
    try {
      const start = Date.now();
      const res = await get(url, 3500, usePolicy);
      if (res.status !== 200) return null;
      const data = parse(await res.text());
      if (!validIP(data?.ip)) return null;
      return { ...data, time: Math.max(0, Date.now() - start) + ' ms' };
    } catch { return null; }
  }
  const local = () => queryIP('https://myip.ipip.net/json', text => {
    const { ret, data } = JSON.parse(text);
    if (ret !== 'ok') return null;
    const location = Array.isArray(data?.location) ? data.location : [];
    const loc = location.slice(1, 3).join(" ").trim();
    return { ip: data?.ip, loc: loc || location[0] || "未知" };
  }, false);
  async function exitInfo() {
    // 同一次响应提供 IP、归属地与风险，避免拼接不同分流或双栈出口。
    const pure = await queryIP('https://my.ippure.com/v1/info', JSON.parse);
    if (pure && !pure.error) return pure;
    const fallback = await queryIP('https://ipapi.co/json/', JSON.parse);
    if (fallback && !fallback.error) {
      const { ip, time, country_code, country_name, city, org, asn } = fallback;
      return { ip, time, countryCode: country_code, country: country_name, city, asOrganization: org, asn };
    }
    return await queryIP('https://ident.me/', text => ({ ip: text.trim() })) || {};
  }

  // 只判定匿名入口页。旗帜表示本次网页上下文报告的地区，绝不从其他站点推断。
  const UNKNOWN = '—', RESTRICTED = '🚫', PAGE = '✅';
  const header = (res, key) => {
    const h = res.headers;
    return h?.get?.(key) || h?.[key] || h?.[Object.keys(h || {}).find(k => k.toLowerCase() === key)] || '';
  };
  const scriptData = (html, id) => {
    const match = html.match(new RegExp('<script\\b[^>]*\\bid=["\\x27]' + id + '["\\x27][^>]*>([\\s\\S]*?)</script>', 'i'));
    return safeParse(match?.[1]);
  };
  const sites = [
    {
      url: 'https://www.netflix.com/',
      inspect(html, title) {
        if (!/\bNetflix\b/i.test(title) || !/data-uia=["'](?:nmhp-|header-login-link|n-logo)/i.test(html)) return UNKNOWN;
        const match = html.match(/"requestCountry"\s*:\s*(\{[^{}]{1,800}\})/);
        const country = safeParse(match?.[1]);
        if (country.status && country.status !== 'ALLOW') return UNKNOWN;
        return country.status === 'ALLOW' ? getFlag(country.id) || PAGE : PAGE;
      }
    },
    {
      url: 'https://www.disneyplus.com/',
      inspect(html, title) {
        const page = scriptData(html, '__NEXT_DATA__').props?.pageProps;
        if (!/Disney\+/i.test(title) || !page) return UNKNOWN;
        // region 可能是营销站点的市场代码，location 才是本次请求的地区。
        if (page.pageId !== 'welcome' || page.hasContent === false) return UNKNOWN;
        return getFlag(page.location) || PAGE;
      }
    },
    {
      url: 'https://www.tiktok.com/explore',
      inspect(html, title) {
        const context = scriptData(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__').__DEFAULT_SCOPE__?.['webapp.app-context'];
        if (!/TikTok/i.test(title) || !context?.appId) return UNKNOWN;
        return getFlag(context.region) || PAGE;
      }
    },
    {
      url: 'https://chatgpt.com/',
      inspect(html, title) {
        const bootstrap = scriptData(html, 'client-bootstrap');
        if (!/^ChatGPT$/i.test(title) || !bootstrap.authStatus) return UNKNOWN;
        return getFlag(bootstrap.statsigContext?.country) || PAGE;
      }
    },
    {
      url: 'https://claude.ai/login',
      inspect(html, title) {
        return /\bClaude\b/i.test(title) && /<input\b[^>]*(?:type|name)=["']email["']|<form\b[^>]*action=["'][^"']*login|<button\b[^>]*>[^<]*(?:Continue with Google|使用 Google 继续)/i.test(html) ? PAGE : UNKNOWN;
      }
    },
    {
      url: 'https://gemini.google.com/app',
      inspect(html, title) {
        return /Gemini/i.test(title) && /<(?:chat-app-orchestrator|bard-app)\b/i.test(html) ? PAGE : UNKNOWN;
      }
    }
  ];

  async function check(site) {
    let url = site.url;
    const origin = url.match(/^https:\/\/[^/]+/)[0];
    const deadline = Date.now() + 7000;
    try {
      for (let hop = 0; hop <= 2; hop++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        const res = await get(url, Math.min(4500, remaining));
        if (String(header(res, 'cf-mitigated')).toLowerCase() === 'challenge') return UNKNOWN;
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const location = String(header(res, 'location')).trim();
          const next = /^\/[^/]/.test(location) || location === "/" ? origin + location : location;
          if (!next.startsWith(origin + '/') || /[\\\s]/.test(next) || next === url) return UNKNOWN;
          const path = next.slice(origin.length).split(/[?#]/)[0];
          if (/\/(?:captcha|challenge|consent|faq|sorry|error)(?:\/|$)/i.test(path)) return UNKNOWN;
          if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:unsupported-country|region-blocked)\/?$/i.test(path)) return RESTRICTED;
          url = next;
          continue;
        }
        if (![200, 401, 403, 451].includes(res.status)) return UNKNOWN;
        const html = await res.text();
        if (!html || Date.now() > deadline) return UNKNOWN;
        const title = html.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || '';
        if (/just a moment|verify|captcha|access denied|security check|请稍候|安全验证/i.test(title) ||
            /(?:window\._cf_chl_opt\b|id=["'](?:challenge-form|captcha_container|captcha-verify-container)["'])/i.test(html)) return UNKNOWN;
        // 错误文案须在可见内容或实际错误对象中；翻译表和脚本常同时含成功与失败文案。
        const error = html.trimStart().startsWith('{') ? safeParse(html).error : null;
        const visible = html.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
          .replace(/<[^>]+>/g, ' ').replace(/&(?:#39|apos);/gi, "'").replace(/\s+/g, " ").slice(0, 3000);
        if (/(?:verify you are human|checking your browser|请完成人机验证|请完成安全验证)/i.test(visible)) return UNKNOWN;
        if (error?.code === 'unsupported_country_region_territory' ||
            /(?:not available|unavailable|isn['’]t available)(?: to watch)? in (?:your |this |the )?(?:current )?(?:country|region|location|territory)|(?:所在|当前)(?:国家|地区|区域).{0,10}(?:不可用|不支持|尚未开放)|(?:不支持|无法在|暂不适用于)您?所在的?(?:国家|地区)/i.test(visible)) return RESTRICTED;
        if (res.status !== 200 || !title) return UNKNOWN;
        return site.inspect(html, title);
      }
    } catch {}
    return UNKNOWN;
  }

  const [localData, fullData, results] = await Promise.all([
    local(), exitInfo(), checkServices ? Promise.all(sites.map(check)) : []
  ]);
  const cc = String(fullData.countryCode || "").toUpperCase();

  // 国家/地区高级映射字典
  const ccMap = {
    "CN": "中国", "HK": "香港", "MO": "澳门", "TW": "台湾", "SG": "新加坡",
    "JP": "日本", "KR": "韩国", "MY": "马来西亚", "TH": "泰国", "VN": "越南",
    "PH": "菲律宾", "ID": "印尼", "IN": "印度", "AU": "澳大利亚", "NZ": "新西兰",
    "KH": "柬埔寨", "LA": "老挝", "MM": "缅甸", "PK": "巴基斯坦", "BD": "孟加拉",
    "LK": "斯里兰卡", "KZ": "哈萨克斯坦", "UZ": "乌兹别克斯坦", "FJ": "斐济",
    "US": "美国", "CA": "加拿大", "MX": "墨西哥", "BR": "巴西", "AR": "阿根廷",
    "CL": "智利", "CO": "哥伦比亚", "PE": "秘鲁", "UY": "乌拉圭", "PA": "巴拿马",
    "UK": "英国", "GB": "英国", "DE": "德国", "FR": "法国", "NL": "荷兰",
    "RU": "俄罗斯", "IT": "意大利", "ES": "西班牙", "CH": "瑞士", "SE": "瑞典",
    "NO": "挪威", "FI": "芬兰", "DK": "丹麦", "IE": "爱尔兰", "BE": "比利时",
    "AT": "奥地利", "PL": "波兰", "CZ": "捷克", "HU": "匈牙利", "RO": "罗马尼亚",
    "UA": "乌克兰", "TR": "土耳其", "GR": "希腊", "PT": "葡萄牙", "BG": "保加利亚",
    "EE": "爱沙尼亚", "LV": "拉脱维亚", "LT": "立陶宛", "LU": "卢森堡", "IS": "冰岛",
    "SK": "斯洛伐克", "SI": "斯洛文尼亚", "HR": "克罗地亚", "RS": "塞尔维亚", "CY": "塞浦路斯",
    "AE": "阿联酋", "SA": "沙特", "IL": "以色列", "ZA": "南非", "EG": "埃及",
    "MA": "摩洛哥", "KW": "科威特", "QA": "卡塔尔", "OM": "阿曼", "BH": "巴林",
    "NG": "尼日利亚", "KE": "肯尼亚", "GH": "加纳", "DZ": "阿尔及利亚"
  };

  // 核心云机房城市高级汉化字典
  const cityMap = {
    "tokyo": "东京", "osaka": "大阪", "nagoya": "名古屋", "fukuoka": "福冈",
    "hong kong": "香港", "hongkong": "香港", "taipei": "台北", "hsinchu": "新竹",
    "singapore": "新加坡", "seoul": "首尔", "incheon": "仁川", "macau": "澳门",
    "bangkok": "曼谷", "kuala lumpur": "吉隆坡", "manila": "马尼拉", "jakarta": "雅加达",
    "ho chi minh city": "胡志明市", "hanoi": "河内", "phnom penh": "金边",
    "mumbai": "孟买", "bangalore": "班加罗尔", "chennai": "金奈", "new delhi": "新德里",
    "sydney": "悉尼", "melbourne": "墨尔本", "brisbane": "布里斯班", "perth": "珀斯",
    "los angeles": "洛杉矶", "san francisco": "旧金山", "new york": "纽约",
    "seattle": "西雅图", "sanjose": "圣何塞", "san jose": "圣何塞", "santa clara": "圣克拉拉",
    "chicago": "芝加哥", "miami": "迈阿密", "ashburn": "阿什本", "oregon": "俄勒冈",
    "dallas": "达拉斯", "atlanta": "亚特兰大", "phoenix": "凤凰城", "houston": "休斯敦",
    "denver": "丹佛", "salt lake city": "盐湖城", "las vegas": "拉斯维加斯", "boston": "波士顿",
    "toronto": "多伦多", "montreal": "蒙特利尔", "vancouver": "温哥华", "mexico city": "墨西哥城",
    "sao paulo": "圣保罗", "rio de janeiro": "里约热内卢", "buenos aires": "布宜诺斯艾利斯", "santiago": "圣地亚哥",
    "frankfurt": "法兰克福", "london": "伦敦", "paris": "巴黎", "amsterdam": "阿姆斯特丹",
    "manchester": "曼彻斯特", "berlin": "柏林", "munich": "慕尼黑", "hamburg": "汉堡",
    "marseille": "马赛", "milan": "米兰", "rome": "罗马", "madrid": "马德里", "barcelona": "巴塞罗那",
    "zurich": "苏黎世", "geneva": "日内瓦", "stockholm": "斯德哥尔摩", "oslo": "奥斯陆",
    "helsinki": "赫尔辛基", "copenhagen": "哥本哈根", "dublin": "都柏林", "brussels": "布鲁塞尔",
    "vienna": "维也纳", "warsaw": "华沙", "prague": "布拉格", "budapest": "布达佩斯",
    "moscow": "莫斯科", "st petersburg": "圣彼得堡", "saint petersburg": "圣彼得堡",
    "kiev": "基辅", "kyiv": "基辅", "istanbul": "伊斯坦布尔", "lisbon": "里斯本",
    "dubai": "迪拜", "abu dhabi": "阿布扎比", "riyadh": "利雅得", "jeddah": "吉达",
    "tel aviv": "特拉维夫", "johannesburg": "约翰内斯堡", "cape town": "开普敦", "cairo": "开罗"
  };

  const cityName = String(fullData.city || "");
  const cnCountry = ccMap[cc.toUpperCase()] || fullData.country || "未知";
  const cnCity = cityMap[cityName.toLowerCase()] || cityName;

  const finalLocationString = (cnCountry === cnCity || cnCity === "") ? cnCountry : `${cnCountry} ${cnCity}`;

  const finalProxy = {
    ip: fullData.ip,
    loc: `${getFlag(cc)} ${finalLocationString}`.trim(),
    isp: fmtProxyISP(fullData.asOrganization || fullData.asn)
  };

  const isRes = fullData.isResidential;
  let nativeText = "未知", nativeIc = "questionmark.circle.fill", nativeCol = C.dim;
  if (isRes === true) { nativeText = "住宅 IP"; nativeIc = "house.fill"; nativeCol = C.netRx; }
  else if (isRes === false) { nativeText = "非住宅 IP"; nativeIc = "building.2.fill"; nativeCol = C.disk; }

  const risk = fullData.fraudScore;
  const validScore = typeof risk === 'number' && Number.isFinite(risk) && risk >= 0 && risk <= 100;
  const riskTxt = validScore ? `${risk} / 100` : '无数据';
  const riskCol = !validScore ? C.dim : risk >= 70 ? C.red : risk >= 30 ? C.disk : C.netRx;
  const riskIc = !validScore ? "questionmark.circle.fill" : risk >= 70 ? "xmark.shield.fill" :
    risk >= 30 ? "exclamationmark.triangle.fill" : "checkmark.shield.fill";

  const serviceLine = (names, offset) => names.map((name, i) => name + " " + results[i + offset]).join("  ");
  const textVideo = serviceLine(["NF", "DP", "TK"], 0);
  const textAI = serviceLine(["GPT", "CL", "GM"], 3);

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const TIME_COL = C.dim;
  const localDelay = localData?.time || "—", proxyDelay = fullData.time || "—";
  const localLabel = "IPIP";

  // 6. 抗挤压自适应网格行组件
  const Row = (ic, icCol, label, val, valCol) => ({
    type: 'stack', direction: 'row', alignItems: 'center', gap: 5,
    children: [
      { type: 'image', src: `sf-symbol:${ic}`, color: icCol, width: 11, height: 11 },
      { type: 'text', text: label, font: { size: 10.5, weight: 'regular' }, textColor: C.dim, maxLines: 1, minScale: 0.85 },
      { type: 'spacer' },
      { type: 'text', text: val, font: { size: 10.5, weight: 'medium' }, textColor: valCol, maxLines: 1, minScale: 0.75 }
    ]
  });

  const root = { type: 'widget', padding: 12, backgroundColor: C.bg, refreshAfter: new Date(Date.now() + 10 * 60000).toISOString() };
  if (small) return {
    ...root, gap: 6, children: [
      Row(netIcon, C.cpu, "网络", netName, C.text),
      Row("globe", C.cpu, localLabel, fmtIP(localData?.ip), C.text),
      Row("timer", C.cpu, "耗时", localDelay, C.text),
      { type: "stack", height: 1, backgroundColor: C.barBg },
      Row("paperplane.fill", C.mem, "出口", fmtIP(finalProxy.ip), C.text),
      Row("mappin", C.mem, "落地", finalProxy.loc, C.text),
      Row("timer", C.mem, "耗时", proxyDelay, C.text)
    ]
  };
  return {
    ...root,
    children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
          { type: 'image', src: 'sf-symbol:waveform.path.ecg', color: C.text, width: 16, height: 16 },
          { type: 'text', text: '网络诊断雷达', font: { size: 14, weight: 'bold' }, textColor: C.text },
          { type: 'spacer' },
          ...(checkServices ? [{ type: 'text', text: '网页地区与连通性', font: { size: 9, weight: 'medium' }, textColor: C.dim, maxLines: 1, minScale: 0.8 }] : []),
          { type: 'text', text: timeStr, font: { size: 10, weight: 'medium' }, textColor: TIME_COL }
      ]},
      { type: 'spacer', length: 7 },

      { type: 'stack', direction: 'row', gap: 10, children: [
          // 【左边栏】：本地网络
          { type: 'stack', direction: 'column', gap: checkServices ? 3 : 5, flex: 1, children: [
              Row(netIcon, C.cpu, "环境", netName, C.text),
              Row("wifi.router.fill", C.cpu, "网关", gateway, C.text),
              Row("iphone", C.cpu, "内网", fmtIP(localIp), C.text),
              Row("globe.asia.australia.fill", C.cpu, localLabel, fmtIP(localData?.ip), C.text),
              Row("map.fill", C.cpu, "位置", localData?.loc || "未知", C.text),
              Row("timer", C.cpu, "耗时", localDelay, C.text),
              ...(checkServices ? [Row("play.tv.fill", C.cpu, "视频", textVideo, C.text)] : [])
          ]},

          // 中央垂直分割线
          { type: 'stack', width: 0.5, backgroundColor: C.barBg },

          // 【右边栏】：中转代理出口
          { type: 'stack', direction: 'column', gap: checkServices ? 3 : 5, flex: 1, children: [
              Row("paperplane.fill", C.mem, "出口", fmtIP(finalProxy.ip), C.text),
              Row("mappin.and.ellipse", C.mem, "落地", finalProxy.loc, C.text),
              Row("server.rack", C.mem, "机构", finalProxy.isp, C.text),
              Row(nativeIc, nativeCol, "属性", nativeText, C.text),
              Row(riskIc, riskCol, "风险", riskTxt, riskCol),
              Row("timer", C.mem, "耗时", proxyDelay, C.text),
              ...(checkServices ? [Row("cpu", C.mem, "AI", textAI, C.text)] : [])
          ]}
      ]},
      { type: 'spacer' }
    ]
  };
}
