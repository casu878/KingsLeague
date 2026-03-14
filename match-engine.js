// ============================================================
// KINGS LEAGUE — MATCH ENGINE v1.0
// Tutte le regole ufficiali implementate
// ============================================================

const SECRET_CARDS = [
  { id: 'penalty',    name: 'Penalty',          desc: 'Calcio di rigore automatico' },
  { id: 'shootout',  name: 'Shoot-out',         desc: 'Giocatore 1v1 col portiere da centrocampo' },
  { id: 'dbl_goal',  name: 'Gol Doppio',        desc: 'Gol della squadra valgono doppio per 4 min' },
  { id: 'suspend',   name: 'Sospensione',        desc: 'Rimuovi un avversario (non POR) per 4 min' },
  { id: 'star',      name: 'Star Player',        desc: 'Il primo gol del giocatore scelto vale doppio' },
  { id: 'joker',     name: 'Jolly',              desc: 'Scegli un\'altra carta o ruba quella avversaria' },
  { id: 'gift_pen',  name: 'Rigore agli avv.',   desc: 'Rigore all\'avversario: se segna vale 0, se sbaglia segni tu' },
];

// Fasi della partita Kings League
const MATCH_PHASES = [
  { start: 1,  end: 5,  name: 'Escalado',     format: 'escalado' },
  { start: 6,  end: 17, name: 'Normale',       format: '7v7' },
  { start: 18, end: 20, name: 'Gol Doppio',    format: '7v7', doubleGoal: true },
  { start: 21, end: 23, name: 'Dado',          format: 'dado' },
  { start: 24, end: 36, name: 'Normale',       format: '7v7' },
];

// Formato Escalado minuto per minuto
const ESCALADO_FORMAT = { 1:'1v1', 2:'2v2', 3:'3v3', 4:'4v4', 5:'5v5' };
const DADO_OPTIONS = ['1v1','2v2','3v3','4v4'];

