/**
 * ====================================================================
 * 🖥️ Server Monitor Widget Pro (白底系统风)
 * ====================================================================
 *
 * 环境配置 (ctx.env):
 * ------------------------
 * SERVER_HOST     : 服务器 IP 或域名 (必填)
 * SERVER_USER     : SSH 用户名 (默认 root)
 * SERVER_PORT     : SSH 端口 (默认 22)
 * SERVER_PASSWORD : SSH 密码 (与 SERVER_KEY 二选一)
 * SERVER_KEY      : SSH 私钥 (可直接粘贴, 自动修复格式)
 * WIDGET_NAME     : 显示名称 (可选)
 * REFRESH_MINUTES : 刷新间隔分钟 (默认 10, 范围 5-60)
 *
 * 流量统计 (准确性从高到低, 自动选择):
 * ------------------------
 * 1. 商家 API: Evoxt (EVOXT_USERNAME + EVOXT_PUBLIC_KEY + EVOXT_PRIVATE_KEY,
 *    在 Evoxt 控制台 API 凭据页获取, 并把服务器公网 IP 加入授权 IP 列表;
 *    请求经 SSH 从服务器发出, 来源 IP 固定) 或搬瓦工 (BWH_VEID + BWH_API_KEY)
 * 2. 服务器上的 vnStat: 装了就自动用 (守护进程持续记录, 重启不丢;
 *    记得把 /etc/vnstat.conf 的 MonthRotate 设成流量重置日)
 * 3. 本地持久累计: 只统计默认路由网卡, 每次刷新累加增量并存本地,
 *    服务器重启/改流量上限都不会清零已用流量
 *
 * TRAFFIC_LIMIT   : 每月流量上限 GB (默认 2000)
 * RESET_DAY       : 每月流量重置日 (默认 1)
 * TRAFFIC_MODE    : total=上下行合计(默认) / out=只算出站 / in=只算入站
 * TRAFFIC_OFFSET_GB: 本期校准偏移 GB (默认 0)。中途接入统计时, 把商家
 *    面板已用量与本组件差值填这里对齐; 只对当前周期生效, 下期自动失效
 * ====================================================================
 */
