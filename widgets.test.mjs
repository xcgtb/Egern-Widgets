// node --test widgets.test.mjs （Node.js 22.7+，无需联网）
import test from 'node:test';
import assert from 'node:assert/strict';
import calendar from './HL.js';
import fuel from './Youjia.js';
import network from './Network-Pro.js';
import probe from './Probe.js';
import crypto from './Crypto.js';

function storage() {
  const store = new Map();
  return { getJSON: k => store.get(k), setJSON: (k, v) => store.set(k, structuredClone(v)) };
}
const offline = { get: async () => { throw new Error("offline"); } };
const response = value => ({ status: 200, text: async () => typeof value === "string" ? value : JSON.stringify(value), json: async () => value });
const http = value => ({ get: async () => response(value) });
function content(widget) {
  assert.equal(widget.type, 'widget');
  assert.ok(Date.parse(widget.refreshAfter) > Date.now());
  const lines = [];
  function visit(node) {
    if (node.type === 'text') {
      assert.equal(typeof node.text, 'string');
      assert.doesNotMatch(node.text, /undefined|NaN|Infinity|\[object Object\]/);
      lines.push(node.text);
    }
    node.children?.forEach(visit);
  }
  visit(widget);
  return lines.join('\n');
}
function clock(t, instant) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(instant) });
}

test('黄历按公历年月日精确匹配，缓存到北京时间午夜', async t => {
  clock(t, '2026-12-13T15:00:00Z');
  const almanac = [
    { year: '2026', month: '11', day: '13', suit: '上个月' },
    { year: '2026', month: '12', day: '13', suit: '安床.祭祀', avoid: ['开业'], gzDate: '辛酉' },
    { year: '2026', month: '12', day: '14', oDate: '2026-12-13T16:00:00Z', suit: '明天' }
  ];
  const ctx = { storage: storage(), http: http({ Result: [{ DisplayData: { resultData: { tplData: { data: { almanac } } } } }] }) };
  const widget = await calendar(ctx);
  assert.equal(widget.refreshAfter, '2026-12-13T16:00:00.000Z');
  assert.match(content(widget), /安床 祭祀/);
  ctx.http = offline;
  assert.match(content(await calendar(ctx)), /开业/);
  t.mock.timers.tick(3600000);
  const next = content(await calendar(ctx));
  assert.match(next, /12月14日/);
  assert.match(next, /暂无数据/);
  assert.doesNotMatch(next, /安床|诸事皆宜/);
});
test('春节与当天第一个节气离线显示', async t => {
  clock(t, '2026-02-04T00:00:00Z');
  assert.match(content(await calendar({ http: offline })), /今日立春/);
  t.mock.timers.tick(13 * 86400000);
  assert.match(content(await calendar({ http: offline })), /正月初一/);
});

const html = '<title>成都油价_查询</title><h1>成都油价</h1><br>2026-12-30' +
  '<dl><dt>成都92号汽油</dt><dd>7.8(元)</dd></dl><dl><dt>成都0号柴油</dt><dd>—</dd></dl>' +
  '<div class="tishi"><span>下次油价1月5日24时调整</span><br/>预计上调0.04元/升-0.05元/升<br/></div>';
test('油价跨年、缺价、趋势开关、缓存隔离与过期', async t => {
  clock(t, '2026-12-30T04:00:00Z');
  const ctx = { storage: storage(), http: http(html) };
  const result = content(await fuel(ctx));
  assert.match(result, /01\.05 · 6天12时/);
  assert.match(result, /7\.80/);
  assert.match(result, /柴油\n—/);
  assert.match(result, /预计上调 0\.04–0\.05/);
  ctx.http = offline;
  ctx.env = { SHOW_TREND: ' FALSE ' };
  const fallback = content(await fuel(ctx));
  assert.match(fallback, /缓存/);
  assert.doesNotMatch(fallback, /趋势|上调/);
  assert.doesNotMatch(content(await fuel({ ...ctx, env: { GAS_REGION: 'beijing' } })), /成都/);
  t.mock.timers.tick(86400000);
  assert.doesNotMatch(content(await fuel(ctx)), /7\.80/);
});
test('调价窗口结束后不复用旧倒计时', async t => {
  clock(t, '2027-01-05T16:00:00Z');
  const result = content(await fuel({ http: http(html) }));
  assert.match(result, /调价时间待更新/);
  assert.doesNotMatch(result, /上调/);
});

