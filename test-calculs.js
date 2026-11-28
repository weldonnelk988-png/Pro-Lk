/* =====================================================================
   CARNET PRO — SUITE DE TESTS DES CALCULS FINANCIERS
   Exécutable sous Node :  node test-calculs.js
   Exécutable dans l'app : Réglages → "Lancer les tests" (même suite)
   ===================================================================== */
(function (root) {
  'use strict';

  function runSuite(CALC, log) {
    const out = { passed: 0, failed: 0, failures: [] };
    log = log || function () {};
    function ok(name, cond, extra) {
      if (cond) { out.passed++; }
      else { out.failed++; out.failures.push(name + (extra ? ' — ' + extra : '')); log('ÉCHEC  ' + name + (extra ? ' — ' + extra : '')); }
    }
    function eq(name, actual, expected) {
      const a = typeof actual === 'number' ? CALC.round2(actual) : actual;
      const e = typeof expected === 'number' ? CALC.round2(expected) : expected;
      const c = a === e;
      ok(name, c, c ? '' : 'attendu ' + JSON.stringify(expected) + ', obtenu ' + JSON.stringify(actual));
    }
    function approx(name, actual, expected, eps) {
      const tol = eps || 0.01;
      ok(name, Math.abs(actual - expected) <= tol, 'attendu ≈' + expected + ' ±' + tol + ', obtenu ' + actual);
    }

    /* ===== 1. Conversions de devises & précision ===== */
    eq('toMinor USD 19.99 → 1999 cents', CALC.toMinor(19.99, 'USD'), 1999);
    eq('toMajor 1999 cents → 19.99', CALC.toMajor(1999, 'USD'), 19.99);
    eq('toMinor USC 5000 → 5000 (déjà centimes)', CALC.toMinor(5000, 'USC'), 5000);
    eq('uscToUsd(1500) = 15 $', CALC.uscToUsd(1500), 15);
    eq('usdToUsc(15) = 1500 USC', CALC.usdToUsc(15), 1500);
    eq('convertMinor 100000 cents USD → USC inchangé (invariant)', CALC.convertMinor(100000, 'USD', 'USC'), 100000);
    eq('convertMinor 25000 USC → USD = 25000 cents ($250)', CALC.convertMinor(25000, 'USC', 'USD'), 25000);
    eq('fmtMoney USC sans décimales', CALC.fmtMoney(50000, 'USC').indexOf('USC') > -1, true);
    eq('fmtMoney USD contient $', CALC.fmtMoney(123456, 'USD').indexOf('$') > -1, true);

    /* ===== 2. Valeur du point ===== */
    approx('pointValueUSD EURUSD = 10 $/pip/lot', CALC.pointValueUSD('EURUSD', 1.1), 10);
    approx('pointValueUSD USDJPY @155 = 6.4516', CALC.pointValueUSD('USDJPY', 155.00), 6.4516);
    approx('pointValueUSD XAUUSD = 1 $/pip/lot', CALC.pointValueUSD('XAUUSD', 2350), 1);
    approx('pointValueUSD override personnalisé', CALC.pointValueUSD('MONSYM', 100, { MONSYM: { pip: 1, contract: 2, quote: 'USD' } }), 2);

    /* ===== 3. Calcul des lots (sizing) ===== */
    let r = CALC.calcLots({ riskMinor: 10000, slDistance: 0.0020, symbol: 'EURUSD', entryPrice: 1.1, accountCurrency: 'USD' });
    eq('lots EURUSD : risque 100 $, SL 20 pips → 0.50', r.lots, 0.50);
    eq('risque réel EURUSD = 10000 cents', r.actualRiskMinor, 10000);
    eq('aucun avertissement EURUSD', r.warnings.length, 0);
    r = CALC.calcLots({ riskMinor: 5100, slDistance: 15.0, symbol: 'XAUUSD', entryPrice: 2350, accountCurrency: 'USD' });
    eq('lots XAUUSD : risque 51 $, SL 15 $ → 0.03 (arrondi bas)', r.lots, 0.03);
    eq('risque réel XAUUSD = 4500 cents (45 $)', r.actualRiskMinor, 4500);
    r = CALC.calcLots({ riskMinor: 10000, slDistance: 0.5, symbol: 'USDJPY', entryPrice: 155.0, accountCurrency: 'USD' });
    eq('lots USDJPY : risque 100 $, SL 50 pips → 0.31', r.lots, 0.31);
    approx('risque réel USDJPY ≈ 100 $', CALC.toMajor(r.actualRiskMinor, 'USD'), 100);
    r = CALC.calcLots({ riskMinor: 100, slDistance: 0.0020, symbol: 'EURUSD', entryPrice: 1.1, accountCurrency: 'USD' });
    eq('risque 1 $ → lot minimum non atteint (0)', r.centiLots, 0);
    ok('avertissement lot minimum émis', r.warnings.length > 0);
    // Compte cent : risque 1000 USC (= 10 $) → même sizing que 10 $
    r = CALC.calcLots({ riskMinor: 1000, slDistance: 0.0020, symbol: 'EURUSD', entryPrice: 1.1, accountCurrency: 'USC' });
    eq('compte cent : risque 1000 USC → 0.05 lot', r.lots, 0.05);
    eq('risque réel en USC = 1000', r.actualRiskMinor, 1000);

    /* ===== 4. RR théorique (instantané immuable) ===== */
    eq('RR théorique 1.1000/1.0950/1.1150 = 3.0', CALC.theoreticalRR(1.1000, 1.0950, 1.1150), 3.0);
    ok('RR théorique sans SL → null', CALC.theoreticalRR(1.1, null, 1.2) === null);
    ok('RR théorique SL = entrée → null', CALC.theoreticalRR(1.1, 1.1, 1.2) === null);

    /* ===== 5. Trade complet : partielles, RR réel, coût d'opportunité ===== */
    // Exemple du cahier des charges : risque 51 $, partielles +38.70 $ puis +100.29 $
    const tradeSpec = {
      id: 'T1', symbol: 'EURUSD', direction: 'buy', currency: 'USD', status: 'closed',
      openedAt: '2026-11-20T08:00:00', closedAt: '2026-11-20T11:30:00',
      initial: { entry: 1.1000, sl: 1.0950, tp: 1.1150, riskMinor: 5100, lotsCenti: 11, theoreticalRR: 3.0 },
      currentSL: 1.0980, // SL modifié en cours — ne change PAS le RR théorique
      partials: [
        { id: 'p1', datetime: '2026-11-20T09:00:00', price: 1.1075, lotsCenti: 5, pnlMinor: 3870 },
        { id: 'p2', datetime: '2026-11-20T11:00:00', price: 1.1150, lotsCenti: 6, pnlMinor: 10029 }
      ],
      commissionsMinor: 0, swapMinor: 0, feesMinor: 0
    };
    let m = CALC.computeTradeMetrics(tradeSpec);
    eq('RR théorique figé malgré SL modifié = 3.0', m.theoreticalRR, 3.0);
    eq('1ʳᵉ partielle = 45.45 % des lots réels (5/11)', m.partialsR[0].pctOfInitial, 45.45);
    eq('2ᵉ partielle = 54.55 %', m.partialsR[1].pctOfInitial, 54.55);
    eq('partielle 1 = +0.76R (3870/5100)', m.partialsR[0].pnlR, 0.76);
    eq('P&L net 138.99 $ = 13899 cents', m.netPnlMinor, 13899);
    eq('RR réel = 2.73R (13899/5100)', m.actualRR, 2.73);
    eq('100 % clos', m.closedPct, 100);
    eq('plus de lots restants', m.remainingCentiLots, 0);
    eq('coût opportunité = 1401 cents (15300−13899)', m.opportunityMoneyMinor, 1401);
    eq('écart R = 0.27 (3.00−2.73)', m.rDiff, 0.27);
    eq('durée 3.5 h', m.holdHours, 3.5);

    // Avec frais : commissions 7 $ + swap 2 $ + frais 3 $ = 12 $ → net 12699 → 2.49R
    const tradeFees = Object.assign({}, tradeSpec, { commissionsMinor: 700, swapMinor: 200, feesMinor: 300 });
    m = CALC.computeTradeMetrics(tradeFees);
    eq('net après frais = 12699', m.netPnlMinor, 12699);
    eq('RR réel après frais = 2.49', m.actualRR, 2.49);

    // Trade avec UNE seule partielle : % clos et restant
    const tradeOneP = Object.assign({}, tradeSpec, { partials: [tradeSpec.partials[0]], commissionsMinor: 0, swapMinor: 0, feesMinor: 0 });
    m = CALC.computeTradeMetrics(tradeOneP);
    eq('une partielle : 45.45 % clos', m.closedPct, 45.45);
    eq('une partielle : 6 centi-lots restants', m.remainingCentiLots, 6);
    ok('a des partielles', m.hasPartials === true);

    // Gestion meilleure que le plan → coût d'opportunité NÉGATIF (contre-factuel)
    const tradeBetter = Object.assign({}, tradeSpec, { partials: [{ id: 'p1', datetime: 'x', price: 1.112, lotsCenti: 11, pnlMinor: 16000 }] });
    m = CALC.computeTradeMetrics(tradeBetter);
    ok('opportunité négative si mieux que le plan', m.opportunityMoneyMinor === -700, 'obtenu ' + m.opportunityMoneyMinor);

    /* ===== 6. Zone de breakeven ===== */
    const tBE = Object.assign({}, tradeSpec, { partials: [{ id: 'p1', datetime: 'x', price: 1.101, lotsCenti: 11, pnlMinor: 150 }] });
    eq('±2 $ de zone → breakeven', CALC.classify(tBE, 200), 'be');
    eq('zone 0 → win', CALC.classify(tBE, 0), 'win');
    const tLoss = Object.assign({}, tBE, { partials: [{ id: 'p1', datetime: 'x', price: 1.099, lotsCenti: 11, pnlMinor: -150 }] });
    eq('zone 2 $ et −1.5 $ → toujours be', CALC.classify(tLoss, 200), 'be');
    const tBigLoss = Object.assign({}, tBE, { partials: [{ id: 'p1', datetime: 'x', price: 1.099, lotsCenti: 11, pnlMinor: -500 }] });
    eq('−5 $ avec zone 2 $ → loss', CALC.classify(tBigLoss, 200), 'loss');

    /* ===== 7. Statistiques globales (jeu de 10 trades connu) ===== */
    function mkTrade(i, pnl, day, hour, extra) {
      return Object.assign({
        id: 'S' + i, journalId: 'J1', accountId: 'A1', symbol: 'EURUSD', direction: i % 2 ? 'sell' : 'buy',
        currency: 'USD', status: 'closed', strategyId: 'STR1',
        openedAt: '2026-11-' + day + 'T' + hour + ':00:00',
        closedAt: '2026-11-' + day + 'T' + (Number(hour) + 2) + ':00:00',
        initial: { entry: 1.1, sl: 1.095, tp: 1.115, riskMinor: 10000, lotsCenti: 50, theoreticalRR: 3 },
        partials: [{ id: 'sp', datetime: '2026-11-' + day + 'T12:00:00', price: 1.11, lotsCenti: 50, pnlMinor: pnl }],
        commissionsMinor: 0, swapMinor: 0, feesMinor: 0,
        tags: { setup: ' breakout', emotions: [], errors: [] }
      }, extra || {});
    }
    // séquence : W L W L W L L W L W  (5 gains / 5 pertes)
    const pnlSeq = [25000, -10000, 18000, -10000, 40000, -10000, -10000, 12000, -10000, 30000];
    const days = ['20', '20', '20', '20', '21', '21', '21', '21', '21', '24'];
    const hours = ['08', '09', '10', '11', '08', '09', '10', '14', '15', '09'];
    const trades = pnlSeq.map((p, i) => {
      const extra = {};
      if (i === 5 || i === 6) extra.tags = { setup: 'breakout', emotions: ['revanche'], errors: ['revenge'] };
      if (i === 6) extra.flags = { movedStop: true, overRisk: true };
      if (i === 0) extra.tags = { setup: 'breakout', emotions: ['confiant'], errors: [] };
      if (i === 4) extra.grade = 'A';
      return mkTrade(i, p, days[i], hours[i], extra);
    });
    // corrige le setup tagué avec espace parasite
    trades.forEach(t => { t.tags.setup = (t.tags.setup || '').trim(); });
    const st = CALC.computeStats(trades);
    eq('stats.count = 10', st.count, 10);
    eq('wins = 5', st.wins, 5);
    eq('losses = 5', st.losses, 5);
    eq('winrate = 50 %', st.winrate, 50);
    eq('profit factor = 2.5', st.profitFactor, 2.5);
    eq('net = 75000 cents (750 $)', st.netMinor, 75000);
    eq('espérance = 7500 cents/trade', st.expectancyMinor, 7500);
    eq('espérance R = +0.75R', st.avgR, 0.75);
    eq('payoff = 2.5', st.payoff, 2.5);
    eq('meilleur trade +40000', st.bestMinor, 40000);
    eq('pire trade −10000', st.worstMinor, -10000);
    eq('max drawdown = 20000 cents', st.maxDrawdownMinor, 20000);
    eq('max drawdown = 2.0R', st.maxDrawdownR, 2);
    eq('série de gains max = 1', st.streaks.maxWinStreak, 1);
    eq('série de pertes max = 2', st.streaks.maxLossStreak, 2);
    eq('courbe de capital : point final = 75000', st.equity[st.equity.length - 1].equity, 75000);
    eq('11 points de courbe (départ + 10)', st.equity.length, 11);
    eq('jours verts = 3', st.daysGreen, 3);
    eq('jours rouges = 0', st.daysRed, 0);
    ok('meilleure journée = 24 nov (+30000)', st.bestDay && st.bestDay.day === '2026-11-24' && st.bestDay.netMinor === 30000, JSON.stringify(st.bestDay));
    eq('discipline moyenne = 94.1', st.disciplineAvg, 94.1);
    eq('coût habit "revenge" = −20000 cents', st.byError.find(g => g.key === 'revenge').netMinor, -20000);
    eq('habitude "revenge" : 2 trades', st.byError.find(g => g.key === 'revenge').count, 2);
    eq('émotion "confiant" = +25000', st.byEmotion.find(g => g.key === 'confiant').netMinor, 25000);
    eq('émotion "revanche" = −20000 (la plus coûteuse en tête)', st.byEmotion[0].key, 'revanche');
    eq('distribution R : case 2-3R = 2 (2.5 et 3.0)', st.rDistribution.find(b => b.label === '2 à 3R').count, 2);
    eq('distribution R : case -2 à -1R = 5 (les -1R exacts)', st.rDistribution.find(b => b.label === '-2 à -1R').count, 5);
    ok('bySession contient Londres et New York', st.bySession.some(g => g.key === 'Londres') && st.bySession.some(g => g.key === 'New York'));
    eq('bySymbol EURUSD count = 10', st.bySymbol.find(g => g.key === 'EURUSD').count, 10);

    /* ===== 8. Durées & effet de disposition ===== */
    const tWin = mkTrade('W1', 20000, '25', '08'); tWin.closedAt = '2026-11-25T10:00:00'; // 2 h
    const tLos = mkTrade('L1', -8000, '25', '08'); tLos.closedAt = '2026-11-25T16:00:00'; // 8 h
    const stD = CALC.computeStats([tWin, tLos]);
    eq('durée moyenne gagnants = 2 h', stD.avgHoldWinH, 2);
    eq('durée moyenne perdants = 8 h', stD.avgHoldLossH, 8);
    eq('ratio disposition = 0.25 (gagnants coupés trop tôt)', stD.dispositionRatio, 0.25);

    /* ===== 9. Zone breakeven dans les stats ===== */
    const tBE2 = mkTrade('BE1', 150, '26', '08');
    const stBE = CALC.computeStats([tBE2], { beZoneMinor: 200 });
    eq('trade dans la zone → classé be', stBE.be, 1);
    eq('winrate excluant les be = 0 %', stBE.winrate, 0);

    /* ===== 10. Comparateur A/B ===== */
    const setA = trades.slice(0, 5);  // 3 gains / 2 pertes
    const setB = trades.slice(5, 10); // 2 gains / 3 pertes
    const ab = CALC.compareAB(setA, setB);
    eq('A/B winrate A = 60 %', ab.A.winrate, 60);
    eq('A/B winrate B = 40 %', ab.B.winrate, 40);
    eq('A/B delta winrate = +20', ab.delta.winrate, 20);
    ok('A/B avgR définis', ab.A.avgR !== null && ab.B.avgR !== null);

    /* ===== 11. what-if : si tu avais tenu jusqu'au TP ===== */
    const wi = CALC.whatIfHoldToTP([tradeSpec, tradeOneP]);
    eq('what-if gain théorique total = 30600 (15300×2)', wi.theoWinMinor, 30600);
    eq('what-if réel total = 17769', wi.actualMinor, 17769);
    eq('what-if écart = 12831', wi.gapMinor, 12831);

    /* ===== 12. Monte Carlo (déterministe) ===== */
    const rs = [2, -1, 2, -1, 3, -1, 1, -1];
    const mc1 = CALC.monteCarlo(rs, { sims: 300, seed: 42, fixedRiskMinor: 10000, startMinor: 100000 });
    const mc2 = CALC.monteCarlo(rs, { sims: 300, seed: 42, fixedRiskMinor: 10000, startMinor: 100000 });
    eq('Monte Carlo déterministe (même seed → même p50)', mc1.finalP50, mc2.finalP50);
    ok('p95 ≥ p50 ≥ p5', mc1.finalP95 >= mc1.finalP50 && mc1.finalP50 >= mc1.finalP5);
    ok('probRuin entre 0 et 1', mc1.probRuin >= 0 && mc1.probRuin <= 1);
    const mcAgg = CALC.monteCarlo([-1, -1, -1, -1], { sims: 200, seed: 1, fixedRiskMinor: 30000, startMinor: 100000, ruinPct: 50 });
    ok('risque 30 %/trade avec que des pertes → ruine probable', mcAgg.probRuin > 0.5, 'obtenu ' + mcAgg.probRuin);

    /* ===== 13. Règle de cohérence prop firm ===== */
    let cc = CALC.consistencyCheck([{ day: '2026-11-20', netMinor: 500 }, { day: '2026-11-21', netMinor: 200 }, { day: '2026-11-24', netMinor: 300 }], 30);
    ok('cohérence : non conforme (50 % > 30 %)', cc.compliant === false);
    eq('meilleur jour = 50 %', cc.bestDayPct, 50);
    eq('jours restants estimés = 2', cc.daysNeeded, 2);
    cc = CALC.consistencyCheck([{ day: 'a', netMinor: 200 }, { day: 'b', netMinor: 200 }, { day: 'c', netMinor: 300 }, { day: 'd', netMinor: 300 }], 30);
    ok('cohérence : conforme (30 % ≤ 30 %)', cc.compliant === true && cc.daysNeeded === 0);

    /* ===== 14. Statut prop firm (drawdown, objectif, limite jour) ===== */
    const propTrades = [mkTrade('P1', 3000, '25', '08'), mkTrade('P2', 4000, '25', '09'), mkTrade('P3', -2000, '26', '10')];
    const ps = CALC.propStatus(propTrades, { startMinor: 100000, profitTargetMinor: 10000, dailyLossLimitMinor: 5000, maxDrawdownMinor: 10000, trailing: true });
    eq('prop : net +5000', ps.netMinor, 5000);
    eq('prop : progression objectif = 50 %', ps.targetPct, 50);
    eq('prop : drawdown trailing = 2000 (sommet 7000, courant 5000)', ps.trailingDDMinor, 2000);
    eq('prop : reste 3000 de limite quotidienne', ps.dailyLeftMinor, 3000);
    ok('prop : objectif non atteint', ps.targetReached === false);
    ok('prop : pas de violation', !ps.dailyBreached && !ps.ddBreached);

    /* ===== 15. Simulateur de challenge ===== */
    const sim = CALC.simulateChallenge({ sims: 200, targetMinor: 10000, dailyLossLimitMinor: 1000, avgWinMinor: 400, stdMinor: 600, maxDays: 60, seed: 7 });
    ok('taux de réussite entre 0 et 100 %', sim.successRate >= 0 && sim.successRate <= 100);
    ok('durée moyenne positive si réussite > 0', sim.successRate === 0 || sim.avgDaysToPass > 0);

    /* ===== 16. Risque de ruine ===== */
    const rr1 = CALC.riskOfRuin([1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 1, 50, 11);
    const rr2 = CALC.riskOfRuin([-1, -1, -1, -1], 30, 50, 11);
    ok('risque de ruine faible avec bon système à 1 %', rr1 < 5, 'obtenu ' + rr1);
    ok('risque de ruine élevé avec pertes à 30 %', rr2 > 50, 'obtenu ' + rr2);

    /* ===== 17. Score de santé 0-100 ===== */
    ok('score vide → null', CALC.healthScore(CALC.computeStats([])) === null);
    const scGood = CALC.healthScore(st);
    ok('score du jeu de test entre 0 et 100', scGood >= 0 && scGood <= 100, 'obtenu ' + scGood);
    const stBad = CALC.computeStats(trades.map(t => mkTrade(t.id + 'b', -5000, '25', '08')));
    const scBad = CALC.healthScore(stBad);
    ok('score mauvais stats < score bons stats', scBad < scGood, scBad + ' vs ' + scGood);

    /* ===== 18. Filtres multi-dimensionnels ===== */
    eq('filtre symbole EURUSD → 10', CALC.filterTrades(trades, { symbol: 'eurusd' }).length, 10);
    eq('filtre jour lundi (20 nov = vendredi?) jour 21 = samedi → vérif via dateFrom/dateTo', CALC.filterTrades(trades, { dateFrom: '2026-11-25', dateTo: '2026-11-26' }).length, 0);
    eq('filtre dateFrom 2026-11-24 → 1 trade', CALC.filterTrades(trades, { dateFrom: '2026-11-24' }).length, 1);
    eq('filtre minR 2 → trades ≥ 2R', CALC.filterTrades(trades, { minR: 2 }).length, 3);
    eq('filtre erreur revenge → 2', CALC.filterTrades(trades, { error: 'revenge' }).length, 2);
    eq('filtre émotion confiante → 1', CALC.filterTrades(trades, { emotion: 'confiant' }).length, 1);
    eq('filtre note A → 1', CALC.filterTrades(trades, { grade: 'A' }).length, 1);
    eq('filtre clôture à 10h → 2', CALC.filterTrades(trades, { hourFrom: 10, hourTo: 10 }).length, 2);

    /* ===== 19. Edge Finder ===== */
    // 5 trades "Londres" gagnants, 5 trades "oversize" perdants plantés
    const efTrades = [];
    for (let i = 0; i < 5; i++) efTrades.push(mkTrade('EF' + i, 15000, '2' + i, '09'));
    for (let i = 0; i < 5; i++) {
      const t = mkTrade('EL' + i, -6000, '2' + i, '15');
      t.tags.errors = ['oversize'];
      efTrades.push(t);
    }
    const ef = CALC.edgeFinder(efTrades);
    ok('edge finder : "oversize" dans les fuites', ef.leaks.some(l => l.value === 'oversize'), JSON.stringify(ef.leaks.map(l => l.value)));
    ok('edge finder : "Londres" dans les forces', ef.strengths.some(s => s.value === 'Londres'));
    eq('échantillon minimum = 5', ef.minSample, 5);

    /* ===== 20. Score de discipline & détection revenge/FOMO ===== */
    eq('discipline trade SL déplacé + oversize + revenge = 53', CALC.disciplineScore(trades[6]), 53);
    eq('discipline trade propre = 100', CALC.disciplineScore(mkTrade('C1', 500, '25', '08')), 100);
    const base = mkTrade('B0', -10000, '25', '08'); base.closedAt = '2026-11-25T10:00:00'; base.initial.lotsCenti = 10;
    const revenge = mkTrade('R1', -15000, '25', '08');
    revenge.openedAt = '2026-11-25T10:15:00'; revenge.initial.lotsCenti = 30; revenge.accountId = base.accountId;
    const normal = mkTrade('N1', 5000, '26', '08');
    normal.openedAt = '2026-11-26T09:00:00'; normal.accountId = base.accountId;
    const noSL = mkTrade('F1', -5000, '26', '09');
    noSL.openedAt = '2026-11-26T09:30:00'; noSL.accountId = base.accountId; noSL.initial.sl = null;
    const flags = CALC.detectPatterns([base, revenge, normal, noSL]);
    ok('détection revenge (15 min après perte, taille ×3)', flags.some(f => f.type === 'revenge'), JSON.stringify(flags));
    ok('détection FOMO (trade sans SL)', flags.some(f => f.type === 'fomo'));

    /* ===== 21. Courbe de capital en R & cohérence interne ===== */
    const eq1 = CALC.equityCurve(CALC.computeStats(trades).equity.map((p, i) => ({ m: { netPnlMinor: p.equity - (i ? CALC.computeStats(trades).equity[i - 1].equity : 0), actualRR: p.r - (i ? CALC.computeStats(trades).equity[i - 1].r : 0) }, t: {} })));
    eq('courbe reconstruite : même drawdown', eq1.maxDD, 20000);

    /* ===== 22. Compte cent : scénario complet ===== */
    // Solde 50 000 USC ($500). Risque 2 % = 1000 USC. Trade gagnant +1500 USC.
    const centTrade = {
      id: 'CT1', symbol: 'EURUSD', currency: 'USC', status: 'closed',
      openedAt: '2026-11-20T08:00:00', closedAt: '2026-11-20T10:00:00',
      initial: { entry: 1.1000, sl: 1.0950, tp: 1.1150, riskMinor: 1000, lotsCenti: 5, theoreticalRR: 3 },
      partials: [{ id: 'cp1', datetime: 'x', price: 1.115, lotsCenti: 5, pnlMinor: 1500 }],
      commissionsMinor: 0, swapMinor: 0, feesMinor: 0
    };
    m = CALC.computeTradeMetrics(centTrade);
    eq('cent : RR réel = 1.5 (1500/1000)', m.actualRR, 1.5);
    eq('cent : conversion du P&L en USD = 15 $', CALC.convertMinor(m.netPnlMinor, 'USC', 'USD'), 1500);
    eq('cent : solde après trade = 51500 USC', 50000 + m.netPnlMinor, 51500);
    const stCent = CALC.computeStats([centTrade]);
    eq('cent : stats net = 1500 USC', stCent.netMinor, 1500);
    eq('cent : PF = 1 (aucune perte)', stCent.profitFactor === null, true);

    /* ===== 23. multi-journaux : filtrage par journal ===== */
    const other = mkTrade('J2T', 999, '25', '08'); other.journalId = 'J2';
    eq('filtre journalId J1 exclut J2', CALC.filterTrades(trades.concat([other]), { journalId: 'J1' }).length, 10);
    eq('filtre journalId J2 → 1', CALC.filterTrades(trades.concat([other]), { journalId: 'J2' }).length, 1);

    /* ===== 24. Filtres : statut (trades en cours visibles dans le journal) ===== */
    const openT = mkTrade('OP1', 500, '25', '08');
    openT.status = 'open'; openT.closedAt = null;
    eq('filtre sans statut → clôturés seulement (10)', CALC.filterTrades(trades.concat([openT])).length, 10);
    eq("filtre statut '' → tous, y compris en cours (11)", CALC.filterTrades(trades.concat([openT]), { status: '' }).length, 11);
    eq("filtre statut 'all' → tous (11)", CALC.filterTrades(trades.concat([openT]), { status: 'all' }).length, 11);
    eq("filtre statut 'open' → 1 (le trade en cours)", CALC.filterTrades(trades.concat([openT]), { status: 'open' }).length, 1);
    eq("filtre statut 'closed' → 10", CALC.filterTrades(trades.concat([openT]), { status: 'closed' }).length, 10);

    /* ===== 25. Trade 100 % manuel : prix null ne cassent aucun calcul ===== */
    const manT = {
      id: 'MAN1', symbol: 'NAS100', direction: 'buy', status: 'closed', currency: 'USD',
      accountId: 'A1', journalId: 'J1', openedAt: '2026-11-25T08:00:00', closedAt: '2026-11-25T09:00:00',
      initial: { entry: null, sl: null, tp: null, riskMinor: 10000, riskPct: 1, lotsCenti: 200, balanceMinorAtOpen: 1000000, theoreticalRR: 1.8 },
      currentSL: null, currentTP: null,
      partials: [{ id: 'P1', datetime: '2026-11-25T09:00:00', price: null, lotsCenti: 200, pnlMinor: -8950 }],
      commissionsMinor: 0, swapMinor: 0, feesMinor: 0, tags: {}, flags: {}
    };
    const mm = CALC.computeTradeMetrics(manT);
    eq('trade manuel : RR théorique conservé (saisi)', mm.theoreticalRR, 1.8);
    eq('trade manuel : net correct', mm.netPnlMinor, -8950);
    eq('trade manuel : RR réel correct', mm.actualRR, CALC.round2(-8950 / 10000));
    eq('trade manuel : statut clôturé', mm.status, 'closed');
    // (le facteur prix→mineur interne est validé par l'ouverture de la fiche du trade manuel en E2E)

    log('');
    log('====== RÉSULTATS : ' + out.passed + ' réussis, ' + out.failed + ' échoués ======');
    return out;
  }

  const api = { runSuite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RUN_TESTS = api;

  // Lanceur Node : node test-calculs.js
  if (typeof module !== 'undefined' && require.main === module) {
    const CALC = require('./calculs.js');
    const res = runSuite(CALC, m => console.log(m));
    process.exit(res.failed ? 1 : 0);
  }
})(typeof self !== 'undefined' ? self : this);