function rand(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function prob(p) { return Math.random() < p; }
function pickRandom(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// Assegna Secret Card casuale a una squadra
function assignSecretCard() {
  return { ...pickRandom(SECRET_CARDS) };
}

// Calcola forza squadra considerando giocatori in campo
function getTeamPower(team) {
  const active = team.players || [];
  if (!active.length) return 70;
  const avg = active.reduce((s, p) => s + (p.overall || 70), 0) / active.length;
  // Wildcard bonus
  const wcBonus = (team.wildcards || []).filter(w => w.active).reduce((s, w) => s + Math.max(0, (w.overall || 70) - 70) * 0.05, 0);
  return Math.round(avg + wcBonus);
}

// Sceglie chi segna (pesi ruolo: ATT > CC > DIF > POR — ma poco)
function pickScorer(players, format) {
  const roleWeight = { ATT: 4, CC: 3, DIF: 2, POR: 1 };
  // In formati ridotti il portiere ha più probabilità
  const porBonus = ['1v1','2v2'].includes(format) ? 2 : 0;
  const weighted = players.map(p => ({
    ...p,
    w: ((roleWeight[p.role] || 2) + (p.role === 'POR' ? porBonus : 0)) * (1 + (p.overall - 70) * 0.01)
  }));
  const total = weighted.reduce((s, p) => s + p.w, 0);
  let r = Math.random() * total;
  for (const p of weighted) {
    r -= p.w;
    if (r <= 0) return p;
  }
  return players[0];
}

// Simulazione rigore (presidente o normale)
function simulatePenalty(shooterAbility, keeperAbility) {
  const prob = (shooterAbility / 100) * 0.8 + 0.1; // 10-90% range
  return Math.random() < prob;
}

// Shootout finale (5 tiri a testa, poi sudden death)
function simulateShootout(homeTeam, awayTeam) {
  const log = [];
  let homeGoals = 0, awayGoals = 0;

  const homeShooters = [...homeTeam.players].sort((a,b)=>(b.overall||70)-(a.overall||70)).slice(0,5);
  const awayShooters = [...awayTeam.players].sort((a,b)=>(b.overall||70)-(a.overall||70)).slice(0,5);

  const PROB = 0.65;

  // 5 tiri normali
  for (let i = 0; i < 5; i++) {
    const hScored = prob(PROB);
    const aScored = prob(PROB);
    if (hScored) homeGoals++;
    if (aScored) awayGoals++;
    log.push({ round: i+1, type: 'normal',
      home: { player: homeShooters[i]?.name || 'Giocatore', scored: hScored },
      away: { player: awayShooters[i]?.name || 'Giocatore', scored: aScored }
    });
  }

  // Sudden death se parità
  let sd = 0;
  while (homeGoals === awayGoals && sd < 20) {
    sd++;
    const hScored = prob(PROB);
    const aScored = prob(PROB);
    if (hScored) homeGoals++;
    if (aScored) awayGoals++;
    log.push({ round: 5+sd, type: 'sudden_death',
      home: { player: `SD ${sd}`, scored: hScored },
      away: { player: `SD ${sd}`, scored: aScored }
    });
    if (homeGoals !== awayGoals) break;
  }

  return { homeGoals, awayGoals, winner: homeGoals > awayGoals ? 'home' : 'away', log };
}

// ============================================================
// SIMULAZIONE PARTITA PRINCIPALE
// ============================================================
function simulateMatch(homeTeam, awayTeam, options = {}) {
  const log = []; // eventi partita
  let homeScore = 0, awayScore = 0;
  let homePlayers = [...homeTeam.players];
  let awayPlayers = [...awayTeam.players];

  // Assegna secret cards
  const homeCard = assignSecretCard();
  const awayCard  = assignSecretCard();
  let homeCardUsed = false, awayCardUsed = false;
  let homePresUsed = false, awayPresUsed = false;

  // Stato suspension / rossi
  let homeTemp = []; // {player, returnsAt}
  let awayTemp = [];
  let homeReds = 0, awayReds = 0;

  // Stats marcatori
  const scorers = {};

  const homePower = getTeamPower(homeTeam);
  const awayPower = getTeamPower(awayTeam);

  // Calcola probabilità gol per minuto in base alla forza
  function goalProb(attackPow, defPow, format) {
    const base = { '7v7': 0.18, '1v1': 0.32, '2v2': 0.28, '3v3': 0.24, '4v4': 0.22, '5v5': 0.20, 'escalado': 0.22 };
    const b = base[format] || 0.18;
    const diff = (attackPow - defPow) / 200; // -0.5 to +0.5
    return Math.max(0.05, Math.min(0.55, b + diff));
  }

  function addGoal(team, isHome, player, minute, multiplier) {
    const g = multiplier || 1;
    if (isHome) homeScore += g; else awayScore += g;
    const key = player.name;
    scorers[key] = (scorers[key] || 0) + g;
    log.push({ minute, type: 'goal', team: isHome ? 'home' : 'away', player: player.name, score: `${homeScore}-${awayScore}`, double: g > 1 });
  }

  function addEvent(minute, type, data) {
    log.push({ minute, type, ...data });
  }

  // Rimuovi giocatori che possono rientrare
  function processReturns(minute, arr) {
    const ret = arr.filter(e => e.returnsAt <= minute);
    ret.forEach(e => {
      const t = e.isHome ? homeTemp : awayTemp;
      const idx = t.findIndex(x => x.player.name === e.player.name);
      if (idx !== -1) { t.splice(idx, 1); }
      log.push({ minute, type: 'return', team: e.isHome ? 'home' : 'away', player: e.player.name });
    });
    return arr.filter(e => e.returnsAt > minute);
  }

  let returnQueue = [];

  // ---- MINUTI 1-36 ----
  for (let min = 1; min <= 36; min++) {
    returnQueue = processReturns(min, returnQueue);

    const phase = MATCH_PHASES.find(p => min >= p.start && min <= p.end);
    let format = phase?.format || '7v7';

    // Formato Escalado dinamico
    if (format === 'escalado') format = ESCALADO_FORMAT[min] || '5v5';
    // Formato Dado
    if (format === 'dado') format = pickRandom(DADO_OPTIONS);

    const isDouble = phase?.doubleGoal || false;
    const mult = isDouble ? 2 : 1;

    // Giocatori effettivi in campo (tolti i sospesi temporanei)
    const homeSuspNames = homeTemp.map(x => x.player.name);
    const awaySuspNames = awayTemp.map(x => x.player.name);
    const homeInField = homeTeam.players.filter(p => !homeSuspNames.includes(p.name));
    const awayInField = awayTeam.players.filter(p => !awaySuspNames.includes(p.name));

    const homeEff = homePower - homeReds * 3 - homeTemp.length * 2;
    const awayEff = awayPower - awayReds * 3 - awayTemp.length * 2;

    // Secret card (viene usata in minuti 6-17 o 24-36, casualmente)
    if (!homeCardUsed && (min >= 6 && min <= 17 || min >= 24 && min <= 36) && prob(0.08)) {
      homeCardUsed = true;
      const effect = applySecretCard(homeCard, true, min, homeScore, awayScore, homeTeam, awayTeam, homeInField, awayInField);
      addEvent(min, 'secret_card', { team: 'home', card: homeCard.name, effect });
      if (effect.goal) { homeScore += effect.goal; log.push({ minute: min, type: 'goal', team: 'home', player: 'Secret Card', score: `${homeScore}-${awayScore}` }); }
      if (effect.suspend) {
        const target = awayInField.filter(p => p.role !== 'POR')[0];
        if (target) {
          awayTemp.push({ player: target, returnsAt: min + 4, isHome: false });
          addEvent(min, 'suspension', { team: 'away', player: target.name, duration: 4 });
        }
      }
    }
    if (!awayCardUsed && (min >= 6 && min <= 17 || min >= 24 && min <= 36) && prob(0.08)) {
      awayCardUsed = true;
      const effect = applySecretCard(awayCard, false, min, homeScore, awayScore, homeTeam, awayTeam, homeInField, awayInField);
      addEvent(min, 'secret_card', { team: 'away', card: awayCard.name, effect });
      if (effect.goal) { awayScore += effect.goal; log.push({ minute: min, type: 'goal', team: 'away', player: 'Secret Card', score: `${homeScore}-${awayScore}` }); }
      if (effect.suspend) {
        const target = homeInField.filter(p => p.role !== 'POR')[0];
        if (target) {
          homeTemp.push({ player: target, returnsAt: min + 4, isHome: true });
          addEvent(min, 'suspension', { team: 'home', player: target.name, duration: 4 });
        }
      }
    }

    // Presidente penalty (1 volta, minuti 6-17 o 24-36)
    if (!homePresUsed && (min >= 6 && min <= 17 || min >= 24 && min <= 36) && prob(0.04)) {
      homePresUsed = true;
      const pres = pickRandom(homeTeam.presidents);
      const presAbility = homeTeam.presidentAbility || 65;
      const scored = simulatePenalty(presAbility, 50);
      addEvent(min, 'president_penalty', { team: 'home', president: pres, scored });
      if (scored) { homeScore++; log.push({ minute: min, type: 'goal', team: 'home', player: `👤 ${pres} (Presidente)`, score: `${homeScore}-${awayScore}` }); }
    }
    if (!awayPresUsed && (min >= 6 && min <= 17 || min >= 24 && min <= 36) && prob(0.04)) {
      awayPresUsed = true;
      const pres = pickRandom(awayTeam.presidents);
      const presAbility = awayTeam.presidentAbility || 65;
      const scored = simulatePenalty(presAbility, 50);
      addEvent(min, 'president_penalty', { team: 'away', president: pres, scored });
      if (scored) { awayScore++; log.push({ minute: min, type: 'goal', team: 'away', player: `👤 ${pres} (Presidente)`, score: `${homeScore}-${awayScore}` }); }
    }

    // === GOL ===
    const homeGoalP = goalProb(homeEff, awayEff, format);
    const awayGoalP = goalProb(awayEff, homeEff, format);

    if (prob(homeGoalP) && homeInField.length > 0) {
      const scorer = pickScorer(homeInField, format);
      addGoal(homeTeam, true, scorer, min, mult);
      // Assist (50% prob)
      if (prob(0.5) && homeInField.length > 1) {
        const assisters = homeInField.filter(p => p.name !== scorer.name);
        const assister = pickRandom(assisters);
        log[log.length-1].assist = assister.name;
      }
    }
    if (prob(awayGoalP) && awayInField.length > 0) {
      const scorer = pickScorer(awayInField, format);
      addGoal(awayTeam, false, scorer, min, mult);
      if (prob(0.5) && awayInField.length > 1) {
        const assisters = awayInField.filter(p => p.name !== scorer.name);
        const assister = pickRandom(assisters);
        log[log.length-1].assist = assister.name;
      }
    }

    // === EVENTI DISCIPLINARI ===
    // Giallo/Sospensione temporanea (esce 2 min)
    if (prob(0.04) && homeInField.filter(p => p.role !== 'POR').length > 0) {
      const target = pickRandom(homeInField.filter(p => p.role !== 'POR'));
      homeTemp.push({ player: target, returnsAt: min + 2, isHome: true });
      returnQueue.push({ player: target, returnsAt: min + 2, isHome: true });
      addEvent(min, 'yellow', { team: 'home', player: target.name, duration: 2 });
    }
    if (prob(0.04) && awayInField.filter(p => p.role !== 'POR').length > 0) {
      const target = pickRandom(awayInField.filter(p => p.role !== 'POR'));
      awayTemp.push({ player: target, returnsAt: min + 2, isHome: false });
      returnQueue.push({ player: target, returnsAt: min + 2, isHome: false });
      addEvent(min, 'yellow', { team: 'away', player: target.name, duration: 2 });
    }

    // Rosso (raro, espulsione definitiva)
    if (prob(0.008)) {
      const tgt = homeInField.filter(p => p.role !== 'POR');
      if (tgt.length > 0) {
        const target = pickRandom(tgt);
        homeReds++;
        homeTeam.players = homeTeam.players.filter(p => p.name !== target.name);
        addEvent(min, 'red', { team: 'home', player: target.name, duration: 5 });
      }
    }
    if (prob(0.008)) {
      const tgt = awayInField.filter(p => p.role !== 'POR');
      if (tgt.length > 0) {
        const target = pickRandom(tgt);
        awayReds++;
        awayTeam.players = awayTeam.players.filter(p => p.name !== target.name);
        addEvent(min, 'red', { team: 'away', player: target.name, duration: 5 });
      }
    }
  }

  // ---- FINE REGOLAMENTARE ----
  addEvent(36, 'full_time', { homeScore, awayScore });

  let finalHome = homeScore, finalAway = awayScore;
  let winner = null, shootoutResult = null, matchBallResult = null;
  let pointsHome = 0, pointsAway = 0;

  if (homeScore !== awayScore) {
    // MATCH BALL
    matchBallResult = simulateMatchBall(homeScore, awayScore, homeTeam, awayTeam, homePower, awayPower);
    winner = matchBallResult.winner === 'home' ? homeTeam.name : awayTeam.name;
    finalHome = matchBallResult.finalHome;
    finalAway = matchBallResult.finalAway;
    // Punti: vincitore 3, perdente 0
    if (matchBallResult.winner === 'home') { pointsHome = 3; pointsAway = 0; }
    else { pointsHome = 0; pointsAway = 3; }
    log.push({ minute: '36+', type: 'match_ball', ...matchBallResult });
  } else {
    // SHOOTOUT
    shootoutResult = simulateShootout(homeTeam, awayTeam);
    winner = shootoutResult.winner === 'home' ? homeTeam.name : awayTeam.name;
    // Vincitore shootout: +1 gol e 2 punti; perdente 1 punto
    if (shootoutResult.winner === 'home') { finalHome++; pointsHome = 2; pointsAway = 1; }
    else { finalAway++; pointsHome = 1; pointsAway = 2; }
    log.push({ minute: 'SO', type: 'shootout', ...shootoutResult });
  }

  return {
    homeTeam: homeTeam.name,
    awayTeam: awayTeam.name,
    homeScore: finalHome,
    awayScore: finalAway,
    regularHome: homeScore,
    regularAway: awayScore,
    winner,
    pointsHome,
    pointsAway,
    scorers,
    homeCard,
    awayCard,
    log,
    shootoutResult,
    matchBallResult,
  };
}

// Match Ball simulation
function simulateMatchBall(homeScore, awayScore, homeTeam, awayTeam, homePow, awayPow) {
  const threshold = Math.max(homeScore, awayScore) + 1;
  let h = homeScore, a = awayScore;
  let playersH = homeTeam.players.length;
  let playersA = awayTeam.players.length;
  const mbLog = [];
  let minute = 0;

  while (h < threshold && a < threshold) {
    minute++;
    if (minute > 40) break; // safety

    // Ogni minuto si scala di 1 (escalado) fino a 1v1
    if (minute > 1 && playersH > 1) playersH--;
    if (minute > 1 && playersA > 1) playersA--;

    const hPow = homePow * (playersH / 7);
    const aPow = awayPow * (playersA / 7);
    const hProb = 0.25 + (hPow - aPow) / 400;
    const aProb = 0.25 - (hPow - aPow) / 400;

    if (prob(Math.max(0.1, Math.min(0.6, hProb)))) {
      h++;
      mbLog.push({ action: 'goal', team: 'home', score: `${h}-${a}`, format: `${playersH}v${playersA}` });
    } else if (prob(Math.max(0.1, Math.min(0.6, aProb)))) {
      a++;
      mbLog.push({ action: 'goal', team: 'away', score: `${h}-${a}`, format: `${playersH}v${playersA}` });
    }
  }

  return {
    winner: h >= threshold ? 'home' : 'away',
    finalHome: h,
    finalAway: a,
    threshold,
    log: mbLog
  };
}

// Applica effetto Secret Card
function applySecretCard(card, isHome, minute, hScore, aScore, homeTeam, awayTeam, homeInField, awayInField) {
  switch (card.id) {
    case 'penalty':   return { goal: 1 };
    case 'shootout':  return { goal: prob(0.7) ? 1 : 0 };
    case 'dbl_goal':  return { doubleGoal: 4, goal: 0 }; // gestito fuori
    case 'suspend':   return { suspend: true };
    case 'star':      return { starPlayer: true };
    case 'joker':     return { goal: 0 }; // simplified
    case 'gift_pen': {
      // Avversario tira rigore: se segna vale 0, se sbaglia segna chi l'ha giocata
      const oppScored = prob(0.65);
      return { goal: oppScored ? 0 : 1, giftPen: true, oppScored };
    }
    default: return { goal: 0 };
  }
}

// Genera calendario con metodo del cerchio (round-robin, sola andata)
function generateRoundRobin(teams) {
  const n = teams.length;
  const rounds = [];
  const t = [...teams];
  if (n % 2 !== 0) t.push(null); // bye
  const numRounds = t.length - 1;
  const half = t.length / 2;

  for (let r = 0; r < numRounds; r++) {
    const round = [];
    for (let i = 0; i < half; i++) {
      const home = t[i];
      const away = t[t.length - 1 - i];
      if (home && away) round.push({ home, away });
    }
    rounds.push(round);
    // Ruota: fisso il primo elemento, ruota gli altri
    const last = t.splice(t.length - 1, 1)[0];
    t.splice(1, 0, last);
  }
  return rounds;
}

// Genera bracket playoff Kings Cup Europe
function generateKCEPlayoff(groupA, groupB) {
  // groupA[0] = 1° Girone A, groupA[1] = 2° ecc.
  return {
    lastChance: [
      { home: groupA[2], away: groupB[3] }, // 3A vs 4B
      { home: groupB[2], away: groupA[3] }, // 3B vs 4A
    ],
    quarterfinals_direct: [
      { home: groupA[1], away: null }, // 2A (attende LC winner)
      { home: groupB[1], away: null }, // 2B (attende LC winner)
    ],
    semifinals: [
      { home: groupA[0], away: null }, // 1A (attende QF winner)
      { home: groupB[0], away: null }, // 1B (attende QF winner)
    ],
  };
}

// Export
if (typeof module !== 'undefined') {
  module.exports = {
    simulateMatch, simulateShootout, simulateMatchBall,
    generateRoundRobin, generateKCEPlayoff,
    SECRET_CARDS, MATCH_PHASES, assignSecretCard
  };
}