const htmlPage = (title, body) => response('<html><title>' + title + '</title>' + body + '</html>');
const dataScript = (id, data) => '<script id="' + id + '" type="application/json">' + JSON.stringify(data) + '</script>';
const redirect = location => ({ status: 302, headers: new Headers({ Location: location }) });
async function diagnose(routes, env = {}) {
  const requests = [];
  const widget = await network({ env, http: { get: async (url, options) => {
    requests.push({ url, options });
    if (!Object.hasOwn(routes, url)) throw new Error('offline');
    return routes[url];
  } } });
  return { result: content(widget), requests };
}
const NF = 'https://www.netflix.com/', DP = 'https://www.disneyplus.com/', TK = 'https://www.tiktok.com/explore';
const GPT = 'https://chatgpt.com/', CL = 'https://claude.ai/login', GM = 'https://gemini.google.com/app';
const IPIP = 'https://myip.ipip.net/json', PURE = 'https://my.ippure.com/v1/info', BACKUP = 'https://ipapi.co/json/';

test('断网时不报成功，不把失败文字当作查询参数', async () => {
  const { result, requests } = await diagnose({});
  assert.match(result, /NF —  DP —  TK —/);
  assert.match(result, /GPT —  CL —  GM —/);
  assert.doesNotMatch(result, /✅|🚫|🇨🇳|\d+ ms/);
  assert.ok(requests.every(({ url }) => !url.includes('获取失败')));
});

test('关闭站点检查后，只查询两次 IP，保留 IPv6 和原始风险分', async () => {
  const { result, requests } = await diagnose({
    [IPIP]: response({ ret: 'ok', data: { ip: '203.0.113.1', location: ['中国', '四川', '成都'] } }),
    [PURE]: response({ ip: '2001:db8::10', countryCode: 'JP', city: 'Tokyo', fraudScore: 0, isResidential: false })
  }, { CHECK_SERVICES: 'false' });
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => !('policy' in r.options)));
  assert.match(result, /四川 成都/);
  assert.match(result, /2001:db8::10/);
  assert.match(result, /日本 东京/);
  assert.match(result, /非住宅 IP/);
  assert.match(result, /风险\n0 \/ 100/);
  assert.doesNotMatch(result, /GPT|视频|商业机房/);
});

test('无效或缺少 IP 的数据源不能给备用地址附加地区或风险', async () => {
  for (const ip of [undefined, ':::', '1::2::3', '256.1.0.1', '<html>']) {
    const { result } = await diagnose({
      [PURE]: response({ ip, countryCode: 'US', fraudScore: 5, isResidential: true }),
      [BACKUP]: response({ ip: '198.51.100.12', country_code: 'TW', city: 'Taipei' })
    }, { CHECK_SERVICES: 'false' });
    assert.match(result, /198\.51\.100\.12/);
    assert.match(result, /🇹🇼 台湾 台北/);
    assert.doesNotMatch(result, /住宅 IP|5 \/ 100|🇺🇸|🇨🇳/);
  }
});

