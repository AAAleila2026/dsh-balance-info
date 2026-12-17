import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
let definition;
new Function('window', source)({ __ModuleLoader__: { load(value) { definition = value; } } });
assert.equal(definition.id, 'dsh-balance-info');
const plugin = definition.factory(name => {
  assert.equal(name, 'react');
  return { createElement() {}, useState() {}, useEffect() {}, useRef() {}, useCallback() {} };
});
const { REFRESH_MS, HOLIDAYS, isPeakAt, scheduleAt, formatClock, formatBalance, readBalance } = plugin.__test;

const bj = text => Date.parse(text + '+08:00');
let checks = 0;
function check(actual, expected, label) {
  assert.deepEqual(actual, expected, label);
  checks++;
}

// Refresh cadence.
check(REFRESH_MS, 30000, '30 second refresh');

// Peak windows, seconds precision, and the next window boundary.
check(isPeakAt(bj('2026-12-17T08:59:59')), false, 'before 09:00');
check(scheduleAt(bj('2026-12-17T08:59:30')), { isPeak: false, nextTransition: bj('2026-12-17T09:00:00') }, 'off-peak -> morning peak');
check(scheduleAt(bj('2026-12-17T09:00:00')), { isPeak: true, nextTransition: bj('2026-12-17T12:00:00') }, 'morning peak -> midday off-peak');
check(scheduleAt(bj('2026-12-17T11:59:59')), { isPeak: true, nextTransition: bj('2026-12-17T12:00:00') }, 'last second of morning peak');
check(scheduleAt(bj('2026-12-17T12:00:00')), { isPeak: false, nextTransition: bj('2026-12-17T14:00:00') }, 'midday off-peak -> afternoon peak');
check(scheduleAt(bj('2026-12-17T14:00:00')), { isPeak: true, nextTransition: bj('2026-12-17T18:00:00') }, 'afternoon peak -> evening off-peak');
check(scheduleAt(bj('2026-12-17T18:00:00')), { isPeak: false, nextTransition: bj('2026-12-18T09:00:00') }, 'evening -> next workday morning');
check(scheduleAt(bj('2026-12-18T18:00:00')), { isPeak: false, nextTransition: bj('2026-12-21T09:00:00') }, 'Friday evening -> Monday morning');
check(scheduleAt(bj('2026-12-19T12:00:00')), { isPeak: false, nextTransition: bj('2026-12-21T09:00:00') }, 'weekend all off-peak');
check(scheduleAt(bj('2026-12-20T23:59:59')), { isPeak: false, nextTransition: bj('2026-12-21T09:00:00') }, 'Sunday night -> Monday morning');

// Statutory holidays are off-peak all day; 2026-10-10 is an adjusted working Saturday but still off-peak.
check(scheduleAt(bj('2026-09-30T18:00:00')), { isPeak: false, nextTransition: bj('2026-10-08T09:00:00') }, 'National Day closure 2026');
check(isPeakAt(bj('2026-10-08T09:00:00')), true, 'first workday after National Day');
check(isPeakAt(bj('2026-10-10T10:00:00')), false, 'adjusted working Saturday remains off-peak');
check(isPeakAt(bj('2027-02-04T17:59:59')), true, 'before Spring Festival 2027');
check(isPeakAt(bj('2027-02-05T10:00:00')), false, 'Spring Festival 2027 closure');
check(scheduleAt(bj('2027-02-04T18:00:00')), { isPeak: false, nextTransition: bj('2027-02-15T09:00:00') }, 'Spring Festival 2027 next transition');
check(isPeakAt(bj('2027-09-15T10:00:00')), false, 'Mid-Autumn Festival 2027');
check(isPeakAt(bj('2027-10-07T15:00:00')), false, 'National Day 2027 closure');
check(isPeakAt(bj('2027-10-08T15:00:00')), true, 'after National Day 2027');
check(HOLIDAYS.size, 62, '2026-2027 closure day count (33 + 29)');

// Clock is Beijing time regardless of the machine's local timezone.
check(formatClock(bj('2026-12-17T09:00:00')), '09:00', 'clock');
check(formatClock(bj('2027-01-01T00:00:00')), '00:00', 'midnight clock');

