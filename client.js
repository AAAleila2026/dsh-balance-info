window.__ModuleLoader__.load({
  id: 'dsh-balance-info',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const NS = 'dsh-balance-info';
    const REFRESH_MS = 30000;
    const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
    const MINUTE_MS = 60 * 1000;
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MESSAGES = {
      zh: {
        offPeak: '谷时', peak: '峰时', toPeak: '转峰', toOffPeak: '转谷',
        shortOffPeak: '谷', shortPeak: '峰',
        balance: '余额', refresh: '刷新余额', retry: '点击重试',
        unavailable: '获取失败', empty: '暂无余额',
      },
      en: {
        offPeak: 'Off-peak', peak: 'Peak', toPeak: 'to peak', toOffPeak: 'to off-peak',
        shortOffPeak: 'Off', shortPeak: 'Peak',
        balance: 'Balance', refresh: 'Refresh balance', retry: 'Click to retry',
        unavailable: 'Unavailable', empty: 'No balance',
      },
    };

    // Official holiday closures, in Beijing dates (inclusive ranges).
    function dateRange(start, end) {
      const result = [];
      const last = Date.parse(end + 'T00:00:00Z');
      for (let at = Date.parse(start + 'T00:00:00Z'); at <= last; at += DAY_MS) {
        result.push(new Date(at).toISOString().slice(0, 10));
      }
      return result;
    }

    const HOLIDAYS = new Set([
      // 2026, 国办发明电〔2025〕7号
      ...dateRange('2026-01-01', '2026-01-03'),
      ...dateRange('2026-02-15', '2026-02-23'),
      ...dateRange('2026-04-04', '2026-04-06'),
      ...dateRange('2026-05-01', '2026-05-05'),
      ...dateRange('2026-06-19', '2026-06-21'),
      ...dateRange('2026-09-25', '2026-09-27'),
      ...dateRange('2026-10-01', '2026-10-07'),
      // 2027, 国办发明电〔2026〕10号
      ...dateRange('2027-01-01', '2027-01-03'),
      ...dateRange('2027-02-05', '2027-02-13'),
      ...dateRange('2027-04-03', '2027-04-05'),
      ...dateRange('2027-05-01', '2027-05-05'),
      '2027-06-09',
      '2027-09-15',
      ...dateRange('2027-10-01', '2027-10-07'),
    ]);

    function isPeakAt(now) {
      const beijing = new Date(now + BEIJING_OFFSET_MS);
      const weekday = beijing.getUTCDay();
      if (weekday === 0 || weekday === 6) return false;
      const date = beijing.toISOString().slice(0, 10);
      if (HOLIDAYS.has(date)) return false;
      const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes();
      return (minutes >= 540 && minutes < 720) || (minutes >= 840 && minutes < 1080);
    }

    /** Current window and the next instant at which the window changes. */
    function scheduleAt(now) {
      const isPeak = isPeakAt(now);
      let next = Math.floor((now + BEIJING_OFFSET_MS) / MINUTE_MS) * MINUTE_MS
        - BEIJING_OFFSET_MS + MINUTE_MS;
      // The longest closure plus adjacent weekend is well under 40 days.
      for (let i = 0; i < 60 * 24 * 40; i++) {
        if (isPeakAt(next) !== isPeak) return { isPeak, nextTransition: next };
        next += MINUTE_MS;
      }
      return { isPeak, nextTransition: next };
    }

    function formatClock(epochMs) {
      const beijing = new Date(epochMs + BEIJING_OFFSET_MS);
      return String(beijing.getUTCHours()).padStart(2, '0') + ':'
        + String(beijing.getUTCMinutes()).padStart(2, '0');
    }

    /**
     * Formats a decimal amount without binary floating-point rounding.
     * Non-negative amounts match the official card: round down to cents;
     * positive dust shows "<symbol>0.01". Negative dust shows "-<symbol>0.01".
     */
    function formatBalance(raw, currency) {
      if (typeof raw !== 'string') return null;
      const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
      if (!match) return null;
      const negative = match[1] === '-';
      const whole = match[2] || '';
      const fraction = match[3] !== undefined ? match[3] : (match[4] || '');
      const exponent = match[5] === undefined ? 0 : Number(match[5]);
      if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 200) return null;
      const mantissa = BigInt((whole + fraction).replace(/^0+(?=\d)/, '') || '0');
      const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : (currency ? currency + ' ' : '');
      if (mantissa === 0n) return symbol + '0.00';

      const scale = fraction.length - exponent;
      let cents;
      if (scale <= 2) {
        cents = mantissa * (10n ** BigInt(2 - scale));
      } else {
        cents = mantissa / (10n ** BigInt(scale - 2));
      }
      if (cents === 0n) return (negative ? '-' : '<') + symbol + '0.01';
      const digits = cents.toString().padStart(3, '0');
      const integer = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      const formatted = integer + '.' + digits.slice(-2);
      return (negative ? '-' : '') + symbol + formatted;
    }

    async function readBalance(ctx) {
      const metadata = ctx.accountUi.clientMetadata(ctx.locale.getSnapshot().active);
      const result = await ctx.remote.account.getBalance(metadata);
      if (!result || result.ok !== true) throw new Error('balance request failed');
      const balance = result.value;
      if (!balance || balance.status !== 'ready') throw new Error('balance unavailable');
      const wallets = (Array.isArray(balance.value) ? balance.value : [])
        .filter(item => item && typeof item.balance === 'string');
      if (wallets.length === 0) return { kind: 'empty' };
      // Normal wallets only; show every currency the account actually holds.
      const order = currency => currency === 'CNY' ? 0 : currency === 'USD' ? 1 : 2;
      const formatted = wallets
        .map(item => ({
          currency: item.currency,
          text: formatBalance(item.balance, item.currency),
        }))
        .sort((a, b) => order(a.currency) - order(b.currency));
      if (formatted.some(item => item.text === null)) {
        throw new Error('unrecognized balance amount');
      }
      const nonZero = formatted.filter(item => item.text !== formatBalance('0', item.currency));
      const visible = nonZero.length > 0 ? nonZero : formatted;
      return { kind: 'ready', text: visible.map(item => item.text).join(' + ') };
    }

    const CSS = `
.dshbi-anchor {
  flex: none;
  width: 0;
  height: 0;
  margin-left: auto;
  position: relative;
  z-index: 2;
  pointer-events: none;
}
.dshbi-info {
  position: absolute;
  right: 0;
  top: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  box-sizing: border-box;
  padding: 0 8px 0 14px;
  background: linear-gradient(to right, transparent 0, var(--dsw-specific-sidebar-fill) 14px);
  transform: translateY(10px);
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 400;
  line-height: 15px;
  letter-spacing: normal;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  -webkit-user-select: none;
  user-select: none;
  pointer-events: auto;
}
.dshbi-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 15px;
  color: var(--dsw-alias-label-secondary);
}
.dshbi-dot {
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--dsw-static-deepseek-500);
}
.dshbi-dot[data-peak='true'] {
  background: var(--dsw-static-amber-500);
}
.dshbi-balance {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 17px;
  margin: -1px -4px -1px 0;
  padding: 1px 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: 15px;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  transition: background-color 120ms ease;
}
.dshbi-balance::after {
  content: '';
  position: absolute;
  inset: -4px -2px;
  border-radius: 8px;
}
.dshbi-caption {
  color: var(--dsw-alias-label-secondary);
  font-weight: 400;
}
.dshbi-amount {
  color: var(--dsw-alias-label-secondary);
  font-weight: 600;
  transition: opacity 120ms ease;
}
.dshbi-balance[data-status='idle'] .dshbi-amount,
.dshbi-balance[data-status='empty'] .dshbi-amount {
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
}
.dshbi-balance[data-busy='true'] {
  cursor: progress;
}
.dshbi-balance[data-busy='true'] .dshbi-amount {
  opacity: 0.45;
}
@media (hover: hover) {
  .dshbi-balance:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dshbi-balance:hover .dshbi-caption {
    color: var(--dsw-alias-label-primary);
  }
}
.dshbi-balance:active {
  background: var(--dsw-alias-interactive-bg-active);
}
.dshbi-balance:focus-visible {
  outline: 2px solid var(--dsw-static-deepseek-450);
  outline-offset: -1px;
}
.dshbi-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
`;

    function BalanceInfo({ ctx, t, wide }) {
      const [account, setAccount] = useState(() => ctx.accountUi.getSnapshot());
      const [, setLocaleRevision] = useState(0);
      const [accountRevision, setAccountRevision] = useState(0);
      const [now, setNow] = useState(() => Date.now());
      const [data, setData] = useState({ status: 'idle', text: '' });
      const [manualBusy, setManualBusy] = useState(false);
      const [hostWidth, setHostWidth] = useState(0);
      const anchorRef = useRef(null);
      const aliveRef = useRef(true);
      const generationRef = useRef(0);
      const inFlightRef = useRef(null);
      const freshRequestedRef = useRef(false);
      const active = wide && account.view?.status === 'credential-stored';

      useEffect(() => {
        aliveRef.current = true;
        setAccount(ctx.accountUi.getSnapshot());
        const offAccount = ctx.on('account-ui/change', (_snapshot, reset) => {
          setAccount(ctx.accountUi.getSnapshot());
          if (reset) {
            generationRef.current++;
            inFlightRef.current = null;
            freshRequestedRef.current = false;
            setData({ status: 'idle', text: '' });
            setManualBusy(false);
            setAccountRevision(value => value + 1);
          }
        });
        const offLocale = ctx.on('locale/change', () => {
          setLocaleRevision(value => value + 1);
        });
        return () => {
          aliveRef.current = false;
          generationRef.current++;
          inFlightRef.current = null;
          freshRequestedRef.current = false;
          if (typeof offAccount === 'function') offAccount();
          if (typeof offLocale === 'function') offLocale();
        };
      }, [ctx]);

      // The slots render through display:contents wrappers (zero clientWidth).
      // Walk up to the actual footer box so compact mode follows the sidebar.
      useEffect(() => {
        if (!active) return undefined;
        const anchor = anchorRef.current;
        let host = anchor && anchor.parentElement;
        const view = anchor && anchor.ownerDocument && anchor.ownerDocument.defaultView;
        while (host && view && view.getComputedStyle(host).display === 'contents') {
          host = host.parentElement;
        }
        if (!host) return undefined;
        const update = () => setHostWidth(host.clientWidth);
        update();
        if (typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(host);
        return () => observer.disconnect();
      }, [active]);

      useEffect(() => {
        let timer;
        const tick = () => {
          const current = Date.now();
          setNow(current);
          const info = scheduleAt(current);
          timer = setTimeout(tick, Math.min(60000, Math.max(30, info.nextTransition - current + 40)));
        };
        tick();
        return () => clearTimeout(timer);
      }, []);

      const load = useCallback((manual, forceFresh = manual) => {
        if (!active) return Promise.resolve();
        const generation = generationRef.current;
        if (manual) setManualBusy(true);
        if (forceFresh) freshRequestedRef.current = true;
        let first = true;
        let job = inFlightRef.current;
        if (!job) {
          job = (async () => {
            try {
              while (first || freshRequestedRef.current) {
                first = false;
                freshRequestedRef.current = false;
                let next;
                try {
                  const result = await readBalance(ctx);
                  next = result.kind === 'ready'
                    ? { status: 'ready', text: result.text }
                    : { status: 'empty', text: '' };
                } catch (_error) {
                  next = { status: 'error', text: '' };
                }
                if (!aliveRef.current || generationRef.current !== generation) return;
                setData(next);
              }
            } finally {
              if (aliveRef.current && generationRef.current === generation
                && inFlightRef.current === job) {
                inFlightRef.current = null;
              }
            }
          })();
          inFlightRef.current = job;
        }
        if (manual) {
          // Also covers a click that joins an automatic or official refresh job.
          void job.finally(() => {
            if (aliveRef.current && generationRef.current === generation) setManualBusy(false);
          });
        }
        return job;
      }, [active, ctx]);

      useEffect(() => {
        if (!active) {
          generationRef.current++;
          inFlightRef.current = null;
          freshRequestedRef.current = false;
          setData({ status: 'idle', text: '' });
          setManualBusy(false);
          return undefined;
        }
        generationRef.current++;
        freshRequestedRef.current = false;
        void load(false, false);
        const interval = setInterval(() => { void load(false, false); }, REFRESH_MS);
        const onFocus = () => { void load(false, false); };
        const onVisibility = () => {
          if (document.visibilityState === 'visible') void load(false, false);
        };
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
          clearInterval(interval);
          window.removeEventListener('focus', onFocus);
          document.removeEventListener('visibilitychange', onVisibility);
          generationRef.current++;
          inFlightRef.current = null;
          freshRequestedRef.current = false;
        };
      }, [active, accountRevision, load]);

      useEffect(() => {
        return ctx.on('account-ui/refresh', () => load(false, true));
      }, [ctx, load]);

      if (!active) return null;

      const info = scheduleAt(now);
      const period = info.isPeak ? t('peak') : t('offPeak');
      const shortPeriod = info.isPeak ? t('shortPeak') : t('shortOffPeak');
      const target = info.isPeak ? t('toOffPeak') : t('toPeak');
      const clock = formatClock(info.nextTransition);
      const compact = hostWidth > 0 && hostWidth < 256;
      const timeLine = (compact ? shortPeriod : period) + ' · ' + clock + ' ' + target;
      const amount = data.status === 'ready' ? data.text
        : data.status === 'error' ? t('unavailable')
          : data.status === 'empty' ? t('empty') : '--';
      const action = data.status === 'error' ? t('retry') : t('refresh');
      const ariaLabel = [t('balance'), amount, action].join(' ');

      return h('div', { className: 'dshbi-anchor', ref: anchorRef },
        h('div', { className: 'dshbi-info' },
          h('div', { className: 'dshbi-line' },
            h('span', {
              className: 'dshbi-dot', 'data-peak': info.isPeak ? 'true' : 'false', 'aria-hidden': 'true',
            }),
            h('span', { className: 'dshbi-time' }, timeLine)),
          h('button', {
            type: 'button',
            className: 'dshbi-balance',
            'data-busy': manualBusy ? 'true' : 'false',
            'data-status': data.status,
            'aria-busy': manualBusy ? 'true' : 'false',
            title: action,
            'aria-label': ariaLabel,
            onClick: () => { void load(true, true); },
          },
            h('span', { className: 'dshbi-caption' }, t('balance')),
            h('span', { className: 'dshbi-amount' }, amount)),
          h('span', { className: 'dshbi-sr', role: 'status', 'aria-live': 'polite' },
            data.status === 'ready' ? t('balance') + ' ' + data.text
              : data.status === 'error' ? t('balance') + ' ' + t('unavailable')
                : data.status === 'empty' ? t('balance') + ' ' + t('empty') : '')));
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.account', 'remoteAccess', 'accountUi'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, MESSAGES), 'balance-info: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-plugin', NS);
          style.setAttribute('data-plugin-css', 'balance-info');
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => { style.remove(); };
        }, 'balance-info: styles');
        const Info = props => h(BalanceInfo, { ...props, ctx, t });
        ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register({ name: 'sidebar.footer.action', id: NS, order: 500 }, Info)));
      },
      __test: {
        REFRESH_MS, MESSAGES, HOLIDAYS, isPeakAt, scheduleAt, formatClock,
        formatBalance, readBalance, BalanceInfo,
      },
    };
  },
});