test('同源地区跳转与网页结构化字段优先，绝不借用营销站、视频或其他出口地区', async () => {
  const { result, requests } = await diagnose({
    [NF]: redirect('/my-en/'),
    [NF + 'my-en/']: htmlPage('Netflix Malaysia', '<a data-uia="header-login-link"></a><script>{"requestCountry":{"id":"MY","status":"ALLOW"}}</script>'),
    [DP]: htmlPage('Disney+', dataScript('__NEXT_DATA__', { props: { pageProps: { location: 'SG', region: 'us', pageId: 'welcome' } } })),
    [TK]: htmlPage('TikTok', '<script>{"region":"US"}</script>' + dataScript('__UNIVERSAL_DATA_FOR_REHYDRATION__', {
      __DEFAULT_SCOPE__: { 'webapp.app-context': { appId: 1180, region: 'JP' } }
    })),
    [GPT]: htmlPage('ChatGPT', dataScript('client-bootstrap', { authStatus: 'logged_out', statsigContext: { country: 'GB' } })),
    [CL]: htmlPage('Log in | Claude', '<form><input type="email"></form>'),
    [GM]: htmlPage('Google Gemini', '<chat-app-orchestrator></chat-app-orchestrator>'),
    [PURE]: response({ ip: '198.51.100.10', countryCode: 'DE' })
  }, { NETWORK_POLICY: '测试节点' });
  assert.match(result, /NF 🇲🇾  DP 🇸🇬  TK 🇯🇵/);
  assert.match(result, /GPT 🇬🇧  CL ✅  GM ✅/);
  assert.equal(requests.length, 9);
  for (const { url, options } of requests) {
    assert.equal(options.policy, url === IPIP ? undefined : '测试节点');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
  }
});

test('普通 200、无关地区、trace、验证页和 FAQ 跳转均无法证明可用', async () => {
  const { result } = await diagnose({
    [NF]: response('OK'), [DP]: htmlPage('Disney+', 'Welcome'),
    [TK]: htmlPage('TikTok', '<script>{"region":"US"}</script>'),
    [GPT]: response('ip=192.0.2.4\nloc=JP\n'),
    [CL]: { ...htmlPage('Claude', '<input type="email">'), status: 403, headers: new Headers({ 'CF-Mitigated': 'challenge' }) },
    [GM]: redirect('/faq')
  });
  assert.match(result, /NF —  DP —  TK —/);
  assert.match(result, /GPT —  CL —  GM —/);
});
test('地区受限需要明确证据，401、403、429 和翻译表均不足以证明受限', async () => {
  const { result } = await diagnose({
    [NF]: { status: 401 }, [DP]: htmlPage('Disney+', "This content isn't available to watch in your current location."),
    [TK]: { status: 429 },
    [GPT]: { ...response({ error: { code: 'unsupported_country_region_territory' } }), status: 403 },
    [CL]: { ...response('Access denied'), status: 403 },
    [GM]: htmlPage('Gemini', '<script>"not available in your region"</script><bard-app></bard-app>')
  });
  assert.match(result, /NF —  DP 🚫  TK —/);
  assert.match(result, /GPT 🚫  CL —  GM ✅/);
});

test('不跟随跨域和循环跳转，不将无效地区代码转成旗帜', async () => {
  const { result, requests } = await diagnose({
    [NF]: redirect('https://www.netflix.com.example.org/'), [DP]: redirect('//example.org'),
    [TK]: redirect('/again'), 'https://www.tiktok.com/again': redirect('/explore'),
    [GPT]: htmlPage('ChatGPT', dataScript('client-bootstrap', { authStatus: 'logged_out', statsigContext: { country: 'ZZ' } })),
    [CL]: redirect('/unsupported-country'), [GM]: htmlPage('Google Gemini', '<div id="challenge-form"></div><bard-app></bard-app>')
  });
  assert.ok(requests.every(({ url }) => !url.includes('example.org')));
  assert.equal(requests.filter(({ url }) => url.includes('tiktok.com')).length, 3);
  assert.match(result, /NF —  DP —  TK —/);
  assert.match(result, /GPT ✅  CL 🚫  GM —/);
});

test('行情单项缺失，短期缓存可识别，过期后隐藏', async t => {
  clock(t, '2026-12-13T00:00:00Z');
  const ctx = { storage: storage(), http: http([null, { symbol: 'BTCUSDT', lastPrice: '12345', priceChangePercent: 'x' }]) };
  const result = content(await crypto(ctx));
  assert.match(result, /\$12,345\.00/);
  assert.match(result, /ETH/);
  assert.doesNotMatch(result, /\+0\.00%/);
  ctx.http = offline;
  assert.match(content(await crypto(ctx)), /缓存/);
  t.mock.timers.tick(15 * 60000);
  assert.match(content(await crypto(ctx)), /暂无行情/);
});