export default async function (ctx) {
  const env = ctx.env || {};
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const cfg = {
    widgetName: env.WIDGET_NAME || 'My Node',
    host: env.SERVER_HOST || '',
    port: Number(env.SERVER_PORT) || 22,
    username: env.SERVER_USER || 'root',
    password: env.SERVER_PASSWORD || '',
    privateKey: env.SERVER_KEY || '',
    evoxtUser: env.EVOXT_USERNAME || '',
    evoxtPub: env.EVOXT_PUBLIC_KEY || '',
    evoxtPriv: env.EVOXT_PRIVATE_KEY || '',
    evoxtIp: env.EVOXT_SERVER_IP || '',
    bwhVeid: env.BWH_VEID || '',
    bwhApiKey: env.BWH_API_KEY || '',
    trafficLimitGB: Number(env.TRAFFIC_LIMIT) > 0 ? Number(env.TRAFFIC_LIMIT) : 2000,
    resetDay: clamp(Math.round(Number(env.RESET_DAY)) || 1, 1, 31),
    trafficMode: ['out', 'in'].includes(env.TRAFFIC_MODE) ? env.TRAFFIC_MODE : 'total',
    offsetGB: Number(env.TRAFFIC_OFFSET_GB) || 0,
    refreshMin: clamp(Math.round(Number(env.REFRESH_MINUTES)) || 10, 5, 60),
  };
  const storeKey = (kind) => `probe_${kind}_${cfg.host}_${cfg.port}`;

  const C = {
    bg: { light: '#FFFFFF', dark: '#121212' },
    barBg: { light: '#0000001A', dark: '#FFFFFF22' },
    text: { light: '#1C1C1E', dark: '#FFFFFF' },
    dim: { light: '#8E8E93', dark: '#8E8E93' },
    cpu: { light: '#007AFF', dark: '#0A84FF' },
    mem: { light: '#AF52DE', dark: '#BF5AF2' },
    disk: { light: '#FF9500', dark: '#FF9F0A' },
    green: { light: '#34C759', dark: '#30D158' },
    orange: { light: '#FF9500', dark: '#FF9F0A' },
    red: { light: '#FF3B30', dark: '#FF453A' },
  };
  // 占用过高时变色告警, 平时保持各指标原色
  const pctColor = (base, pct, warn = 85, crit = 95) =>
    pct >= crit ? C.red : pct >= warn ? C.orange : base;
  const trafficColor = (pct) => pctColor(C.green, pct, 60, 85);

  const fmtBytes = (b) => {
    b = Math.max(0, Number(b) || 0);
    const units = ['B', 'K', 'M', 'G', 'T'];
    let v = b, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const s = i === 0 ? String(Math.round(v))
      : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s + units[i];
  };
  // 流量按二进制 GB 显示, 与 Evoxt 面板口径一致
  const fmtTraffic = (b) => {
    const gb = Math.max(0, Number(b) || 0) / 1024 ** 3;
    if (gb >= 1000) return (gb / 1000).toFixed(2) + 'T';
    return (gb >= 10 ? gb.toFixed(1).replace(/\.0$/, '') : gb.toFixed(2)) + 'G';
  };

  // 当前流量周期的起止 (resetDay 超过当月天数时按月末)
  const periodOf = (now, resetDay) => {
    const startIn = (y, m) => new Date(y, m, Math.min(resetDay, new Date(y, m + 1, 0).getDate()));
    let start = startIn(now.getFullYear(), now.getMonth());
    if (now < start) start = startIn(now.getFullYear(), now.getMonth() - 1);
    const next = startIn(start.getFullYear(), start.getMonth() + 1);
    return { start, next, id: `${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}` };
  };

  let d;
  try {
    if (!cfg.host) throw new Error('未配置 SERVER_HOST');

    // 私钥格式修复: 允许无换行直接粘贴
    let finalKey = cfg.privateKey;
    if (finalKey && typeof finalKey === 'string') {
      const raw = finalKey.trim();
      const head = raw.match(/-----BEGIN [A-Z ]+-----/);
      const foot = raw.match(/-----END [A-Z ]+-----/);
      if (head && foot) {
        const body = raw.slice(raw.indexOf(head[0]) + head[0].length, raw.indexOf(foot[0])).replace(/\s+/g, '');
        finalKey = `${head[0]}\n${(body.match(/.{1,64}/g) || []).join('\n')}\n${foot[0]}`;
      } else {
        finalKey = raw.replace(/\\n/g, '\n');
      }
    }

    // IP/地区基本不变, 缓存 7 天, 省掉每次刷新在服务器上 curl ip-api
    const locCache = ctx.storage.getJSON(storeKey('loc'));
    const locFresh = locCache && Date.now() - locCache.ts < 7 * 86400e3;

    // 搬瓦工 API 与 SSH 并行, 不互相等
    const bwhPromise = (cfg.bwhVeid && cfg.bwhApiKey)
      ? ctx.http.get(
          `https://api.64clouds.com/v1/getServiceInfo?veid=${encodeURIComponent(cfg.bwhVeid)}&api_key=${encodeURIComponent(cfg.bwhApiKey)}`,
          { timeout: 4000 },
        ).then((r) => r.json()).catch(() => null)
      : Promise.resolve(null);

    const session = await ctx.ssh.connect({
      host: cfg.host, port: cfg.port, username: cfg.username,
      ...(finalKey ? { privateKey: finalKey } : { password: cfg.password }),
      timeout: 6000,
    });

    // 只认默认路由网卡 (公网口), 私网/管理口如 eth1、docker0 都不算流量
    const netCmd = 'IF=$(ip route show default 2>/dev/null | awk \'{print $5; exit}\'); '
      + '[ -z "$IF" ] && IF=eth0; '
      + 'awk -v i="$IF:" \'$1==i{print $2, $10}\' /proc/net/dev; echo "$IF"';
    const sampleCmd = `date +%s%N; head -1 /proc/stat; ${netCmd}`;
    // Evoxt API 经 SSH 从服务器发出: 授权 IP 只需填服务器公网 IP, 不受手机 IP 变化影响
    const b64 = (str) => {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      let out = '';
      for (let i = 0; i < str.length; i += 3) {
        const a = str.charCodeAt(i), b = str.charCodeAt(i + 1), c = str.charCodeAt(i + 2);
        out += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)]
          + (isNaN(b) ? '=' : chars[((b & 15) << 2) | (c >> 6)])
          + (isNaN(c) ? '=' : chars[c & 63]);
      }
      return out;
    };
    const evoxtCmd = (cfg.evoxtUser && cfg.evoxtPub && cfg.evoxtPriv)
      ? `curl -s -m 4 -H 'Authorization: Basic ${b64(`${cfg.evoxtPub}:${cfg.evoxtPriv}`)}' `
        + `'https://api.evoxt.com/listserver?username=${encodeURIComponent(cfg.evoxtUser)}`
        + `&serverip=${encodeURIComponent(cfg.evoxtIp || cfg.host)}' || echo ''`
      : "echo ''";
    const SEP = '<<SEP>>';
    const cmds = [
      'hostname -s 2>/dev/null || hostname',
      'cat /proc/loadavg',
      'cat /proc/uptime',
      "awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}/MemFree/{f=$2}/Buffers/{b=$2}/^Cached/{c=$2}END{print t,a,f,b,c}' /proc/meminfo",
      'df -P -B1 / | tail -1',
      'nproc',
      locFresh ? "echo ''" : "curl -s -m 2 'http://ip-api.com/line?fields=countryCode,city,query' || echo ''",
      'vnstat --json m 1 2>/dev/null || echo \'\'',
      sampleCmd,
      `sleep 1; ${sampleCmd}`,
      evoxtCmd,
    ];
    let stdout;
    try {
      // 用 ; 分隔, 单条命令失败不拖垮整批
      ({ stdout } = await session.exec(cmds.join(`; echo '${SEP}'; `)));
    } finally {
      await session.close().catch(() => {});
    }
    const bwhData = await bwhPromise;
    const p = stdout.split(SEP).map((s) => s.trim());

    const hostname = cfg.widgetName !== 'My Node' ? cfg.widgetName : (p[0] || 'Server');
    const load = (p[1] || '0').split(' ')[0];
    const upSec = parseFloat((p[2] || '0').split(' ')[0]) || 0;
    const upDays = Math.floor(upSec / 86400);
    const upHours = Math.floor((upSec % 86400) / 3600);
    const upMins = Math.floor((upSec % 3600) / 60);
    const uptime = upDays >= 30 ? `${upDays}天`
      : upDays > 0 ? `${upDays}天${upHours}时`
      : upHours > 0 ? `${upHours}时${upMins}分` : `${upMins}分`;

    // 内存按 MemAvailable 算已用, 与 free -h 口径一致
    const memKB = (p[3] || '').split(/\s+/).map(Number);
    const memTotal = (memKB[0] || 0) * 1024 || 1;
    const memAvail = memKB[1] > 0 ? memKB[1] * 1024
      : ((memKB[2] || 0) + (memKB[3] || 0) + (memKB[4] || 0)) * 1024;
    const memUsed = clamp(memTotal - memAvail, 0, memTotal);
    const memPct = Math.round((memUsed / memTotal) * 100);

    const df = (p[4] || '').split(/\s+/);
    const diskTotal = Number(df[1]) || 1;
    const diskUsed = Number(df[2]) || 0;
    const diskPct = Math.round((diskUsed / diskTotal) * 100);
    const cores = parseInt(p[5]) || 1;

    let ipInfo = cfg.host, locInfo = '';
    if (locFresh) {
      ipInfo = locCache.ip || ipInfo;
      locInfo = locCache.loc || '';
    } else {
      const lines = (p[6] || '').split('\n').map((s) => s.trim()).filter(Boolean);
      if (lines.length >= 3) {
        locInfo = `${lines[0]} ${lines[1]}`;
        ipInfo = lines[2];
        ctx.storage.setJSON(storeKey('loc'), { ts: Date.now(), ip: ipInfo, loc: locInfo });
      }
    }

    // 两次采样间隔 1 秒: CPU 和网速都是瞬时值, 不受刷新间隔影响
    const parseSample = (s) => {
      const lines = (s || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const cpu = (lines[1] || '').replace(/^cpu\s+/, '').split(/\s+/).map(Number);
      const net = (lines[2] || '0 0').split(/\s+/).map(Number);
      return {
        ts: Number(lines[0]) / 1e9 || 0,
        cpuTotal: cpu.reduce((a, b) => a + (b || 0), 0),
        cpuIdle: (cpu[3] || 0) + (cpu[4] || 0), // idle + iowait
        rx: net[0] || 0, tx: net[1] || 0,
        iface: lines[3] || '',
      };
    };
    const s1 = parseSample(p[8]);
    const s2 = parseSample(p[9]);
    const dt = s2.ts - s1.ts;
    let cpuPct = 0, rxRate = 0, txRate = 0;
    if (dt > 0 && s2.cpuTotal > s1.cpuTotal) {
      const total = s2.cpuTotal - s1.cpuTotal;
      cpuPct = clamp(Math.round((1 - (s2.cpuIdle - s1.cpuIdle) / total) * 100), 0, 100);
      rxRate = Math.max(0, (s2.rx - s1.rx) / dt);
      txRate = Math.max(0, (s2.tx - s1.tx) / dt);
    }
    const netRx = s2.rx, netTx = s2.tx;

    // ---- 流量: 本地持久累计 (vnStat/BWH 不可用时的兜底, 也是校准基准) ----
    const now = new Date();
    const period = periodOf(now, cfg.resetDay);
    const tfKey = storeKey('tf');
    let tfState = ctx.storage.getJSON(tfKey);
    if (!tfState || tfState.period !== period.id) {
      // 新周期从 0 累计; 首次接入且本周期内开机, 网卡累计即本期已用, 直接接续
      const bootAt = Date.now() - upSec * 1000;
      const seed = (!tfState && bootAt >= period.start.getTime())
        ? { usedRx: netRx, usedTx: netTx } : { usedRx: 0, usedTx: 0 };
      tfState = { period: period.id, rx: netRx, tx: netTx, ...seed, offsetPeriod: period.id };
    } else {
      // 增量累加; 计数器变小 = 重启过, 当前计数全是重启后的新流量
      tfState.usedRx += netRx >= tfState.rx ? netRx - tfState.rx : netRx;
      tfState.usedTx += netTx >= tfState.tx ? netTx - tfState.tx : netTx;
      tfState.rx = netRx;
      tfState.tx = netTx;
    }
    ctx.storage.setJSON(tfKey, tfState);
    const offsetBytes = (cfg.offsetGB && tfState.offsetPeriod === period.id)
      ? cfg.offsetGB * 1024 ** 3 : 0;
    const pickMode = (rx, tx) => cfg.trafficMode === 'out' ? tx
      : cfg.trafficMode === 'in' ? rx : rx + tx;
    let tfUsed = pickMode(tfState.usedRx, tfState.usedTx) + offsetBytes;
    let tfTotal = cfg.trafficLimitGB * 1024 ** 3;
    let tfReset = `${period.next.getMonth() + 1}/${period.next.getDate()}`;
    let tfSource = '累计';

    // vnStat: 守护进程持续记录, 比本地累计更准 (不依赖小组件刷新)
    try {
      const vj = JSON.parse(p[7] || '');
      const ifaces = vj.interfaces || [];
      const iface = ifaces.find((i) => i.name === s2.iface) || ifaces[0];
      const months = iface && iface.traffic && iface.traffic.month;
      const cur = months && months[months.length - 1];
      // 只认与当前周期起始月对齐的桶 (MonthRotate 需设为重置日)
      if (cur && cur.date
        && cur.date.year === period.start.getFullYear()
        && cur.date.month === period.start.getMonth() + 1) {
        tfUsed = pickMode(cur.rx || 0, cur.tx || 0) + offsetBytes;
        tfSource = 'vnStat';
      }
    } catch (e) { /* 没装 vnStat, 用本地累计 */ }

    // Evoxt API: 商家计费口径, 最准 (used_bandwidth/bandwidth 单位为二进制 GB)
    try {
      const findField = (obj, key) => {
        if (!obj || typeof obj !== 'object') return undefined;
        if (obj[key] !== undefined) return obj[key];
        for (const v of Object.values(obj)) {
          const r = findField(v, key);
          if (r !== undefined) return r;
        }
        return undefined;
      };
      const ej = JSON.parse(p[10] || '');
      const usedGB = Number(findField(ej, 'used_bandwidth'));
      if (isFinite(usedGB)) {
        tfUsed = usedGB * 1024 ** 3;
        const totalGB = Number(findField(ej, 'bandwidth'));
        if (totalGB > 0) tfTotal = totalGB * 1024 ** 3;
        const due = String(findField(ej, 'nextduedate') || '');
        const m = due.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) tfReset = `${Number(m[2])}/${Number(m[3])}`;
        tfSource = 'Evoxt';
      }
    } catch (e) { /* 未配置或调用失败, 用下面的来源 */ }

    // 搬瓦工 API: 商家计费口径, 最准
    if (tfSource !== 'Evoxt' && bwhData && bwhData.data_counter !== undefined && bwhData.plan_monthly_data > 0) {
      tfUsed = bwhData.data_counter;
      tfTotal = bwhData.plan_monthly_data;
      const rd = new Date((bwhData.data_next_reset || 0) * 1000);
      if (rd.getTime() > 0) tfReset = `${rd.getMonth() + 1}/${rd.getDate()}`;
      if (bwhData.ip_addresses && bwhData.ip_addresses[0]) ipInfo = bwhData.ip_addresses[0];
      if (bwhData.node_location) locInfo = bwhData.node_location;
      tfSource = '商家';
    }
    const tfPct = clamp((tfUsed / tfTotal) * 100, 0, 100);

    const pad = (n) => String(n).padStart(2, '0');
    d = {
      hostname, uptime, load, cpuPct, cores,
      memTotal, memUsed, memPct, diskTotal, diskUsed, diskPct,
      rxRate, txRate, tfUsed, tfTotal, tfPct, tfReset, tfSource,
      timeStr: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
      ipInfo, locInfo, stale: false,
    };
    ctx.storage.setJSON(storeKey('last'), { ts: Date.now(), d });
  } catch (e) {
    // 连不上时显示上次成功数据并标注离线, 不白屏
    const last = ctx.storage.getJSON(storeKey('last'));
    if (last && last.d && Date.now() - last.ts < 86400e3) {
      d = { ...last.d, stale: true };
    } else {
      d = { error: String((e && e.message) || e) };
    }
  }

  const refreshAfter = new Date(
    Date.now() + (d.error || d.stale ? 2 : cfg.refreshMin) * 60e3,
  ).toISOString();

  const bar = (pct, color, h = 6) => {
    const seg = 24;
    const active = pct > 0
      ? Math.max(1, Math.round((clamp(pct, 0, 100) / 100) * seg)) : 0;
    return {
      type: 'stack', direction: 'row', height: h, gap: 1.5,
      children: Array.from({ length: seg }).map((_, i) => ({
        type: 'stack', flex: 1, height: h, borderRadius: 3,
        backgroundColor: i < active ? color : C.barBg,
        opacity: i < active ? 0.4 + 0.6 * (i / Math.max(active - 1, 1)) : 1,
      })),
    };
  };
  const divider = { type: 'stack', height: 1, backgroundColor: C.barBg, children: [{ type: 'spacer' }] };
  const txt = (text, size, weight, color, extra = {}) => ({
    type: 'text', text, font: { size, weight }, textColor: color, ...extra,
  });
  const icon = (name, color, size) => ({
    type: 'image', src: `sf-symbol:${name}`, color, width: size, height: size,
  });

  if (d.error) {
    return {
      type: 'widget', padding: [14, 16], gap: 6, backgroundColor: C.bg, refreshAfter,
      children: [
        { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
          icon('server.rack', C.text, 14),
          txt(cfg.widgetName !== 'My Node' ? cfg.widgetName : cfg.host || '探针', 'headline', 'bold', C.text, { maxLines: 1, minScale: 0.6 }),
        ]},
        txt('连接失败, 2 分钟后重试', 13, 'bold', C.red),
        txt(d.error, 'caption1', 'regular', C.dim, { maxLines: 3 }),
      ],
    };
  }

  const header = () => ({
    type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
      icon('server.rack', d.stale ? C.orange : C.text, 15),
      txt(d.hostname, 'headline', 'bold', C.text, { maxLines: 1, minScale: 0.6 }),
      { type: 'spacer' },
      txt(`↓${fmtBytes(d.rxRate)}/s ↑${fmtBytes(d.txRate)}/s`, 11.5, 'semibold', C.text, { maxLines: 1, minScale: 0.8 }),
      txt('•', 11.5, 'regular', C.dim, { opacity: 0.6 }),
      txt(d.uptime, 12, 'semibold', C.text, { maxLines: 1, minScale: 0.8 }),
    ],
  });
  const footer = {
    type: 'stack', direction: 'row', alignItems: 'center', gap: 3, children: [
      icon('arrow.triangle.2.circlepath', d.stale ? C.orange : C.dim, 10.5),
      txt(d.stale ? `离线 · 上次 ${d.timeStr}` : `刷新 ${d.timeStr} · 负载 ${d.load}`,
        11, 'medium', d.stale ? C.orange : C.dim, { maxLines: 1, minScale: 0.8 }),
      { type: 'spacer' },
      icon('calendar', C.text, 10.5),
      txt(`重置 ${d.tfReset}`, 11, 'semibold', C.text, { maxLines: 1 }),
    ],
  };
  const row = (ic, label, pct, color, right, size = 11, barH = 6) => ({
    type: 'stack', direction: 'column', gap: 3, children: [
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
        icon(ic, color, size),
        txt(label, size, 'bold', C.text),
        txt(`${pct % 1 ? pct.toFixed(1) : Math.round(pct)}%`, size, 'heavy', color),
        { type: 'spacer' },
        ...(Array.isArray(right) ? right : [txt(right, size, 'semibold', C.text, { maxLines: 1, minScale: 0.8 })]),
      ]},
      bar(pct, color, barH),
    ],
  });
  const ipRight = (size) => [
    icon('network', C.text, size - 1),
    txt(d.ipInfo, size - 1, 'bold', C.text, { maxLines: 1, minScale: 0.8 }),
    ...(d.locInfo ? [txt('•', size - 1, 'regular', C.dim),
      txt(d.locInfo, size - 1, 'bold', C.text, { maxLines: 1, minScale: 0.7 })] : []),
  ];
  const rows = (size, barH, labels, showIp = true) => [
    row('cpu', labels[0], d.cpuPct, pctColor(C.cpu, d.cpuPct, 90, 98),
      showIp ? ipRight(size) : `↓${fmtBytes(d.rxRate)}/s ↑${fmtBytes(d.txRate)}/s`, size, barH),
    row('memorychip', labels[1], d.memPct, pctColor(C.mem, d.memPct),
      `${fmtBytes(d.memUsed)} / ${fmtBytes(d.memTotal)}`, size, barH),
    row('internaldrive', labels[2], d.diskPct, pctColor(C.disk, d.diskPct, 85, 95),
      `${fmtBytes(d.diskUsed)} / ${fmtBytes(d.diskTotal)}`, size, barH),
    row('antenna.radiowaves.left.and.right', labels[3], d.tfPct, trafficColor(d.tfPct),
      `${fmtTraffic(d.tfUsed)} / ${fmtTraffic(d.tfTotal)}`, size, barH),
  ];

  if (ctx.widgetFamily === 'systemSmall') {
    return {
      type: 'widget', backgroundColor: C.bg, padding: [10, 14], gap: 3, refreshAfter,
      children: [
        { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
          icon('server.rack', d.stale ? C.orange : C.text, 13),
          txt(d.hostname, 'subheadline', 'bold', C.text, { maxLines: 1, minScale: 0.7 }),
          { type: 'spacer' },
          txt(d.uptime, 10, 'medium', C.dim, { maxLines: 1, minScale: 0.8 }),
        ]},
        txt(d.stale ? `离线 · ${d.timeStr}` : d.ipInfo, 10, 'bold', d.stale ? C.orange : C.dim, { maxLines: 1, minScale: 0.8 }),
        { type: 'spacer', length: 2 },
        ...rows(11, 5, [`CPU ${d.cores}C`, 'MEM', 'DSK', 'TRAF'], false),
      ],
    };
  }

  if (ctx.widgetFamily === 'systemMedium') {
    return {
      type: 'widget', backgroundColor: C.bg, padding: [10, 14], refreshAfter,
      children: [
        header(),
        { type: 'spacer' },
        { type: 'stack', direction: 'column', gap: 5,
          children: rows(12.5, 6, [`CPU ${d.cores}C`, 'MEM', 'DSK', 'TRAF']) },
        { type: 'spacer' },
        footer,
      ],
    };
  }

  const largeRows = rows(13, 7, [`CPU ${d.cores}C`, 'MEMORY', 'STORAGE', 'TRAFFIC']);
  return {
    type: 'widget', backgroundColor: C.bg, padding: [14, 16], gap: 8, refreshAfter,
    children: [
      header(),
      divider, largeRows[0],
      divider, largeRows[1],
      divider, largeRows[2],
      divider, largeRows[3],
      { type: 'spacer' },
      footer,
    ],
  };
}