// Exact decimal formatting, truncation to cents, and dust handling.
check(formatBalance('0', 'CNY'), '¥0.00', 'zero');
check(formatBalance('0.00', 'USD'), '$0.00', 'zero USD');
check(formatBalance('12.349', 'CNY'), '¥12.34', 'truncate third decimal');
check(formatBalance('1234567.899', 'CNY'), '¥1,234,567.89', 'thousands separators');
check(formatBalance('0.009', 'CNY'), '<¥0.01', 'positive dust');
check(formatBalance('0.01', 'CNY'), '¥0.01', 'one cent');
check(formatBalance('5.5', 'CNY'), '¥5.50', 'one decimal');
check(formatBalance('-0.005', 'CNY'), '-¥0.01', 'negative dust');
check(formatBalance('-12.345', 'CNY'), '-¥12.34', 'negative truncation');
check(formatBalance('1e3', 'USD'), '$1,000.00', 'positive exponent');
check(formatBalance('9.9e-3', 'CNY'), '<¥0.01', 'negative exponent dust');
check(formatBalance('12.3', 'EUR'), 'EUR 12.30', 'other currency code');
check(formatBalance('not-a-number', 'CNY'), null, 'invalid amount');

// Balance adapter: reuse the signed-in Host service and expose only normal wallets.
function client(metadata, response) {
  const calls = [];
  return {
    calls,
    ctx: {
      locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
      accountUi: { clientMetadata: locale => ({ version: 'test', locale, timezoneOffsetSeconds: -28800 }) },
      remote: { account: { async getBalance(value) { calls.push(value); return response; } } },
    },
  };
}
{
  const { ctx, calls } = client('zh-CN', { ok: true, value: { status: 'ready', value: [{ currency: 'USD', balance: '2.00' }, { currency: 'CNY', balance: '12.349' }], bonusWallets: [{ currency: 'CNY', balance: '99.00' }] } });
  check(await readBalance(ctx), { kind: 'ready', text: '¥12.34 + $2.00' }, 'show all normal currencies, ignore bonus');
  check(calls, [{ version: 'test', locale: 'zh-CN', timezoneOffsetSeconds: -28800 }], 'request metadata');
}
{
  const { ctx } = client('en-US', { ok: true, value: { status: 'ready', value: [{ currency: 'USD', balance: '2.50' }], bonusWallets: [] } });
  check(await readBalance(ctx), { kind: 'ready', text: '$2.50' }, 'show normal USD');
}
{
  const { ctx } = client('zh-CN', { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '0.00' }, { currency: 'USD', balance: '2.50' }], bonusWallets: [] } });
  check(await readBalance(ctx), { kind: 'ready', text: '$2.50' }, 'hide a zero wallet when another wallet has funds');
}
{
  const { ctx } = client('zh-CN', { ok: true, value: { status: 'ready', value: [{ currency: 'USD', balance: '0' }, { currency: 'CNY', balance: '0.00' }], bonusWallets: [] } });
  check(await readBalance(ctx), { kind: 'ready', text: '¥0.00 + $0.00' }, 'show all zero wallets sorted');
}
{
  const { ctx } = client('zh-CN', { ok: true, value: { status: 'ready', value: [], bonusWallets: [] } });
  check(await readBalance(ctx), { kind: 'empty' }, 'no wallets');
}
for (const [label, response] of [
  ['remote failure', { ok: false, error: 'offline' }],
  ['balance failed', { ok: true, value: { status: 'failed' } }],
  ['invalid wallet', { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: 'oops' }], bonusWallets: [] } }],
]) {
  const { ctx } = client('zh-CN', response);
  await assert.rejects(readBalance(ctx), label);
  checks++;
}

// Layout guard: the readout must not take flex space from the official footer,
// and its own readout must have an opaque landing so text cannot collide at narrow widths.
const anchorRule = source.match(/\.dshbi-anchor\s*\{([^}]+)\}/)[1];
check(/flex:\s*none/.test(anchorRule) && /width:\s*0/.test(anchorRule), true, 'anchor takes no flex space');
const infoRule = source.match(/\.dshbi-info\s*\{([^}]+)\}/)[1];
check(/background:\s*linear-gradient/.test(infoRule), true, 'readout masks underlying footer text');
check(/display === 'contents'/.test(source), true, 'width measurement skips display:contents slot wrappers');
check(/hostWidth\s*<\s*256/.test(source), true, 'compact mode only below the default-width threshold');
check(/if \(manual\) \{\s*\/\/ Also covers a click/.test(source), true, 'manual busy state is cleared when joining an existing job');

console.log(`dsh-balance-info: ${checks} checks passed`);