function server() {
  const sample = { boot: 'boot-a', uptime: 120, user: 30, idle: 70, rx: 1024, closed: 0 };
  const session = {
    exec: async () => ({ stdout: [
      'example', sample.boot, String(sample.uptime), 'cpu ' + sample.user + ' 0 0 ' + sample.idle + ' 0 0 0 0 5 0',
      '2048 1024', '/dev/vda 10240 1024 9216 10% /', '2', '', sample.rx + ' 1024'
    ].join('<<SEP>>') }),
    close: async () => { sample.closed++; }
  };
  const ctx = { widgetFamily: 'systemMedium', env: { SERVER_HOST: 'a', RESET_DAY: '31' }, storage: storage(), ssh: { connect: async () => session } };
  return { sample, session, ctx };
}
test('探针按主机分开采样，重启保留累计值，短月末重置', async t => {
  clock(t, '2027-02-15T12:00:00');
  const { sample, ctx } = server();
  const first = content(await probe(ctx));
  assert.match(first, /采样中/);
  assert.match(first, /2月28日/);
  Object.assign(sample, { user: 60, idle: 140, uptime: 180, rx: 1024 + 1024 ** 3 });
  const second = content(await probe(ctx));
  assert.match(second, /30%/);
  assert.match(second, /1\.00G \//);
  ctx.env.SERVER_HOST = 'b';
  assert.match(content(await probe(ctx)), /采样中/);
  ctx.env.SERVER_HOST = 'a';
  Object.assign(sample, { boot: 'boot-b', uptime: 20, rx: 1024 ** 3 });
  assert.match(content(await probe(ctx)), /2\.00G \//);
  t.mock.timers.tick(13 * 86400000);
  const reset = content(await probe(ctx));
  assert.match(reset, /3月31日/);
  assert.match(reset, /0B \//);
  assert.equal(sample.closed, 5);
});
test('探针错误路径也关闭会话，不输出异常中的凭据', async () => {
  const { sample, session, ctx } = server();
  session.exec = async () => { throw new Error('sensitive'); };
  const result = content(await probe(ctx));
  assert.equal(sample.closed, 1);
  assert.doesNotMatch(result, /sensitive/);
  assert.match(result, /采集失败/);
});
test('搬瓦工流量优先，缺少重置时间时不显示错误日期', async () => {
  const { ctx } = server();
  Object.assign(ctx.env, { BWH_VEID: 'demo', BWH_API_KEY: 'example' });
  ctx.http = http({ data_counter: 400, plan_monthly_data: 1000 });
  const result = content(await probe(ctx));
  assert.match(result, /40\.0%/);
  assert.match(result, /待更新/);
  assert.doesNotMatch(result, /流量估算/);
});
test('网卡计数缺失时保留其他探针数据', async () => {
  const { ctx, session } = server();
  const { stdout } = await session.exec();
  session.exec = async () => ({ stdout: stdout.slice(0, stdout.lastIndexOf('>>') + 2) });
  const result = content(await probe(ctx));
  assert.match(result, /缺少网卡数据/);
  assert.match(result, /CPU 2C/);
  assert.match(result, /50%/);
});
test('五项均能输出小、中、大号桌面组件', async () => {
  for (const widgetFamily of ['systemSmall', 'systemMedium', 'systemLarge']) {
    const ctx = { widgetFamily, http: offline };
    content(await calendar(ctx));
    content(await fuel({ ...ctx, http: http(html) }));
    content(await network(ctx));
    content(await probe({ ...server().ctx, widgetFamily }));
    assert.match(content(await crypto({ ...ctx, http: http([{ symbol: 'BTCUSDT', lastPrice: 20 }]) })), /BTC/);
  }
});
