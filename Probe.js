/**
 * ====================================================================
 * 🖥️ Server Monitor Widget Pro (统一 UI 版 - 仪表盘进度条)
 * ====================================================================
 *
 * 📌 环境配置说明 (ctx.env):
 * ------------------------
 * SERVER_HOST     : 服务器 IP 或 域名 (必填)
 * SERVER_USER     : SSH 用户名 (默认: root)
 * SERVER_PORT     : SSH 端口 (默认: 22)
 * SERVER_PASSWORD : SSH 密码 (与 SERVER_KEY 二选一)
 * SERVER_KEY      : SSH 私钥 (支持直接无脑粘贴，自动修复格式和空格)
 * WIDGET_NAME     : 小组件显示的名称 (可选，默认: My Node)
 *
 * 📊 流量统计配置 (二选一):
 * ------------------------
 * 方案 A (搬瓦工 API - 优先):
 * BWH_VEID        : 搬瓦工 VEID
 * BWH_API_KEY     : 搬瓦工 API KEY
 *
 * 方案 B (普通 VPS 自定义设置):
 * TRAFFIC_LIMIT   : 每月流量上限，单位 GB (默认: 2000)
 * RESET_DAY       : 每月流量重置日期 (默认: 1)
 * ====================================================================
 */
export default async function (ctx) {
  const env = ctx.env || {};

  const SERVER_CONFIG = {
    widgetName: env.WIDGET_NAME || 'My Node',
    host: String(env.SERVER_HOST || '').trim(),
    port: Number(env.SERVER_PORT || 22),
    username: env.SERVER_USER || 'root',
    password: env.SERVER_PASSWORD || '',
    privateKey: env.SERVER_KEY || '',
    bwhVeid: env.BWH_VEID || '',
    bwhApiKey: env.BWH_API_KEY || '',
    trafficLimitGB: Number(env.TRAFFIC_LIMIT || 2000),
    resetDay: Number(env.RESET_DAY || 1)
  };

  // 🎨 统一 UI 规范颜色
  const C = {
    bg: { light: '#FFFFFF', dark: '#121212' },
    barBg: { light: '#0000001A', dark: '#FFFFFF22' },
    text: { light: '#1C1C1E', dark: '#FFFFFF' },
    dim: { light: '#8E8E93', dark: '#8E8E93' },

    cpu: { light: '#007AFF', dark: '#0A84FF' },
    mem: { light: '#AF52DE', dark: '#BF5AF2' },
    disk: { light: '#FF9500', dark: '#FF9F0A' },
    netRx: { light: '#34C759', dark: '#30D158' },
    netTx: { light: '#5856D6', dark: '#5E5CE6' },
  };

  const getTrafficColor = (pct) => {
    if (pct >= 85) return { light: '#FF3B30', dark: '#FF453A' };
    if (pct >= 60) return { light: '#FF9500', dark: '#FF9F0A' };
    return { light: '#34C759', dark: '#30D158' };
  };

  const fmtBytes = (b) => {
    if (b >= 1024 ** 4) return (b / 1024 ** 4).toFixed(2) + 'T';
    if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + 'G';
    if (b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(1) + 'M';
    if (b >= 1024)      return (b / 1024).toFixed(0) + 'K';
    return Math.round(b) + 'B';
  };

  const nextReset = (now, day) => {
    const y = now.getFullYear(), m = now.getMonth();
    const reset = month => new Date(y, month, Math.min(day, new Date(y, month + 1, 0).getDate()));
    return now < reset(m) ? reset(m) : reset(m + 1);
  };
  const root = { type: 'widget', backgroundColor: C.bg, refreshAfter: new Date(Date.now() + 5 * 60000).toISOString() };
  const failure = message => ({
    ...root, padding: [14, 16], gap: 8,
    children: [
      { type: 'text', text: '节点探针', font: { size: 'headline', weight: 'bold' }, textColor: getTrafficColor(100) },
      { type: 'text', text: message, font: { size: 'caption1' }, textColor: C.dim, maxLines: 3 }
    ]
  });
  let d;
  let message = '无法连接，请检查主机、端口与 SSH 凭据';
  try {
    const { host, port, username, password, privateKey, widgetName, bwhVeid, bwhApiKey, trafficLimitGB, resetDay } = SERVER_CONFIG;
    if (!host) return failure('请先配置 SERVER_HOST');
    if (!Number.isInteger(port) || port < 1 || port > 65535) return failure('端口范围为 1 到 65535');
    if (!Number.isInteger(resetDay) || resetDay < 1 || resetDay > 31) return failure('重置日范围为 1 到 31');
    if (!Number.isFinite(trafficLimitGB) || trafficLimitGB <= 0) return failure('流量上限应为正数');

    let finalKey = privateKey;
    if (privateKey && typeof privateKey === 'string') {
        const raw = privateKey.replace(/\\n/g, '\n').trim();
        const headerMatch = raw.match(/-----BEGIN [A-Z ]+-----/);
        const footerMatch = raw.match(/-----END [A-Z ]+-----/);

        if (headerMatch && footerMatch) {
            const header = headerMatch[0];
            const footer = footerMatch[0];
            let body = raw.substring(raw.indexOf(header) + header.length, raw.indexOf(footer));
            body = body.replace(/\s+/g, '');
            const lines = body.match(/.{1,64}/g) || [];
            finalKey = `${header}\n${lines.join('\n')}\n${footer}`;
        } else {
            finalKey = raw;
        }
    }

    const fetchPlan = async () => {
      if (!bwhVeid || !bwhApiKey) return null;
      try {
        const url = `https://api.64clouds.com/v1/getServiceInfo?veid=${encodeURIComponent(bwhVeid)}&api_key=${encodeURIComponent(bwhApiKey)}`;
        const resp = await ctx.http.get(url, { timeout: 4500 });
        return resp.status >= 400 ? null : await resp.json();
      } catch { return null; }
    };

    const SEP = '<<SEP>>';
    const cmds = [
      'hostname -s 2>/dev/null || hostname',
      'cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo unknown',
      'cat /proc/uptime',
      'head -1 /proc/stat',
      "awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}/MemFree/{f=$2}/Buffers/{b=$2}/^Cached/{c=$2}END{print t,(a==\"\"?f+b+c:a)}' /proc/meminfo",
      'df -B1 / | tail -1',
      'nproc',
      "curl -s -m 2 http://ip-api.com/line?fields=country,city,query || echo ''",
      "awk '/^ *(eth|en|wlan|bond|venet|vif|vtnet)/{rx+=$2;tx+=$10;seen=1}END{if(seen) printf \"%.0f %.0f\\n\",rx,tx}' /proc/net/dev",
    ];
    const collect = async () => {
      const session = await ctx.ssh.connect({
        host, port, username, ...(finalKey ? { privateKey: finalKey } : { password }), timeout: 8000
      });
      message = '采集失败，请检查 Linux 系统命令和读取权限';
      try {
        const result = await session.exec(cmds.map(cmd => `( ${cmd} )`).join(` && echo '${SEP}' && `));
        return result.stdout;
      } finally {
        await session.close();
      }
    };
    const [stdout, bwhData] = await Promise.all([collect(), fetchPlan()]);
    const p = stdout.split(SEP).map(s => s.trim());
    if (p.length !== cmds.length) return failure(message);
    const hostname = widgetName !== 'My Node' ? widgetName : (p[0] || 'Server');
    const boot = p[1];
    const upSec = parseFloat(p[2]);
    const upDays = Math.floor(upSec / 86400);
    const upHours = Math.floor((upSec % 86400) / 3600);
    const upMins = Math.floor((upSec % 3600) / 60);
    const uptime = upDays > 0 ? `${upDays}天 ${upHours}小时` : `${upHours}小时 ${upMins}分`;

    const cpuNums = p[3].replace(/^cpu\s+/, '').split(/\s+/).slice(0, 8).map(Number);
    const cpuTotal = cpuNums.reduce((a, b) => a + b, 0);
    const cpuIdle = cpuNums[3] + (cpuNums[4] || 0);
    const [memTotal, available, buffers = 0, cache = 0] = p[4].split(/\s+/).map(kb => Number(kb) * 1024);
    const memUsed = Math.max(0, memTotal - available - buffers - cache);
    const memPct = Math.min(100, Math.round(memUsed / memTotal * 100));
    const df = p[5].split(/\s+/);
    const diskTotal = Number(df[1]), diskUsed = Number(df[2]);
    const diskPct = parseInt(df[4], 10);
    const cores = parseInt(p[6], 10);
    const [rx, tx] = p[8].split(/\s+/).map(Number);
    const hasNetwork = [rx, tx].every(n => Number.isFinite(n) && n >= 0);
    if (![upSec, cpuTotal, cpuIdle, memTotal, memPct, diskTotal, diskUsed, diskPct, cores]
      .every(n => Number.isFinite(n) && n >= 0) || !memTotal || !diskTotal || !cores) return failure(message);

    let ipInfo = host;
    let locInfo = '未知';
    const ipApiLines = (p[7] || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (ipApiLines.length >= 3) {
      locInfo = `${ipApiLines[0]} ${ipApiLines[1]}`.replace(/United States/g, 'US').replace(/United Kingdom/g, 'UK');
      ipInfo = ipApiLines[2];
    } else if (ipApiLines.length > 0) {
      ipInfo = ipApiLines[ipApiLines.length - 1];
    }

    const dNow = new Date();
    const key = 'probe.v2.' + JSON.stringify([host, port, username]);
    const prev = ctx.storage.getJSON(key);
    const sameBoot = prev && prev.boot === boot && upSec >= prev.upSec;
    const elapsed = sameBoot ? upSec - prev.upSec : 0;
    const ticks = sameBoot ? cpuTotal - prev.cpuTotal : 0;
    const cpuPct = ticks > 0 && cpuIdle >= prev.cpuIdle
      ? Math.max(0, Math.min(100, Math.round(100 * (1 - (cpuIdle - prev.cpuIdle) / ticks)))) : null;
    const continuous = sameBoot && hasNetwork && prev.hasNetwork;
    const rate = (value, last) => continuous && elapsed > 0 && elapsed < 3600 && value >= last ? (value - last) / elapsed : null;
    const rxRate = rate(rx, prev?.rx), txRate = rate(tx, prev?.tx);

    // 普通 VPS 只能估算采样间的增量。跨重置日重新建立基线，重启后保留本期累计值。
    const reset = nextReset(dNow, resetDay);
    const period = [reset.getFullYear(), reset.getMonth() + 1, reset.getDate()].join("-");
    const delta = (value, last) => {
      if (!hasNetwork || !prev.hasNetwork) return 0;
      return sameBoot && value >= last ? value - last : value;
    };
    const used = prev?.period === period ? prev.used + delta(rx, prev.rx) + delta(tx, prev.tx) : 0;
    ctx.storage.setJSON(key, { boot, upSec, cpuTotal, cpuIdle, hasNetwork, rx, tx, period, used });

    const plan = bwhData?.data_counter != null && Number.isFinite(Number(bwhData.data_counter))
      && Number(bwhData.data_counter) >= 0 && Number.isFinite(Number(bwhData.plan_monthly_data)) && Number(bwhData.plan_monthly_data) > 0;
    const tfUsed = plan ? Number(bwhData.data_counter) : used;
    const tfTotal = plan ? Number(bwhData.plan_monthly_data) : trafficLimitGB * 1024 ** 3;
    const tfPct = tfUsed / tfTotal * 100;
    const rd = plan ? new Date(Number(bwhData.data_next_reset) * 1000) : reset;
    const tfReset = rd > dNow ? `${rd.getMonth() + 1}月${rd.getDate()}日 ${String(rd.getHours()).padStart(2, '0')}:${String(rd.getMinutes()).padStart(2, '0')}` : '待更新';
    if (plan) {
      ipInfo = bwhData.ip_addresses?.[0] || ipInfo;
      locInfo = bwhData.node_location || locInfo;
    }
    const timeStr = `${String(dNow.getHours()).padStart(2, '0')}:${String(dNow.getMinutes()).padStart(2, '0')}:${String(dNow.getSeconds()).padStart(2, '0')}`;

    d = {
      hostname, uptime, plan, hasNetwork, cpuPct, cores,
      memTotal, memUsed, memPct, diskTotal, diskUsed, diskPct,
      rxRate, txRate,
      tfUsed, tfTotal, tfPct, tfReset, timeStr, ipInfo, locInfo
    };
  } catch {
    return failure(message);
  }
  const cpuText = d.cpuPct == null ? '采样中' : `${d.cpuPct}%`;
  const speed = !d.hasNetwork ? '网速未知' : d.rxRate == null || d.txRate == null ? '网速采样中' : `↓${fmtBytes(d.rxRate)}/s ↑${fmtBytes(d.txRate)}/s`;
  const trafficLabel = d.plan ? 'TRAF' : '流量估算';
  const trafficPct = digits => d.plan || d.hasNetwork ? d.tfPct.toFixed(digits) + '%' : '—';
  const trafficBytes = d.plan || d.hasNetwork ? `${fmtBytes(d.tfUsed)} / ${fmtBytes(d.tfTotal)}` : '缺少网卡数据';

  const bar = (pct, color, h = 6) => {
    const segCount = 24;
    const activeCount = Math.round((Math.max(0, Math.min(100, pct)) / 100) * segCount);

    return {
      type: 'stack',
      direction: 'row',
      height: h,
      gap: 1.5,
      children: Array.from({ length: segCount }).map((_, i) => {
        const isActive = i < activeCount;
        const op = isActive ? (0.4 + 0.6 * (i / Math.max(activeCount - 1, 1))) : 1;

        return {
          type: 'stack',
          flex: 1,
          height: h,
          borderRadius: 1,
          backgroundColor: isActive ? color : C.barBg,
          opacity: op
        };
      })
    };
  };

  const divider = { type: 'stack', height: 1, backgroundColor: C.barBg, children: [{ type: 'spacer' }] };

  const header = () => ({
    type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
      { type: 'image', src: 'sf-symbol:server.rack', color: C.text, width: 14, height: 14 },
      { type: 'text', text: d.hostname, font: { size: 'headline', weight: 'bold' }, textColor: C.text, maxLines: 1, minScale: 0.6 },
      { type: 'spacer' },
      { type: 'text', text: speed, font: { size: 9, family: 'Menlo', weight: 'bold' }, textColor: C.dim, minScale: 0.8 },
      { type: 'text', text: '•', font: { size: 9 }, textColor: C.dim, opacity: 0.6 },
      { type: 'text', text: d.uptime, font: { size: 10, weight: 'medium' }, textColor: C.dim, maxLines: 1, minScale: 0.8 },
    ],
  });

  const footer = {
    type: 'stack', direction: 'row', alignItems: 'center', children: [
      { type: 'image', src: 'sf-symbol:arrow.triangle.2.circlepath', color: C.dim, width: 9, height: 9 },
      { type: 'text', text: ` 刷新于 ${d.timeStr}`, font: { size: 9, weight: 'medium' }, textColor: C.dim },
      { type: 'spacer' },
      { type: 'image', src: 'sf-symbol:calendar', color: C.dim, width: 9, height: 9 },
      { type: 'text', text: ` 流量重置: ${d.tfReset}`, font: { size: 9, family: 'Menlo' }, textColor: C.dim },
    ],
  };

  if (ctx.widgetFamily === 'systemSmall') {
    return {
      ...root, padding: [12, 16], gap: 5,
      children: [
        { type: 'stack', direction: 'column', gap: 1, children: [
          { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
            { type: 'image', src: 'sf-symbol:server.rack', color: C.text, width: 12, height: 12 },
            { type: 'text', text: d.hostname, font: { size: 'subheadline', weight: 'bold' }, textColor: C.text, maxLines: 1 },
          ]},
          { type: 'text', text: d.ipInfo, maxLines: 1, minScale: 0.65, font: { size: 9, family: 'Menlo', weight: 'bold' }, textColor: C.text },
        ]},
        { type: 'spacer', length: 2 },
        ...[
          { ic: 'cpu', lb: 'CPU', pt: d.cpuPct, v: cpuText, c: C.cpu },
          { ic: 'memorychip', lb: 'MEM', pt: d.memPct, v: `${d.memPct}%`, c: C.mem },
          { ic: 'antenna.radiowaves.left.and.right', lb: trafficLabel, pt: d.tfPct, v: trafficPct(0), c: getTrafficColor(d.tfPct) }
        ].map(i => ({
          type: 'stack', direction: 'column', gap: 3, children: [
            { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
              { type: 'image', src: `sf-symbol:${i.ic}`, color: i.c, width: 10, height: 10 },
              { type: 'text', text: i.lb, font: { size: 10, weight: 'bold' }, textColor: C.text },
              { type: 'spacer' },
              { type: 'text', text: i.v, font: { size: 10, weight: 'heavy', family: 'Menlo' }, textColor: i.c },
            ]},
            bar(i.pt, i.c, 5),
          ]
        }))
      ],
    };
  }

  if (ctx.widgetFamily === 'systemMedium') {
    return {
      ...root, padding: [12, 16],
      children: [
        header(),
        { type: 'spacer' },
        { type: 'stack', direction: 'column', gap: 6, children: [
          { type: 'stack', direction: 'column', gap: 3, children: [
            { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
              { type: 'image', src: 'sf-symbol:cpu', color: C.cpu, width: 11, height: 11 },
              { type: 'text', text: `CPU ${d.cores}C`, font: { size: 11, weight: 'bold' }, textColor: C.text },
              { type: 'text', text: cpuText, font: { size: 11, weight: 'heavy', family: 'Menlo' }, textColor: C.cpu },
              { type: 'spacer' },
              { type: 'image', src: 'sf-symbol:network', color: C.text, width: 10, height: 10 },
              { type: 'text', text: d.ipInfo, maxLines: 1, minScale: 0.65, font: { size: 10, family: 'Menlo', weight: 'bold' }, textColor: C.text },
              { type: 'text', text: '•', font: { size: 10 }, textColor: C.dim },
              { type: 'text', text: d.locInfo, font: { size: 10, weight: 'bold' }, textColor: C.text, maxLines: 1, minScale: 0.8 },
            ]},
            bar(d.cpuPct, C.cpu, 6),
          ]},
          { type: 'stack', direction: 'column', gap: 3, children: [
            { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
              { type: 'image', src: 'sf-symbol:memorychip', color: C.mem, width: 11, height: 11 },
              { type: 'text', text: 'MEM', font: { size: 11, weight: 'bold' }, textColor: C.text },
              { type: 'text', text: `${d.memPct}%`, font: { size: 11, weight: 'heavy', family: 'Menlo' }, textColor: C.mem },
              { type: 'spacer' },
              { type: 'text', text: `${fmtBytes(d.memUsed)} / ${fmtBytes(d.memTotal)}`, font: { size: 10, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
            ]},
            bar(d.memPct, C.mem, 6),
          ]},
          { type: 'stack', direction: 'column', gap: 3, children: [
            { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
              { type: 'image', src: 'sf-symbol:internaldrive', color: C.disk, width: 11, height: 11 },
              { type: 'text', text: 'DSK', font: { size: 11, weight: 'bold' }, textColor: C.text },
              { type: 'text', text: `${d.diskPct}%`, font: { size: 11, weight: 'heavy', family: 'Menlo' }, textColor: C.disk },
              { type: 'spacer' },
              { type: 'text', text: `${fmtBytes(d.diskUsed)} / ${fmtBytes(d.diskTotal)}`, font: { size: 10, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
            ]},
            bar(d.diskPct, C.disk, 6),
          ]},
          { type: 'stack', direction: 'column', gap: 3, children: [
            { type: 'stack', direction: 'row', alignItems: 'center', gap: 4, children: [
              { type: 'image', src: 'sf-symbol:antenna.radiowaves.left.and.right', color: getTrafficColor(d.tfPct), width: 11, height: 11 },
              { type: 'text', text: trafficLabel, font: { size: 11, weight: 'bold' }, textColor: C.text },
              { type: 'text', text: trafficPct(1), font: { size: 11, weight: 'heavy', family: 'Menlo' }, textColor: getTrafficColor(d.tfPct) },
              { type: 'spacer' },
              { type: 'text', text: trafficBytes, font: { size: 10, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
            ]},
            bar(d.tfPct, getTrafficColor(d.tfPct), 6),
          ]},
        ]},
        { type: 'spacer' },
        footer,
      ],
    };
  }

  return {
    ...root, padding: [14, 16], gap: 8,
    children: [
      header(),
      divider,
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
        { type: 'image', src: 'sf-symbol:cpu', color: C.cpu, width: 14, height: 14 },
        { type: 'text', text: `CPU ${d.cores}C`, font: { size: 12, weight: 'bold' }, textColor: C.text },
        { type: 'text', text: cpuText, font: { size: 12, weight: 'heavy', family: 'Menlo' }, textColor: C.cpu },
        { type: 'spacer' },
        { type: 'image', src: 'sf-symbol:network', color: C.text, width: 11, height: 11 },
        { type: 'text', text: d.ipInfo, maxLines: 1, minScale: 0.65, font: { size: 11, family: 'Menlo', weight: 'bold' }, textColor: C.text },
        { type: 'text', text: '•', font: { size: 11 }, textColor: C.dim },
        { type: 'text', text: d.locInfo, font: { size: 11, weight: 'bold' }, textColor: C.text, maxLines: 1 },
      ]},
      bar(d.cpuPct, C.cpu, 7),
      divider,
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
        { type: 'image', src: 'sf-symbol:memorychip', color: C.mem, width: 14, height: 14 },
        { type: 'text', text: 'MEMORY', font: { size: 12, weight: 'bold' }, textColor: C.text },
        { type: 'text', text: `${d.memPct}%`, font: { size: 12, weight: 'heavy', family: 'Menlo' }, textColor: C.mem },
        { type: 'spacer' },
        { type: 'text', text: `${fmtBytes(d.memUsed)} / ${fmtBytes(d.memTotal)}`, font: { size: 11, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
      ]},
      bar(d.memPct, C.mem, 7),
      divider,
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
        { type: 'image', src: 'sf-symbol:internaldrive', color: C.disk, width: 14, height: 14 },
        { type: 'text', text: 'STORAGE', font: { size: 12, weight: 'bold' }, textColor: C.text },
        { type: 'text', text: `${d.diskPct}%`, font: { size: 12, weight: 'heavy', family: 'Menlo' }, textColor: C.disk },
        { type: 'spacer' },
        { type: 'text', text: `${fmtBytes(d.diskUsed)} / ${fmtBytes(d.diskTotal)}`, font: { size: 11, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
      ]},
      bar(d.diskPct, C.disk, 7),
      divider,
      { type: 'stack', direction: 'row', alignItems: 'center', gap: 6, children: [
        { type: 'image', src: 'sf-symbol:antenna.radiowaves.left.and.right', color: getTrafficColor(d.tfPct), width: 14, height: 14 },
        { type: 'text', text: d.plan ? 'TRAFFIC' : trafficLabel, font: { size: 12, weight: 'bold' }, textColor: C.text },
        { type: 'text', text: trafficPct(1), font: { size: 12, weight: 'heavy', family: 'Menlo' }, textColor: getTrafficColor(d.tfPct) },
        { type: 'spacer' },
        { type: 'text', text: trafficBytes, font: { size: 11, family: 'Menlo', weight: 'medium' }, textColor: C.dim },
      ]},
      bar(d.tfPct, getTrafficColor(d.tfPct), 7),
      { type: 'spacer' },
      footer,
    ],
  };
}
