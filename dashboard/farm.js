(function (root) {
  'use strict';

  const radar = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.Radar;
  const DEFAULTS = { ticket: 5000, weeks: 12 };
  const QUOTE_DATE = '28 Nov 2026';
  const COST_OF_CAPITAL = 0.04;
  const HOURLY_BAR = 25;
  const round = usd => Math.round(usd * 100) / 100;
  // USD cents: fund, approve, deposit, withdraw, revoke.
  const CHAINS = {
    Ethereum: ['ETH', 160, 240, 410, 480, 200],
    Base: ['ETH', 30, 21, 36, 42, 18],
    Solana: ['SOL', 35, 0, 28, 35, 0],
    Arbitrum: ['ETH', 45, 31, 55, 62, 28],
    Ink: ['ETH', 45, 26, 44, 50, 23],
    Optimism: ['ETH', 45, 32, 49, 58, 28],
    Monad: ['MON', 39, 27, 46, 55, 23],
    Plasma: ['XPL', 46, 27, 45, 52, 22],
    Binance: ['BNB', 44, 31, 48, 56, 27],
    Avalanche: ['AVAX', 82, 48, 73, 88, 40],
    Polygon: ['POL', 41, 25, 35, 42, 23],
    Tron: ['TRX', 135, 230, 420, 450, 200],
    Flare: ['FLR', 52, 30, 47, 55, 25],
    Sui: ['SUI', 43, 0, 33, 45, 0],
    Aptos: ['APT', 52, 0, 37, 50, 0],
    Stellar: ['XLM', 43, 0, 31, 41, 0],
    'Hyperliquid L1': ['HYPE', 75, 40, 68, 80, 36],
    'Plume Mainnet': ['PLUME', 41, 26, 42, 55, 25]
  };
  const FALLBACK = ['native gas', 200, 250, 480, 560, 220];
  const cash = cents => '$' + (cents / 100).toFixed(2);
  const dollars = n => '$' + Math.round(n).toLocaleString('en-US');
  const chainCost = chain => CHAINS[chain] || FALLBACK;

  const ROUTES = {
    tydro: {
      chain: 'Ink', asset: 'USDC', venue: 'Tydro · USDC reserve', source: 'forum.tydro.com/t/tydroinkpoints-incentives-renewals/21',
      evidence: '4.10% USDC interest + points proxy.', apy: 0.041, high: 0.041,
      links: ['yields.llama.fi/chart/4d296741-940d-44c1-a729-f6bd1f330f6f', 'forum.tydro.com/t/risk-stewards-supply-and-borrow-cap-increases-2026-11-16/101', 'docs.morpho.org/learn/governance/morpho-token/'],
      basis: '35k pts/wk × share of $64.1M. $/pt = Morpho’s 4.9% × implied mark ÷ (76,550 pts/wk × 52 assumed weeks). Assumes renewal and equal points. Low: APY −25%, points $0. High uses P75 mark.',
      points: (ticket, days, value) => {
        const points = 35000 * (days / 7) * ticket / (64.1e6 + ticket);
        return [0, value.point, value.bands[2]].map(mark => points * 0.049 * mark / (76550 * 52));
      },
      mode: 'lend', check: 'Check USDC liquidity and points renewal.',
      monitor: 'Exit at 90% USDC utilization, bad debt or a campaign lapse.',
    },
    curvance: {
      chain: 'Monad', asset: 'USDC', venue: 'Curvance · wsrUSD / USDC', source: 'app.curvance.com/market',
      evidence: '5.40% APY incl. 1.31% incentives.', apy: 0.054, low: 0.0409, high: 0.0607, claim: 2,
      links: ['yields.llama.fi/chart/6ecbd541-f13e-5f59-93cf-7ba92ce3606e'], basis: 'Low strips incentives. High is the 30d mean. Bytes credit $0.',
      exit: 'Withdraw USDC. Claim and sell the liquid incentive token.',
      mode: 'lend', monitor: 'Watch wsrUSD pricing and USDC liquidity. Exit on stale oracle or 90% utilization.',
    },
    'steakhouse-financial': {
      chain: 'Base', asset: 'USDC', venue: 'Morpho · Steakhouse Prime V1 (…83b2)', source: 'app.morpho.org/base/vault/0xBEEFE94c8aD530842bfE7d8B397938fFc1cb83b2',
      evidence: '4.18% quoted APY net of vault fees.', apy: 0.0418,
      mode: 'vault', monitor: 'Track cbBTC/cbETH. Exit below two tickets of idle USDC.',
    },
    gauntlet: {
      chain: 'Base', asset: 'USDC', venue: 'Morpho · Gauntlet USDC Prime V2 (…56f0)', source: 'app.morpho.org/base/vault/0x050cE30b927Da55177A4914EC73480238BAD56f0',
      evidence: '4.26% quoted net APY. 30d APY 5.13%.', apy: 0.0426, high: 0.0513,
      mode: 'vault', monitor: 'Exit before forced adapter deallocation is needed.',
    },
    'hylo-protocol': {
      chain: 'Solana', asset: 'USDC', venue: 'Loopscale · USDC Hylo', source: 'app.loopscale.com/vault/8Fm99pB76gWxfHRtY9Uoxn22tL5TNStarjNEwbZNBMM8',
      evidence: '7.84% APY incl. 3.40% hyUSD rewards.', apy: 0.0784, low: 0.0444, high: 0.0837, claim: 2,
      links: ['yields.llama.fi/chart/f6c96c60-e45a-5088-ac6d-2e48e20a7081'], basis: 'Low strips rewards. High is the 30d mean. XP credit $0.', mode: 'vault',
      check: 'Check fees and idle USDC. Do not pledge shares.',
      monitor: 'Exit before idle USDC falls below two tickets.',
      exit: 'Redeem for USDC and track any queue. Claim and sell hyUSD rewards.',
    },
    'project-0': {
      chain: 'Solana', asset: 'USDC', venue: 'Project 0 · USDC lending bank',
      source: 'yields.llama.fi/chart/696684da-0982-4270-b7b7-bd9cd9c65687', links: ['docs.marginfi.com/protocol-overview/program-addresses'],
      evidence: '5.82% USDC APY. 30d mean 8.63%.', apy: 0.0582, high: 0.0863,
      mode: 'lend', check: 'Check P0 USDC cash and withdrawal caps.',
      monitor: 'Exit below two tickets of available USDC or if APY falls below carry.',
    },
    axis: {
      chain: 'Ethereum', asset: 'USDT', venue: 'Curve · Axis USDx / USDT', source: 'axis.to/insights/Whats-Next-for-USDx-and-Coordinates',
      evidence: '90-day Coordinates. Unpriced.', mode: 'swap', gate: 'Coordinates unpriced',
      monitor: 'Exit on 50 bps slippage or loss of eligibility.',
    },
    onre: {
      chain: 'Solana', asset: 'USDC', venue: 'Jupiter · USDC ↔ ONyc via Orca', source: 'core.api.onre.finance/data/live-apy',
      evidence: '11.02% NAV APY. 1 point/ONyc/day.',
      links: ['core.api.onre.finance/data/nav?includeApy', 'docs.onre.finance/onyc-in-defi/onre-points-program', 'www.onre.finance/blog/secondary-market-access-one-liquidity-hits-orca'],
      apy: 0.1102, low: 0.10341567710532695, high: 0.1170323893316434,
      basis: 'Annualized NAV quartiles: 465 overlapping 84d windows (May 2025–Nov 2026). Points $0 in low/base. Upside: old Orca LP terms (0.2% supply/$1M, 30% unlock at ~90d) × assumed ½ for 1× wallet vs 2× LP × P75 implied mark. Loss and exit tails excluded.',
      points: (ticket, days, value) => [0, 0, value.bands[2] * 0.002 * 0.3 * 0.5 * ticket / 1e6 * Math.min(days / 90, 1)],
      mode: 'swap', check: 'Check ONyc eligibility and Jupiter quotes (≤25 bps per leg).',
      monitor: 'Track NAV, exit quote and points. Exit on NAV alert or sustained >0.5% discount.',
      exit: 'Sell ONyc to USDC on Jupiter with minimum output.',
    },
    usdd: {
      chain: 'Tron', asset: 'USDD', venue: 'JustLend V1 · jUSDD', source: 'app.justlend.org/marketDetailNew?jtokenAddress=TKFRELGGoRgiayhwJTNNLqCNjFoLBh3Mnf',
      evidence: '3.96% mining APY paid in USDD.', apy: 0.0396,
      mode: 'lend', claim: 1, check: 'Check jUSDD, mining epoch and usable cash.',
      exit: 'Redeem jUSDD to USDD and claim the USDD mining rewards.',
    }
  };

  const PLAYS = {
    lend: ['Supply without debt', 'Check cap, oracle and cash.', 'Exit at 90% utilization or oracle pause.', 'Withdraw from the same reserve.'],
    vault: ['Deposit and record shares', 'Check fees and exit cash.', 'Exit if queue exceeds 48h.', 'Redeem shares.'],
    swap: ['Swap with a minimum output', 'Quote both legs within 50 bps.', 'Exit on 1% peg move.', 'Reverse swap with a minimum output.'],
    inspect: ['Keep funds idle', 'Check eligibility.', 'Verify payout.', 'Test exit first.'],
  };

  function routeOf(p) {
    const named = ROUTES[p.slug];
    if (named && p.chains.includes(named.chain)) return named;
    const chain = p.chains.find(name => Object.hasOwn(CHAINS, name)) || p.chains[0] || 'Unlisted';
    return { chain, asset: 'quote asset', venue: p.name, mode: 'inspect' };
  }

  function farmVerdict(net, lowNet, hourly) {
    if (net <= 0) return 'SKIP';
    return lowNet > 0 && hourly >= HOURLY_BAR ? 'FARM' : 'MARGINAL';
  }

  function rewardCases(route, value, days) {
    const base = route.apy || 0;
    const apys = [route.low ?? base * 0.75, base, route.high ?? base * 1.25];
    const at = (ticket, i, points = i) => ticket * ((1 + apys[i]) ** (days / radar.YEAR) - 1)
      + (route.points?.(ticket, days, value)[points] || 0);
    return { apys, at };
  }

  function farmPlan(p, value, settings = DEFAULTS) {
    const route = routeOf(p);
    const [open, check, monitor, exit] = PLAYS[route.mode];
    const [gas, funding, approval, deposit, withdraw, revoke] = chainCost(route.chain);
    const { ticket, weeks } = settings;
    const days = weeks * 7;
    const stressed = (p.change_7d ?? 0) <= -10;
    const stop = Math.round(p.tvl_usd * (stressed ? 0.88 : 0.80));
    const slippage = route.mode === 'swap' ? 25 : 0;
    const pilot = amount => Math.min(50, amount * 0.05);
    const swap = amount => Math.round(amount * slippage / 100);
    const carry = amount => Math.round(amount * COST_OF_CAPITAL * days / radar.YEAR * 100);
    const claim = (route.claim || 0) * deposit;
    const fixed = funding + 2 * (approval + deposit + withdraw) + revoke + claim;
    const friction = amount => 2 * (swap(amount) + swap(pilot(amount)));
    const costAt = amount => (fixed + friction(amount) + carry(amount)) / 100;
    const { apys, at } = rewardCases(route, value, days);
    const netAt = (amount, i, points) => round(round(i < 0 ? 0 : at(amount, i, points)) - costAt(amount));
    const cost = costAt(ticket);
    const gross = round(at(ticket, 1));
    const net = netAt(ticket, 1);
    const lowNet = netAt(ticket, 0);
    const exitAt = 'Day ' + days;
    const steps = [
      ['Day 0', 'Check access & exit', route.check || check, 8, 0],
      ['Day 0', 'Fund on ' + route.chain, 'Stage ' + dollars(ticket) + ' ' + route.asset + ' plus ' + gas + ' gas.', 5, funding],
      ['Day 0', 'Verify signatures', approval ? 'Verify spender. Approve only the pilot. Reject random links.' : 'Verify program ID and token accounts. Reject blind signatures.', 4, approval],
      ['Day 0', 'Pilot', 'Test ' + dollars(pilot(ticket)) + ' in and out.', 9, deposit + withdraw + 2 * swap(pilot(ticket))],
      ['After pilot', 'Open position', `${open} at ${route.venue} with ${dollars(ticket)} ${route.asset}.`, 7, approval + deposit + swap(ticket)],
      ['Weekly ×' + weeks, 'Monitor', route.monitor || monitor, 4 * weeks, 0],
      ['Any day', 'TVL stop', 'Exit below ' + dollars(stop) + ' ' + p.name + ' TVL (' + (stressed ? '−12%' : '−20%') + ') or if exits pause.', 3, 0],
      [exitAt, 'Exit to ' + route.asset, route.exit || exit, 7 + 3 * (route.claim || 0), withdraw + swap(ticket) + claim],
      [exitAt, 'Reconcile wallet', 'Record balance and points. ' + (approval ? 'Revoke approval.' : 'Close refundable accounts only.'), 5, revoke],
      ['Days 1–' + days, 'Capital carry', dollars(ticket) + ' at 4% annual.', 0, carry(ticket)],
    ].map(([when, title, action, minutes, cents]) => ({ when, title, action, minutes, cents }));
    const minutes = steps.reduce((total, step) => total + step.minutes, 0);
    const ledger = steps.reduce((total, step) => total + step.cents, 0);
    const hourly = round(net * 60 / minutes);
    const verdict = farmVerdict(net, lowNet, hourly);
    const reason = verdict === 'SKIP' ? gross ? 'Costs meet or exceed payout' : route.gate || 'No verified payout quote'
      : lowNet <= 0 ? 'P25 at or below break-even' : hourly < HOURLY_BAR ? 'Below hourly hurdle' : 'Passes both hurdles';
    if (ledger !== Math.round(cost * 100)) throw new Error('Step cost mismatch for ' + p.slug);
    return { verdict, reason, route, gas, steps, days, minutes, cost, gasCost: fixed / 100,
      execution: friction(ticket) / 100, carry: carry(ticket) / 100, gross, net, lowNet, hourly, apys, netAt };
  }

  function buildRadar(snapshot) {
    const ledger = radar.ledgerOf(snapshot);
    const model = radar.fitModel(ledger);
    const rows = [...ledger.Watchlist, ...ledger.Early].map(p => {
      const value = radar.impliedValue(p, model);
      const plan = farmPlan(p, value);
      return { p, value, plan, implied: Math.max(1, Math.round(value.point)) };
    }).sort((a, b) => b.implied - a.implied || radar.compare(a.p.slug, b.p.slug));

    const board = { rows: rows.map((row, index) => {
      const { p, plan } = row;
      row.rank = index + 1;
      return {
        slug: p.slug, name: p.name, rank: row.rank, cohort: p.bucket,
        implied_value_usd: row.implied, token_status: 'no token recorded',
        farm_steps: plan.steps.map((s, i) => `${s.when} · ${s.title}. ${i ? '' : `${plan.verdict} · ${plan.reason}. `}${s.action} ${cash(s.cents)} · ${s.minutes} min active.`),
      };
    }) };
    return { ledger, model, rows, board };
  }

  function boardFacts(board, ledger, snapshot) {
    const rows = board.rows;
    const slugs = new Set(rows.map(row => row.slug));
    let hash = 2166136261;
    for (const byte of new TextEncoder().encode(JSON.stringify(board))) hash = Math.imul(hash ^ byte, 16777619);
    return {
      rows: rows.length, checksum: (hash >>> 0).toString(16).padStart(8, '0'),
      total: rows.reduce((sum, row) => sum + row.implied_value_usd, 0),
      watched: snapshot.watchlist.filter(slug => slugs.has(slug)).length,
      accounted: radar.BUCKETS.reduce((sum, bucket) => sum + ledger[bucket].length, 0),
      rankOk: slugs.size === rows.length && rows.every((r, i) =>
        r.rank === i + 1 && (!i || r.implied_value_usd <= rows[i - 1].implied_value_usd))
    };
  }

  Object.assign(radar, { DEFAULTS, HOURLY_BAR, QUOTE_DATE, chainCost,
    farmPlan, farmVerdict, buildRadar, boardFacts });
  if (typeof module !== 'undefined' && module.exports) module.exports = radar;
})(globalThis);
