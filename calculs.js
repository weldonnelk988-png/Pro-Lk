/* =====================================================================
   CARNET PRO — MOTEUR DE CALCULS FINANCIERS
   Module autonome, sans dépendance. Fonctionne dans le navigateur
   (window.CALC) et sous Node (module.exports) pour les tests.
   Règles de précision :
   - Tout montant monétaire est stocké en ENTIERS d'unités mineures
     (USD → cents ; USC → l'unité USC elle-même ; EUR → cents).
   - Les lots sont stockés en "centi-lots" entiers (0.11 lot = 11).
   - Les ratios (R multiples, winrate, PF) sont des flottants calculés
     à partir d'entiers, arrondis uniquement à l'affichage.
   ===================================================================== */
(function (root) {
  'use strict';

  /* ---------- Helpers numériques ---------- */

  // Unités mineures par unité majeure selon la devise du compte.
  // USC = compte cent : le solde affiché EST déjà en centimes US.
  const MINOR_PER_MAJOR = { USD: 100, USC: 1, EUR: 100 };

  function minorPerMajor(cur) { return MINOR_PER_MAJOR[cur] || 100; }

  function toMinor(x, cur) {
    if (x === null || x === undefined || isNaN(x)) return 0;
    return Math.round(Number(x) * minorPerMajor(cur));
  }
  function toMajor(m, cur) {
    if (m === null || m === undefined || isNaN(m)) return 0;
    return Number(m) / minorPerMajor(cur);
  }
  // Renvoie 0 si non fini (utilisé pour les arrondis sûrs)
  function round(x, n) {
    const p = Math.pow(10, n === undefined ? 2 : n);
    return Math.round((x + Number.EPSILON) * p) / p;
  }
  function round2(x) { return round(x, 2); }
  function sum(arr, fn) {
    let s = 0;
    for (const it of arr) s += fn ? Number(fn(it)) || 0 : Number(it) || 0;
    return s;
  }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function avg(arr, fn) { return arr.length ? sum(arr, fn) / arr.length : 0; }

  // Générateur pseudo-aléatoire déterministe (pour Monte Carlo testable)
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Devises ---------- */

  // 1 USC = 0.01 USD
  function uscToUsd(usc) { return round2(Number(usc) / 100); }
  function usdToUsc(usd) { return Math.round(Number(usd) * 100); }
  // Convertit un montant mineur d'une devise vers une autre.
  // USD (cents) et USC (unités "centime US") partagent la même échelle :
  // 1 USC = 1 cent USD → la conversion des montants mineurs est l'identité.
  function convertMinor(minor, from, to) {
    if (from === to) return minor;
    const pair = [from, to].sort().join('-');
    if (pair === 'USD-USC' || pair === 'EUR-USD' || pair === 'EUR-USC') return minor;
    return minor;
  }
  function fmtMoney(minor, cur) {
    const v = toMajor(minor, cur);
    const nf = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: cur === 'USC' ? 0 : 2, maximumFractionDigits: cur === 'USC' ? 0 : 2 });
    const s = nf.format(v);
    if (cur === 'USD') return s + ' $';
    if (cur === 'EUR') return s + ' €';
    return s + ' USC';
  }
  function fmtSigned(minor, cur) {
    const s = fmtMoney(Math.abs(minor), cur);
    if (minor > 0) return '+' + s;
    if (minor < 0) return '-' + s;
    return s;
  }

  /* ---------- Instruments & valeur du point ---------- */

  // Spécifications par défaut (personnalisables via overrides dans l'app)
  // pip = plus petit incrément pris en compte, contract = taille d'1 lot
  const INSTRUMENTS = {
    EURUSD: { pip: 0.0001, contract: 100000, quote: 'USD', digits: 5 },
    GBPUSD: { pip: 0.0001, contract: 100000, quote: 'USD', digits: 5 },
    AUDUSD: { pip: 0.0001, contract: 100000, quote: 'USD', digits: 5 },
    NZDUSD: { pip: 0.0001, contract: 100000, quote: 'USD', digits: 5 },
    USDJPY: { pip: 0.01, contract: 100000, quote: 'JPY', digits: 3 },
    USDCHF: { pip: 0.0001, contract: 100000, quote: 'CHF', digits: 5 },
    USDCAD: { pip: 0.0001, contract: 100000, quote: 'CAD', digits: 5 },
    XAUUSD: { pip: 0.01, contract: 100, quote: 'USD', digits: 2 },
    XAGUSD: { pip: 0.001, contract: 5000, quote: 'USD', digits: 3 },
    US30:   { pip: 1, contract: 1, quote: 'USD', digits: 1 },
    NAS100: { pip: 1, contract: 1, quote: 'USD', digits: 1 },
    SPX500: { pip: 1, contract: 1, quote: 'USD', digits: 1 },
    GER40:  { pip: 1, contract: 1, quote: 'EUR', digits: 1 },
    BTCUSD: { pip: 1, contract: 1, quote: 'USD', digits: 2 },
    ETHUSD: { pip: 0.01, contract: 1, quote: 'USD', digits: 2 }
  };

  function normSymbol(sym) {
    return String(sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  function specOf(symbol, overrides) {
    const n = normSymbol(symbol);
    if (overrides && overrides[n]) return overrides[n];
    return INSTRUMENTS[n] || { pip: 0.0001, contract: 100000, quote: 'USD', digits: 5 };
  }

  // Valeur en USD d'1 point (1 pip) pour 1.0 lot, au prix donné.
  // Pour les paires dont la devise de cotation n'est pas l'USD (ex USDJPY),
  // "price" sert de taux de conversion (prix de la paire elle-même).
  function pointValueUSD(symbol, price, overrides) {
    const s = specOf(symbol, overrides);
    const perPointQuote = s.contract * s.pip;      // en devise de cotation
    if (s.quote === 'USD') return perPointQuote;
    const p = Number(price) || 1;
    if (s.quote === 'JPY') return perPointQuote / p;
    if (s.quote === 'EUR') return perPointQuote * 1.08; // approximation GER40 (surchargeable)
    if (s.quote === 'CHF') return perPointQuote / p;    // USDCHF : prix = taux
    if (s.quote === 'CAD') return perPointQuote / p;
    return perPointQuote;
  }

  /* ---------- Calcul de lot (sizing) ---------- */

  // Calcule le nombre de lots pour un risque donné.
  // riskMinor : risque en unités mineures de la devise du compte
  //             (USD → cents ; USC → unités USC déjà "centimes")
  // slDistance : distance entrée→SL en unités de prix
  const LOT_STEP = 0.01; // centi-lot
  function calcLots(params) {
    const { riskMinor, slDistance, symbol, entryPrice, accountCurrency, overrides } = params;
    const out = { lots: 0, centiLots: 0, actualRiskMinor: 0, riskUSD: 0, warnings: [] };
    if (!(slDistance > 0) || !(riskMinor > 0)) {
      out.warnings.push('Distance SL ou risque invalide.');
      return out;
    }
    // Risque exprimé en USD (USC et cents USD valent tous deux 0.01 $)
    const riskUSD = Number(riskMinor) / 100;
    const s = specOf(symbol, overrides);
    const pv = pointValueUSD(symbol, entryPrice, overrides); // valeur d'1 pip pour 1 lot
    // Perte par lot = (distance en pips) × valeur du pip
    const lossPerLotUSD = (slDistance / s.pip) * pv;
    if (!(lossPerLotUSD > 0)) { out.warnings.push('Valeur du point invalide.'); return out; }
    const lotsRaw = riskUSD / lossPerLotUSD;
    let cl = Math.floor(lotsRaw / LOT_STEP + 1e-9); // arrondi TOUJOURS vers le bas (risque non dépassé)
    if (cl < 1) {
      out.warnings.push('Risque trop faible ou SL trop large : moins que le lot minimum (0.01).');
      cl = 0;
    }
    out.centiLots = cl;
    out.lots = cl * LOT_STEP;
    out.actualRiskUSD = round2(out.lots * lossPerLotUSD);
    // Risque réel dans la devise du compte (USC : ×100 car 1 $ = 100 USC)
    out.actualRiskMinor = Math.round(out.actualRiskUSD * 100);
    return out;
  }

  /* ---------- RR théorique / réel / coût d'opportunité ---------- */

  // RR théorique : distances entrée→TP / entrée→SL. Basé UNIQUEMENT sur
  // l'instantané initial (immuable) — les modifications en cours de trade
  // (currentSL / currentTP) ne changent jamais cette valeur.
  function theoreticalRR(entry, sl, tp) {
    const e = Number(entry), s = Number(sl), t = Number(tp);
    if (!(e > 0) || !(s > 0) || !(t > 0)) return null;
    const risk = Math.abs(e - s);
    const reward = Math.abs(t - e);
    if (!(risk > 0)) return null; // SL = entrée : RR non définissable
    return round2(reward / risk);
  }

  // P&L net d'un trade en unités mineures du compte :
  // somme des partielles − coûts (commissions, swap, frais > 0, déduits)
  function netPnlMinor(trade) {
    const t = trade || {};
    const realized = sum(t.partials || [], p => p.pnlMinor);
    const costs = (Number(t.commissionsMinor) || 0) + (Number(t.swapMinor) || 0) + (Number(t.feesMinor) || 0);
    return Math.round(realized - costs);
  }

  // Agrège toutes les métriques dérivées d'un trade.
  function computeTradeMetrics(trade) {
    const t = trade || {};
    const init = t.initial || {};
    const cur = t.currency || 'USD';
    const m = { currency: cur };
    // 1) RR théorique : priorité à la valeur figée dans l'instantané ;
    //    sinon recalcul depuis les prix initiaux.
    m.theoreticalRR = (init.theoreticalRR !== undefined && init.theoreticalRR !== null)
      ? init.theoreticalRR
      : theoreticalRR(init.entry, init.sl, init.tp);
    // 2) Risque initial (mineur) et lots initiaux (centi-lots)
    m.initialRiskMinor = Number(init.riskMinor) || 0;
    m.initialCentiLots = Number(init.lotsCenti) || 0;
    // 3) Partielles
    const parts = t.partials || [];
    const closedCl = sum(parts, p => p.lotsCenti);
    m.closedCentiLots = closedCl;
    m.remainingCentiLots = Math.max(0, m.initialCentiLots - closedCl);
    m.closedPct = m.initialCentiLots > 0 ? round2(closedCl / m.initialCentiLots * 100) : 0;
    m.hasPartials = parts.length > 0;
    m.partialsCount = parts.length;
    m.partialsR = parts.map(p => ({
      id: p.id, datetime: p.datetime, price: p.price,
      lotsCenti: p.lotsCenti,
      pctOfInitial: m.initialCentiLots > 0 ? round2(p.lotsCenti / m.initialCentiLots * 100) : 0,
      pnlMinor: p.pnlMinor || 0,
      pnlR: m.initialRiskMinor > 0 ? round2((p.pnlMinor || 0) / m.initialRiskMinor) : null
    }));
    // 4) P&L net + RR réel
    m.grossPnlMinor = sum(parts, p => p.pnlMinor);
    m.netPnlMinor = netPnlMinor(t);
    m.actualRR = m.initialRiskMinor > 0 ? round2(m.netPnlMinor / m.initialRiskMinor) : null;
    m.rDiff = (m.theoreticalRR !== null && m.actualRR !== null) ? round2(m.theoreticalRR - m.actualRR) : null;
    // 5) Coût d'opportunité (CONTREFACTUEL, pas une vraie perte)
    if (m.theoreticalRR !== null && m.initialRiskMinor > 0) {
      m.theoWinMinor = Math.round(m.theoreticalRR * m.initialRiskMinor);
      m.opportunityMoneyMinor = Math.round(m.theoWinMinor - m.netPnlMinor);
      m.opportunityR = m.rDiff;
    } else {
      m.theoWinMinor = null; m.opportunityMoneyMinor = null; m.opportunityR = null;
    }
    // 6) Durée
    if (t.openedAt && t.closedAt) {
      m.holdHours = round2((new Date(t.closedAt) - new Date(t.openedAt)) / 3600000);
    } else m.holdHours = null;
    // 7) Statut
    m.status = t.status || (t.closedAt ? 'closed' : 'open');
    return m;
  }

  // Somme des profits "si TP touché" pour une liste de trades (what-if)
  function whatIfHoldToTP(trades) {
    let theo = 0, actual = 0;
    for (const t of trades) {
      const m = computeTradeMetrics(t);
      if (m.theoWinMinor !== null) theo += m.theoWinMinor;
      actual += m.netPnlMinor;
    }
    return { theoWinMinor: theo, actualMinor: actual, gapMinor: theo - actual };
  }

  /* ---------- Zone de breakeven ---------- */

  // Classe un trade : 'win' | 'loss' | 'be' selon la zone configurable
  // (beZoneMinor en unités mineures du compte).
  function classify(t, beZoneMinor) {
    const z = Math.abs(Number(beZoneMinor) || 0);
    const m = computeTradeMetrics(t);
    if (z > 0 && Math.abs(m.netPnlMinor) <= z) return 'be';
    return m.netPnlMinor > 0 ? 'win' : 'loss';
  }

  /* ---------- Filtres (rapports multi-filtres + comparateur A/B) ---------- */

  // Filtres disponibles : journalId, accountId, symbol, strategyId, direction,
  // session, dayOfWeek (1-7), hourFrom/hourTo, dateFrom/dateTo (ISO sur closedAt),
  // tag (setup), emotions[], errors[], grade, withPartial (bool), minR, maxR,
  // status ('closed' par défaut), minRiskPct, maxRiskPct
  function filterTrades(trades, f) {
    const out = [];
    f = f || {};
    // Statut : non défini → clôturés uniquement (comportement historique des stats) ;
    // '' ou 'all' → tous les trades (y compris en cours) ; 'open' / 'closed' → ce statut.
    const wantStatus = (f.status === undefined || f.status === null) ? 'closed' : f.status;
    for (const t of trades) {
      const m = computeTradeMetrics(t);
      if (wantStatus && wantStatus !== 'all' && m.status !== wantStatus) continue;
      if (f.journalId && t.journalId !== f.journalId) continue;
      if (f.accountId && t.accountId !== f.accountId) continue;
      if (f.symbol && normSymbol(t.symbol) !== normSymbol(f.symbol)) continue;
      if (f.strategyId && t.strategyId !== f.strategyId) continue;
      if (f.direction && t.direction !== f.direction) continue;
      if (f.grade && t.grade !== f.grade) continue;
      if (f.withPartial === true && !m.hasPartials) continue;
      if (f.withPartial === false && m.hasPartials) continue;
      if (f.minR !== undefined && f.minR !== null && (m.actualRR === null || m.actualRR < f.minR)) continue;
      if (f.maxR !== undefined && f.maxR !== null && (m.actualRR === null || m.actualRR > f.maxR)) continue;
      const d = t.closedAt ? new Date(t.closedAt) : null;
      if (f.dateFrom && (!d || d < new Date(f.dateFrom))) continue;
      if (f.dateTo && (!d || d > new Date(f.dateTo))) continue;
      if (f.dayOfWeek && (!d || d.getDay() !== Number(f.dayOfWeek))) continue;
      if (f.hourFrom !== undefined && f.hourFrom !== null && d && d.getHours() < f.hourFrom) continue;
      if (f.hourTo !== undefined && f.hourTo !== null && d && d.getHours() > f.hourTo) continue;
      if (f.session && sessionOf(t) !== f.session) continue;
      const tags = t.tags || {};
      if (f.tag && tags.setup !== f.tag) continue;
      if (f.emotion && !(tags.emotions || []).includes(f.emotion)) continue;
      if (f.error && !(tags.errors || []).includes(f.error)) continue;
      out.push(t);
    }
    return out;
  }

  const EMOTION_LIST = ['confiant', 'peur', 'avidité', 'impatient', 'calme', 'stress', 'FOMO', 'revanche'];
  const ERROR_LIST = ['entrée anticipée', 'SL déplacé', 'oversize', 'pas de plan', 'sortie prématurée', 'revenge', 'suremplissement', 'trade hors setup'];
  const GRADE_LIST = ['A', 'B', 'C', 'F'];

  function sessionOf(t) {
    const d = new Date(t.closedAt || t.openedAt);
    const h = d.getHours();
    if (h < 7) return 'Asie';
    if (h < 13) return 'Londres';
    if (h < 21) return 'New York';
    return 'Asie';
  }
  function dayKey(iso) {
    const d = new Date(iso);
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* ---------- Statistiques globales ---------- */

  // stats(trades fermés) : winrate, PF, espérance, drawdown, séries, agrégats…
  // noAB : usage interne (compareAB) pour éviter la récursion infinie.
  function computeStats(trades, opts, noAB) {
    const o = opts || {};
    const beZone = Number(o.beZoneMinor) || 0;
    const closed = trades.filter(t => (t.status || (t.closedAt ? 'closed' : 'open')) === 'closed')
      .sort((a, b) => new Date(a.closedAt) - new Date(b.closedAt));
    const rows = closed.map(t => ({ t, m: computeTradeMetrics(t), cls: classify(t, beZone) }));

    const wins = rows.filter(r => r.cls === 'win');
    const losses = rows.filter(r => r.cls === 'loss');
    const bes = rows.filter(r => r.cls === 'be');
    const n = rows.length;
    const grossWin = sum(wins, r => r.m.netPnlMinor);
    const grossLoss = Math.abs(sum(losses, r => r.m.netPnlMinor));
    const net = grossWin - grossLoss;

    const s = {
      count: n, wins: wins.length, losses: losses.length, be: bes.length,
      winrate: (wins.length + losses.length) > 0 ? round2(wins.length / (wins.length + losses.length) * 100) : 0,
      grossWinMinor: grossWin, grossLossMinor: grossLoss, netMinor: net,
      profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : (grossWin > 0 ? null : 0),
      expectancyMinor: n ? Math.round(net / n) : 0,
      avgWinMinor: wins.length ? Math.round(grossWin / wins.length) : 0,
      avgLossMinor: losses.length ? Math.round(grossLoss / losses.length) : 0,
      payoff: losses.length && wins.length ? round2((grossWin / wins.length) / (grossLoss / losses.length)) : null,
      totalFeesMinor: sum(closed, t => (Number(t.commissionsMinor) || 0) + (Number(t.swapMinor) || 0) + (Number(t.feesMinor) || 0)),
      bestMinor: n ? Math.max.apply(null, rows.map(r => r.m.netPnlMinor)) : 0,
      worstMinor: n ? Math.min.apply(null, rows.map(r => r.m.netPnlMinor)) : 0
    };
    s.payoff = s.avgLossMinor > 0 ? round2(s.avgWinMinor / s.avgLossMinor) : null;

    // R multiples
    const rRows = rows.filter(r => r.m.actualRR !== null);
    s.avgR = rRows.length ? round2(avg(rRows, r => r.m.actualRR)) : null;
    s.sumR = rRows.length ? round2(sum(rRows, r => r.m.actualRR)) : 0;
    s.avgTheoreticalRR = rows.filter(r => r.m.theoreticalRR !== null).length
      ? round2(avg(rows.filter(r => r.m.theoreticalRR !== null), r => r.m.theoreticalRR)) : null;
    s.rrGap = (s.avgR !== null && s.avgTheoreticalRR !== null) ? round2(s.avgTheoreticalRR - s.avgR) : null;

    // Partielles
    const withP = rows.filter(r => r.m.hasPartials);
    s.partialUsagePct = n ? round2(withP.length / n * 100) : 0;
    s.avgClosedPct = withP.length ? round2(avg(withP, r => r.m.closedPct)) : 0;
    // Comparaison avec / sans partielles (module RR)
    s.withPartials = noAB ? null : compareAB(withP.map(r => r.t), rows.filter(r => !r.m.hasPartials).map(r => r.t));
    // Densité de RR (histogramme)
    s.rDistribution = rDistribution(rRows.map(r => r.m.actualRR));

    // Courbe de capital + drawdown (mineur) et en R
    const eq = equityCurve(rows);
    s.equity = eq.points;
    s.maxDrawdownMinor = eq.maxDD;
    s.maxDrawdownR = eq.maxDDR;
    s.finalMinor = eq.final;

    // Séries
    s.streaks = streaksOf(rows.map(r => r.cls));

    // Durées / effet de disposition
    const hw = wins.filter(r => r.m.holdHours !== null);
    const hl = losses.filter(r => r.m.holdHours !== null);
    s.avgHoldWinH = hw.length ? round2(avg(hw, r => r.m.holdHours)) : null;
    s.avgHoldLossH = hl.length ? round2(avg(hl, r => r.m.holdHours)) : null;
    s.dispositionRatio = (s.avgHoldWinH && s.avgHoldLossH) ? round2(s.avgHoldWinH / s.avgHoldLossH) : null;

    // Discipline
    s.disciplineAvg = n ? round2(avg(rows, r => disciplineScore(r.t))) : null;
    s.gradeDistribution = {};
    for (const g of GRADE_LIST) s.gradeDistribution[g] = rows.filter(r => r.t.grade === g).length;

    // Agrégats par dimension
    s.byDay = groupBy(rows, r => { const d = new Date(r.t.closedAt); return ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'][d.getDay()]; });
    s.byHour = groupBy(rows, r => String(new Date(r.t.closedAt).getHours()).padStart(2, '0') + 'h');
    s.bySession = groupBy(rows, r => sessionOf(r.t));
    s.bySymbol = groupBy(rows, r => normSymbol(r.t.symbol));
    s.byStrategy = groupBy(rows, r => r.t.strategyId || 'sans-stratégie');
    s.byGrade = groupBy(rows, r => r.t.grade || '—');
    // Coût des habitudes : chaque émotion / erreur et son impact $
    s.byEmotion = tagCost(rows, 'emotions');
    s.byError = tagCost(rows, 'errors');
    s.bySetup = groupBy(rows, r => (r.t.tags || {}).setup || 'non-classé');

    // Journées
    s.daily = dailySeries(rows);
    s.daysGreen = s.daily.filter(d => d.netMinor > 0).length;
    s.daysRed = s.daily.filter(d => d.netMinor < 0).length;
    s.bestDay = s.daily.reduce((a, b) => (b.netMinor > (a ? a.netMinor : -Infinity)) ? b : a, null);
    s.worstDay = s.daily.reduce((a, b) => (b.netMinor < (a ? a.netMinor : Infinity)) ? b : a, null);

    // MAE / MFE
    const maeRows = rows.filter(r => r.t.mae !== undefined && r.t.mae !== null);
    const mfeRows = rows.filter(r => r.t.mfe !== undefined && r.t.mfe !== null);
    s.maeAvg = maeRows.length ? round2(avg(maeRows, r => Math.abs(r.t.mae))) : null;
    s.mfeAvg = mfeRows.length ? round2(avg(mfeRows, r => Math.abs(r.t.mfe))) : null;
    // SL trop serré : MFE >= 1R mais trade perdant
    s.tooTightSL = rows.filter(r => r.t.mfe !== undefined && r.t.mfe !== null && r.m.initialRiskMinor > 0
      && Math.abs(r.t.mfe) * priceToMinorFactor(r.t) >= r.m.initialRiskMinor && r.cls === 'loss').length;
    s.leftOnTable = rows.filter(r => r.t.mfe !== undefined && r.t.mfe !== null && r.m.initialRiskMinor > 0
      && Math.abs(r.t.mfe) * priceToMinorFactor(r.t) >= 2 * r.m.initialRiskMinor && r.cls === 'loss').length;

    return s;
  }

  // Facteur pour convertir une excursion en prix vers des unités mineures
  // (approx. : valeur du point × points ÷ 0.01 $ — via pointValueUSD)
  function priceToMinorFactor(t) {
    const init = t.initial || {};
    // prix null (trade saisi 100 % manuellement) → aucun facteur fiable
    if (init.entry === null || init.entry === undefined || init.sl === null || init.sl === undefined) return 0;
    const dist = Math.abs(Number(init.entry) - Number(init.sl));
    if (!(dist > 0) || !(init.riskMinor > 0)) return 0;
    // 1 unité de prix = riskMinor / distSL
    return init.riskMinor / dist;
  }

  function rDistribution(rs) {
    const bins = [['≤-3R', -Infinity, -3], ['-3 à -2R', -3, -2], ['-2 à -1R', -2, -1], ['-1 à 0R', -1, 0],
    ['0 à 1R', 0, 1], ['1 à 2R', 1, 2], ['2 à 3R', 2, 3], ['3 à 5R', 3, 5], ['>5R', 5, Infinity]];
    return bins.map(([label, lo, hi]) => ({
      label, count: rs.filter(r => r !== null && r > lo && r <= hi).length
    }));
  }

  function equityCurve(rows) {
    let cum = 0, peak = 0, maxDD = 0, cumR = 0, peakR = 0, maxDDR = 0;
    const points = [{ i: 0, equity: 0, r: 0 }];
    rows.forEach((row, i) => {
      cum += row.m.netPnlMinor;
      cumR += row.m.actualRR || 0;
      if (cum > peak) peak = cum;
      if (peak - cum > maxDD) maxDD = peak - cum;
      if (cumR > peakR) peakR = cumR;
      if (peakR - cumR > maxDDR) maxDDR = round2(peakR - cumR);
      points.push({ i: i + 1, equity: cum, r: round2(cumR), date: row.t.closedAt });
    });
    return { points, maxDD, maxDDR, final: cum };
  }

  function streaksOf(classes) {
    let maxW = 0, maxL = 0, curW = 0, curL = 0;
    for (const c of classes) {
      if (c === 'win') { curW++; curL = 0; maxW = Math.max(maxW, curW); }
      else if (c === 'loss') { curL++; curW = 0; maxL = Math.max(maxL, curL); }
      else { curW = 0; curL = 0; }
    }
    return { maxWinStreak: maxW, maxLossStreak: maxL };
  }

  function groupBy(rows, keyFn) {
    const map = {};
    for (const r of rows) {
      const k = keyFn(r);
      if (k === null || k === undefined) continue;
      if (!map[k]) map[k] = { key: k, count: 0, netMinor: 0, wins: 0, losses: 0, rSum: 0 };
      map[k].count++;
      map[k].netMinor += r.m.netPnlMinor;
      if (r.m.actualRR !== null) map[k].rSum += r.m.actualRR;
      if (r.cls === 'win') map[k].wins++;
      if (r.cls === 'loss') map[k].losses++;
    }
    const arr = Object.values(map);
    for (const g of arr) {
      g.winrate = (g.wins + g.losses) > 0 ? round2(g.wins / (g.wins + g.losses) * 100) : null;
      g.avgR = g.count ? round2(g.rSum / g.count) : null;
    }
    return arr.sort((a, b) => b.netMinor - a.netMinor);
  }

  // Coût en $ de chaque habitude : émotions / erreurs taguées sur les trades
  function tagCost(rows, field) {
    const map = {};
    for (const r of rows) {
      const list = (r.t.tags || {})[field] || [];
      for (const tag of list) {
        if (!map[tag]) map[tag] = { key: tag, count: 0, netMinor: 0, wins: 0, losses: 0, rSum: 0 };
        map[tag].count++;
        map[tag].netMinor += r.m.netPnlMinor;
        if (r.m.actualRR !== null) map[tag].rSum += r.m.actualRR;
        if (r.cls === 'win') map[tag].wins++;
        if (r.cls === 'loss') map[tag].losses++;
      }
    }
    const arr = Object.values(map);
    for (const g of arr) {
      g.winrate = (g.wins + g.losses) > 0 ? round2(g.wins / (g.wins + g.losses) * 100) : null;
      g.avgR = g.count ? round2(g.rSum / g.count) : null;
    }
    return arr.sort((a, b) => a.netMinor - b.netMinor); // les plus coûteuses d'abord
  }

  function dailySeries(rows) {
    const map = {};
    for (const r of rows) {
      const k = dayKey(r.t.closedAt);
      if (!map[k]) map[k] = { day: k, netMinor: 0, count: 0, wins: 0, losses: 0 };
      map[k].netMinor += r.m.netPnlMinor;
      map[k].count++;
      if (r.cls === 'win') map[k].wins++;
      if (r.cls === 'loss') map[k].losses++;
    }
    return Object.values(map).sort((a, b) => a.day < b.day ? -1 : 1);
  }

  /* ---------- Comparateur A/B ---------- */

  function compareAB(setA, setB) {
    const a = computeStats(setA, {}, true), b = computeStats(setB, {}, true);
    return {
      A: { count: a.count, winrate: a.winrate, pf: a.profitFactor, avgR: a.avgR, expectancyMinor: a.expectancyMinor, netMinor: a.netMinor, disciplineAvg: a.disciplineAvg, maxDD: a.maxDrawdownMinor },
      B: { count: b.count, winrate: b.winrate, pf: b.profitFactor, avgR: b.avgR, expectancyMinor: b.expectancyMinor, netMinor: b.netMinor, disciplineAvg: b.disciplineAvg, maxDD: b.maxDrawdownMinor },
      delta: {
        winrate: (a.winrate - b.winrate), avgR: (a.avgR !== null && b.avgR !== null) ? round2(a.avgR - b.avgR) : null
      }
    };
  }

  /* ---------- Edge Finder (forces / fuites automatiques) ---------- */

  const MIN_SAMPLE = 5;
  function edgeFinder(trades) {
    const stats = computeStats(trades);
    const dims = [
      { name: 'Symbole', groups: stats.bySymbol },
      { name: 'Stratégie', groups: stats.byStrategy },
      { name: 'Jour', groups: stats.byDay },
      { name: 'Heure', groups: stats.byHour },
      { name: 'Session', groups: stats.bySession },
      { name: 'Setup', groups: stats.bySetup },
      { name: 'Émotion', groups: stats.byEmotion },
      { name: 'Erreur', groups: stats.byError },
      { name: 'Note', groups: stats.byGrade }
    ];
    const strengths = [], leaks = [];
    for (const d of dims) {
      for (const g of d.groups) {
        if (g.count < MIN_SAMPLE) continue;
        const entry = { dimension: d.name, value: g.key, count: g.count, netMinor: g.netMinor, avgR: g.avgR, winrate: g.winrate };
        if (g.netMinor > 0) strengths.push(entry);
        if (g.netMinor < 0) leaks.push(entry);
      }
    }
    strengths.sort((a, b) => b.netMinor - a.netMinor);
    leaks.sort((a, b) => a.netMinor - b.netMinor);
    return { strengths: strengths.slice(0, 5), leaks: leaks.slice(0, 5), minSample: MIN_SAMPLE };
  }

  /* ---------- Discipline ---------- */

  // Score de discipline 0-100 d'un trade, par pénalités documentées.
  function disciplineScore(t) {
    let sc = 100;
    const tags = t.tags || {};
    const errs = tags.errors || [];
    sc -= errs.length * 12;
    const flags = t.flags || {};
    if (flags.movedStop) sc -= 15;
    if (flags.overRisk) sc -= 20;
    if (flags.revenge) sc -= 15;
    if (flags.noPlan) sc -= 10;
    if (t.grade === 'F') sc -= 15;
    else if (t.grade === 'C') sc -= 5;
    // checklist : chaque critère manqué coûte 5 points
    if (t.checklist && t.checklist.total > 0) {
      const missed = t.checklist.total - t.checklist.checked;
      sc -= missed * 5;
    }
    return clamp(Math.round(sc), 0, 100);
  }

  // Détection de motifs comportementaux : revenge / FOMO
  // revenge : trade ouvert < 30 min après une perte, taille supérieure
  // fomo    : pas de SL défini, ou tag FOMO, ou entrée hors checklist
  function detectPatterns(trades) {
    const flags = [];
    const sorted = trades.slice().sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
    for (let i = 1; i < sorted.length; i++) {
      const t = sorted[i], prev = sorted[i - 1];
      if (t.accountId !== prev.accountId) continue;
      const prevM = computeTradeMetrics(prev);
      if (prevM.status === 'closed' && prevM.netPnlMinor < 0 && prev.closedAt) {
        const gapMin = (new Date(t.openedAt) - new Date(prev.closedAt)) / 60000;
        if (gapMin >= 0 && gapMin <= 30) {
          const bigger = (Number(t.initial && t.initial.lotsCenti) || 0) > (Number(prev.initial && prev.initial.lotsCenti) || 0);
          const m = computeTradeMetrics(t);
          flags.push({
            type: bigger ? 'revenge' : 'reentry-rapide',
            tradeId: t.id, afterTradeId: prev.id, gapMin: Math.round(gapMin),
            netMinor: m.netPnlMinor,
            message: bigger
              ? 'Trade plus gros ouvert ' + Math.round(gapMin) + ' min après une perte (revenge suspecté).'
              : 'Nouvelle entrée ' + Math.round(gapMin) + ' min après une perte.'
          });
        }
      }
      const tags = t.tags || {};
      if (!(t.initial && t.initial.sl) || (tags.emotions || []).includes('FOMO')) {
        flags.push({ type: 'fomo', tradeId: t.id, message: 'Entrée sans SL ou taguée FOMO.' });
      }
    }
    return flags;
  }

  /* ---------- Monte Carlo & risque de ruine ---------- */

  // sims mélanges des résultats R (ou P&L mineurs) — déterministe via seed.
  // model : { fixedRiskMinor } ou { pctRisk, startMinor } (risque % du capital courant)
  function monteCarlo(results, opts) {
    const o = opts || {};
    const sims = o.sims || 1000;
    const startMinor = o.startMinor || 100000;
    const rnd = mulberry32(o.seed || 42);
    const useR = o.useR !== false;
    const fixedRisk = o.fixedRiskMinor || Math.round(startMinor * 0.01);
    const finals = [], maxDDs = [];
    let ruin = 0;
    const ruinLevel = startMinor * (1 - (o.ruinPct !== undefined ? o.ruinPct / 100 : 0.5)); // ruinPct en % (50 = -50 %)
    for (let s = 0; s < sims; s++) {
      const order = results.slice();
      // Fisher-Yates avec le RNG seedé
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      let bal = startMinor, peak = startMinor, dd = 0;
      for (const r of order) {
        const pnl = useR
          ? Math.round((o.pctRisk ? bal * (o.pctRisk / 100) : fixedRisk) * r)
          : r;
        bal += pnl;
        if (bal > peak) peak = bal;
        if (peak - bal > dd) dd = peak - bal;
        if (bal <= ruinLevel) { ruin++; break; }
      }
      finals.push(bal);
      maxDDs.push(dd);
    }
    const pct = (arr, p) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
    return {
      sims,
      finalP5: pct(finals, 0.05), finalP25: pct(finals, 0.25), finalP50: pct(finals, 0.5),
      finalP75: pct(finals, 0.75), finalP95: pct(finals, 0.95),
      medianMaxDD: pct(maxDDs, 0.5), p95MaxDD: pct(maxDDs, 0.95),
      probLoss: finals.filter(f => f < startMinor).length / sims,
      probRuin: ruin / sims
    };
  }

  /* ---------- Prop firm ---------- */

  // dailyNet : tableau {day, netMinor}. Vérifie la règle de cohérence :
  // meilleur jour ≤ maxPct % du total. Estime les jours restants.
  function consistencyCheck(dailyNet, maxPct) {
    if (!dailyNet.length) return { compliant: true, bestDayPct: 0, bestDay: 0, total: 0, daysNeeded: 0 };
    const total = sum(dailyNet, d => d.netMinor);
    const best = dailyNet.reduce((a, b) => b.netMinor > a.netMinor ? b : a);
    const bestPct = total > 0 ? round2(best.netMinor / total * 100) : 0;
    const compliant = bestPct <= maxPct;
    let daysNeeded = 0;
    if (!compliant && total > 0) {
      const avgDay = total / dailyNet.length;
      const target = best.netMinor / (maxPct / 100);
      daysNeeded = Math.max(0, Math.ceil((target - total) / Math.max(avgDay, 1) - 1e-9));
    }
    return { compliant, bestDayPct: bestPct, bestDayMinor: best.netMinor, bestDay: best.day, totalMinor: total, daysNeeded };
  }

  // État d'un compte prop : progression cible, drawdown quotidien et trailing.
  // cfg : { profitTargetMinor, dailyLossLimitMinor, maxDrawdownMinor (trailing si trailing:true), startMinor, trailing }
  function propStatus(trades, cfg) {
    const s = computeStats(trades, { beZoneMinor: 0 });
    const net = s.netMinor;
    const daily = s.daily;
    // Pire journée (perte max) pour la limite quotidienne
    const worstDayNet = daily.length ? Math.min.apply(null, daily.map(d => d.netMinor)) : 0;
    const dailyUsed = Math.max(0, -worstDayNet);
    // Trailing : plus haut sommet de la courbe − solde actuel
    const peak = cfg.startMinor + Math.max.apply(null, [0].concat(s.equity.map(p => p.equity)));
    const current = cfg.startMinor + net;
    const trailingDD = Math.max(0, peak - current);
    const status = {
      netMinor: net,
      currentMinor: current,
      startMinor: cfg.startMinor,
      profitTargetMinor: cfg.profitTargetMinor || 0,
      targetPct: cfg.profitTargetMinor ? round2(Math.max(0, net) / cfg.profitTargetMinor * 100) : 0,
      targetReached: cfg.profitTargetMinor ? net >= cfg.profitTargetMinor : false,
      dailyUsedMinor: dailyUsed,
      dailyLeftMinor: cfg.dailyLossLimitMinor ? Math.max(0, cfg.dailyLossLimitMinor - dailyUsed) : null,
      dailyBreached: cfg.dailyLossLimitMinor ? dailyUsed >= cfg.dailyLossLimitMinor : false,
      trailingDDMinor: cfg.trailing ? trailingDD : null,
      staticDDMinor: cfg.trailing ? null : Math.max(0, cfg.startMinor - cfg.maxDrawdownMinor - current),
      ddLeftMinor: cfg.maxDrawdownMinor ? Math.max(0, cfg.maxDrawdownMinor - (cfg.trailing ? trailingDD : Math.max(0, cfg.startMinor - current))) : null,
      ddBreached: cfg.maxDrawdownMinor ? ((cfg.trailing ? trailingDD : Math.max(0, cfg.startMinor - current)) >= cfg.maxDrawdownMinor) : false,
      worstDayMinor: worstDayNet,
      daily: daily
    };
    return status;
  }

  // Simulateur de challenge : projette le nombre de jours pour atteindre
  // l'objectif avec un gain moyen/jour et une variance donnés (MC).
  function simulateChallenge(cfg) {
    const o = Object.assign({ sims: 500, seed: 7, targetMinor: 100000, dailyLossLimitMinor: 5000, avgWinMinor: 2000, stdMinor: 4000, maxDays: 60 }, cfg || {});
    const rnd = mulberry32(o.seed);
    let successDays = 0, dds = 0, fails = 0;
    for (let s = 0; s < o.sims; s++) {
      let bal = 0, peak = 0, ok = false;
      for (let d = 1; d <= o.maxDays; d++) {
        // Box-Muller simplifié : somme de 3 uniformes centrées
        const u = (rnd() + rnd() + rnd() - 1.5) * 2; // approx N(0,~0.7)
        let pnl = Math.round(o.avgWinMinor + u * o.stdMinor);
        if (-pnl > o.dailyLossLimitMinor) pnl = -o.dailyLossLimitMinor; // stop journalier
        bal += pnl;
        if (bal > peak) peak = bal;
        if (peak - bal > o.dailyLossLimitMinor * 4) break; // DD total dépassé (4× daily, paramétrable)
        if (bal >= o.targetMinor) { ok = true; successDays += d; break; }
      }
      if (!ok) fails++;
    }
    return { sims: o.sims, successRate: round2((o.sims - fails) / o.sims * 100), avgDaysToPass: successDays ? round2(successDays / Math.max(1, o.sims - fails)) : null, failRate: round2(fails / o.sims * 100) };
  }

  // Risque de ruine par Monte Carlo sur les R réels du trader
  function riskOfRuin(rs, riskPct, ruinPct, seed) {
    if (!rs.length) return null;
    const mc = monteCarlo(rs, { sims: 2000, startMinor: 100000, pctRisk: riskPct, ruinPct: ruinPct || 50, seed: seed || 11 });
    return round2(mc.probRuin * 100);
  }

  /* ---------- Score global de santé 0-100 ---------- */

  // Composition transparente :
  //  - Rentabilité (espérance R, PF)        → 30 pts
  //  - Constance (winrate, drawdown)        → 25 pts
  //  - Discipline moyenne                   → 25 pts
  //  - Contrôle du risque (partielles, R)   → 20 pts
  function healthScore(stats) {
    if (!stats.count) return null;
    let sc = 0;
    // Rentabilité /30
    const expR = stats.avgR !== null ? stats.avgR : 0;
    sc += 30 * clamp((expR + 0.5) / 1.5, 0, 1);                    // +1R moyen = plein
    if (stats.profitFactor !== null) sc += 0;                      // (PF déjà reflété par avgR)
    // Constance /25
    sc += 15 * clamp((stats.winrate - 25) / 40, 0, 1);             // 25→65% linéaire
    const eq = stats.equity || [];
    if (stats.count >= 5 && eq.length) {
      const finalEq = eq[eq.length - 1].equity;
      const dd = stats.maxDrawdownMinor;
      const ratio = finalEq > 0 ? dd / (finalEq + dd) : 1;
      sc += 10 * clamp(1 - ratio, 0, 1);
    } else sc += 5;
    // Discipline /25
    sc += 25 * clamp((stats.disciplineAvg || 0) / 100, 0, 1);
    // Contrôle du risque /20
    sc += 10 * clamp(stats.avgR !== null ? clamp((stats.avgR + 0.3) / 0.8, 0, 1) : 0.3, 0, 1);
    sc += 10 * clamp(1 - Math.max(0, (stats.maxDrawdownR || 0) - 5) / 15, 0, 1);
    return clamp(Math.round(sc), 0, 100);
  }

  /* ---------- Exports ---------- */

  const CALC = {
    minorPerMajor, toMinor, toMajor, round, round2, sum, avg, clamp,
    mulberry32, uscToUsd, usdToUsc, convertMinor, fmtMoney, fmtSigned,
    INSTRUMENTS, specOf, normSymbol, pointValueUSD, calcLots,
    theoreticalRR, netPnlMinor, computeTradeMetrics, whatIfHoldToTP,
    classify, filterTrades, sessionOf, dayKey,
    EMOTION_LIST, ERROR_LIST, GRADE_LIST,
    computeStats, rDistribution, equityCurve, streaksOf, groupBy, tagCost, dailySeries,
    compareAB, edgeFinder, disciplineScore, detectPatterns,
    monteCarlo, consistencyCheck, propStatus, simulateChallenge, riskOfRuin, healthScore
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CALC;
  else root.CALC = CALC;
})(typeof self !== 'undefined' ? self : this);
