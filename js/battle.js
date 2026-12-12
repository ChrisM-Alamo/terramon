/**
 * TerraMon Turn-Based 3v3 Battle Engine
 * Handles Wild AI Boss team generation (local iNat species or offline fallback),
 * turn order, elemental type effectiveness, tactical buffs/heals/debuffs,
 * team switching, battle log generation, and XP / level-up progression.
 */

import {
  FALLBACK_BOSS_SPECIES,
  RARITY_BY_ID,
  getTypeMultiplier
} from './constants.js';
import {
  computeStatsForLevel,
  generateSpecimenArtworkDataUrl,
  generateTerraMonCard,
  xpRequiredForLevel
} from './generator.js';

/**
 * Wrap a TerraMon card into an active battle combatant
 */
export function createCombatant(card, { isBoss = false, isApexLeader = false } = {}) {
  const stats = computeStatsForLevel(card.baseStats, card.level);
  const maxHp = isApexLeader ? Math.round(stats.hp * 1.18) : stats.hp;
  return {
    uid: card.uid,
    taxonId: card.taxonId,
    commonName: card.commonName,
    scientificName: card.scientificName,
    element: card.element,
    rarity: card.rarity,
    level: card.level,
    xp: card.xp || 0,
    photoDataUrl: card.photoDataUrl,
    fallbackArtUrl: generateSpecimenArtworkDataUrl(
      { id: card.taxonId, name: card.scientificName, preferred_common_name: card.commonName },
      card.element,
      card.rarity
    ),
    moves: card.moves,
    baseStats: card.baseStats,
    stats: { ...stats, hp: maxHp },
    maxHp,
    currentHp: maxHp,
    mods: { atk: 1.0, def: 1.0, spd: 1.0 },
    isBoss,
    isApexLeader,
    fainted: false
  };
}

/**
 * Pick 3 varied wild species from local radar species or offline fallback pool
 */
export function buildWildBossTeam(playerSquadCards, localSpeciesPool = [], mode = 'wild') {
  const avgLevel = playerSquadCards.length
    ? Math.max(
        1,
        Math.round(
          playerSquadCards.reduce((sum, c) => sum + (c.level || 1), 0) / playerSquadCards.length
        )
      )
    : 1;

  const sourcePool =
    Array.isArray(localSpeciesPool) && localSpeciesPool.length >= 3
      ? localSpeciesPool
      : FALLBACK_BOSS_SPECIES;

  const isLocal = Array.isArray(localSpeciesPool) && localSpeciesPool.length >= 3;

  // Shuffle copy
  const shuffled = [...sourcePool].sort(() => Math.random() - 0.5);

  // For Apex Raid, bias toward rarer species (lower observations_count)
  if (mode === 'apex') {
    shuffled.sort((a, b) => (a.observations_count || 50000) - (b.observations_count || 50000));
  }

  // Pick 3 distinct species, trying for distinct elements
  const chosen = [];
  const usedIds = new Set();
  for (const sp of shuffled) {
    if (chosen.length >= 3) break;
    if (!sp || usedIds.has(sp.id)) continue;
    usedIds.add(sp.id);
    chosen.push(sp);
  }

  // Ensure 3 slots filled from fallback if local pool had duplicates
  for (const sp of FALLBACK_BOSS_SPECIES) {
    if (chosen.length >= 3) break;
    if (usedIds.has(sp.id)) continue;
    usedIds.add(sp.id);
    chosen.push(sp);
  }

  const levelOffsets = mode === 'apex' ? [0, 1, 2] : [0, 0, 1];

  return {
    isLocal,
    mode,
    combatants: chosen.map((taxon, idx) => {
      const level = Math.max(1, avgLevel + levelOffsets[idx]);
      const card = generateTerraMonCard(taxon, {
        uid: `wild_${taxon.id}_${idx}_${Date.now().toString(36)}`,
        level,
        photoDataUrl:
          navigator.onLine && taxon.default_photo_url ? taxon.default_photo_url : null,
        locationLabel: isLocal ? 'Local Wild Encounter' : 'Offline Wild Reserve'
      });
      return createCombatant(card, {
        isBoss: true,
        isApexLeader: mode === 'apex' && idx === 2
      });
    })
  };
}

/**
 * Initialize a new 3v3 battle session state
 */
export function createBattleState(playerSquadCards, localSpeciesPool = [], mode = 'wild') {
  const playerTeam = playerSquadCards.slice(0, 3).map((card) => createCombatant(card));
  const bossBundle = buildWildBossTeam(playerSquadCards, localSpeciesPool, mode);
  const enemyTeam = bossBundle.combatants;

  const modeLabel = mode === 'apex' ? 'APEX BOSS RAID' : 'WILD 3v3 ENCOUNTER';
  const sourceLabel = bossBundle.isLocal
    ? 'Generated from live local iNaturalist species.'
    : 'Offline reserve wild bosses deployed.';

  return {
    id: `battle_${Date.now().toString(36)}`,
    mode,
    isLocal: bossBundle.isLocal,
    turn: 1,
    phase: 'active', // 'active' | 'needs_switch' | 'victory' | 'defeat'
    playerTeam,
    enemyTeam,
    playerActiveIdx: 0,
    enemyActiveIdx: 0,
    log: [
      {
        turn: 0,
        tone: 'system',
        text: `${modeLabel} ENGAGED — ${sourceLabel}`
      },
      {
        turn: 0,
        tone: 'enemy',
        text: `Wild ${enemyTeam[0].commonName} (Lv.${enemyTeam[0].level} ${enemyTeam[0].element}) emerged!`
      }
    ],
    lastTurnEvents: []
  };
}

function clampMod(value) {
  return Math.max(0.55, Math.min(1.75, Number(value.toFixed(2))));
}

function getEffectiveStat(combatant, statKey) {
  const mod = combatant.mods[statKey] || 1.0;
  return Math.max(8, Math.round(combatant.stats[statKey] * mod));
}

function resolveMove(attacker, defender, move, side, turn) {
  const events = [];
  const prefix = side === 'player' ? attacker.commonName : `Wild ${attacker.commonName}`;
  const targetPrefix = side === 'player' ? `Wild ${defender.commonName}` : defender.commonName;

  if (move.kind === 'attack') {
    const mult = getTypeMultiplier(move.element, defender.element);
    const effAtk = getEffectiveStat(attacker, 'atk');
    const effDef = getEffectiveStat(defender, 'def');
    const variance = 0.93 + Math.random() * 0.14;
    const isCrit = Math.random() < 0.085;
    const critMult = isCrit ? 1.35 : 1.0;

    const raw =
      ((move.power * 0.42) * (effAtk / Math.max(16, effDef)) + attacker.level * 1.5 + 8) *
      mult *
      variance *
      critMult;

    const damage = Math.max(4, Math.round(raw));
    defender.currentHp = Math.max(0, defender.currentHp - damage);

    let effTag = '';
    if (mult > 1) effTag = ' SUPER EFFECTIVE (1.5x)!';
    else if (mult < 1) effTag = ' Resisted (0.75x).';
    const critTag = isCrit ? ' CRITICAL HIT!' : '';

    events.push({
      type: 'attack',
      side,
      damage,
      multiplier: mult,
      isCrit,
      turn,
      tone: mult > 1 ? 'super' : side === 'player' ? 'player' : 'enemy',
      text: `${prefix} used ${move.name} for ${damage} DMG.${critTag}${effTag}`
    });

    if (defender.currentHp <= 0) {
      defender.fainted = true;
      events.push({
        type: 'faint',
        side: side === 'player' ? 'enemy' : 'player',
        turn,
        tone: 'faint',
        text: `${targetPrefix} fainted!`
      });
    }
    return events;
  }

  // Tactical / Buff Move Execution
  let effectMsg = '';
  let healAmt = 0;

  switch (move.effect) {
    case 'spd_atk_up':
      attacker.mods.spd = clampMod(attacker.mods.spd + 0.25);
      attacker.mods.atk = clampMod(attacker.mods.atk + 0.15);
      effectMsg = 'SPD +25%, ATK +15%.';
      break;
    case 'heal_spd':
      healAmt = Math.max(8, Math.round(attacker.maxHp * 0.22));
      attacker.currentHp = Math.min(attacker.maxHp, attacker.currentHp + healAmt);
      attacker.mods.spd = clampMod(attacker.mods.spd + 0.2);
      effectMsg = `restored ${healAmt} HP & SPD +20%.`;
      break;
    case 'def_up':
      attacker.mods.def = clampMod(attacker.mods.def + 0.3);
      healAmt = Math.max(6, Math.round(attacker.maxHp * 0.12));
      attacker.currentHp = Math.min(attacker.maxHp, attacker.currentHp + healAmt);
      effectMsg = `DEF +30% & restored ${healAmt} HP.`;
      break;
    case 'heal_def':
      healAmt = Math.max(10, Math.round(attacker.maxHp * 0.3));
      attacker.currentHp = Math.min(attacker.maxHp, attacker.currentHp + healAmt);
      attacker.mods.def = clampMod(attacker.mods.def + 0.15);
      effectMsg = `restored ${healAmt} HP & DEF +15%.`;
      break;
    case 'debuff_atk':
      defender.mods.atk = clampMod(defender.mods.atk - 0.22);
      attacker.mods.def = clampMod(attacker.mods.def + 0.15);
      effectMsg = `lowered ${targetPrefix}'s ATK -22% & raised DEF +15%.`;
      break;
    case 'atk_debuff_def':
      attacker.mods.atk = clampMod(attacker.mods.atk + 0.2);
      defender.mods.def = clampMod(defender.mods.def - 0.2);
      effectMsg = `boosted ATK +20% & eroded ${targetPrefix}'s DEF -20%.`;
      break;
    default:
      attacker.mods.atk = clampMod(attacker.mods.atk + 0.18);
      effectMsg = 'sharpened combat readiness (ATK +18%).';
      break;
  }

  events.push({
    type: 'tactical',
    side,
    healAmt,
    turn,
    tone: 'tactical',
    text: `${prefix} used ${move.name}: ${effectMsg}`
  });

  return events;
}

/**
 * Choose Wild AI action
 */
function chooseEnemyMove(enemy, player) {
  const strike = enemy.moves[0];
  const tactical = enemy.moves[1];
  if (!tactical) return strike;

  const hpRatio = enemy.currentHp / enemy.maxHp;
  const isHealMove = ['heal_def', 'heal_spd', 'def_up'].includes(tactical.effect);
  const strikeMult = getTypeMultiplier(strike.element, player.element);

  // Finish off low-HP player
  if (player.currentHp / player.maxHp <= 0.32) {
    return strike;
  }
  // Heal if damaged and has heal tactical move
  if (isHealMove && hpRatio < 0.52 && Math.random() < 0.65) {
    return tactical;
  }
  // Occasionally use tactical buff/debuff when unbuffed or resisted
  const alreadyBuffed = enemy.mods.atk >= 1.35 || enemy.mods.def >= 1.35;
  if (!alreadyBuffed && (strikeMult < 1 ? Math.random() < 0.45 : Math.random() < 0.26)) {
    return tactical;
  }
  return strike;
}

/**
 * Pick best conscious next enemy when current enemy faints
 */
function pickNextEnemyIndex(enemyTeam, playerActive) {
  let bestIdx = -1;
  let bestScore = -Infinity;
  enemyTeam.forEach((mon, idx) => {
    if (mon.fainted) return;
    const offMult = getTypeMultiplier(mon.element, playerActive.element);
    const defMult = getTypeMultiplier(playerActive.element, mon.element);
    const score = offMult * 2 - defMult + (mon.currentHp / mon.maxHp) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function pushStateEvents(state, evts) {
  for (const e of evts) {
    state.log.push({ turn: e.turn, tone: e.tone, text: e.text });
  }
  state.lastTurnEvents = evts;
  return evts;
}

/**
 * Determine whether the player acts before the opponent this turn
 */
export function doesPlayerActFirst(state) {
  const playerActive = state.playerTeam[state.playerActiveIdx];
  const enemyActive = state.enemyTeam[state.enemyActiveIdx];
  if (!playerActive || !enemyActive) return true;
  return getEffectiveStat(playerActive, 'spd') >= getEffectiveStat(enemyActive, 'spd');
}

/**
 * Execute a single discrete battle beat for paced UI playback:
 * - { kind: 'forced_switch', targetIndex }
 * - { kind: 'player_switch', targetIndex }
 * - { kind: 'player_move', moveIndex }
 * - { kind: 'enemy_move' }
 * - { kind: 'resolve_faints' }
 */
export function executeBattleStep(state, step) {
  if (!state || state.phase === 'victory' || state.phase === 'defeat') return [];

  const playerActive = state.playerTeam[state.playerActiveIdx];
  const enemyActive = state.enemyTeam[state.enemyActiveIdx];

  if (step.kind === 'forced_switch') {
    const candidate = state.playerTeam[step.targetIndex];
    if (!candidate || candidate.fainted) return [];
    state.playerActiveIdx = step.targetIndex;
    state.phase = 'active';
    return pushStateEvents(state, [
      {
        type: 'switch',
        side: 'player',
        turn: state.turn,
        tone: 'system',
        text: `Go, ${candidate.commonName}! (${candidate.element} • HP ${candidate.currentHp}/${candidate.maxHp})`
      }
    ]);
  }

  if (step.kind === 'player_switch') {
    const candidate = state.playerTeam[step.targetIndex];
    if (!candidate || candidate.fainted || step.targetIndex === state.playerActiveIdx) return [];
    state.playerActiveIdx = step.targetIndex;
    return pushStateEvents(state, [
      {
        type: 'switch',
        side: 'player',
        turn: state.turn,
        tone: 'system',
        text: `Switched in ${candidate.commonName}!`
      }
    ]);
  }

  if (step.kind === 'player_move') {
    if (playerActive.fainted || enemyActive.fainted) return [];
    const playerMove = playerActive.moves[step.moveIndex] || playerActive.moves[0];
    return pushStateEvents(state, resolveMove(playerActive, enemyActive, playerMove, 'player', state.turn));
  }

  if (step.kind === 'enemy_move') {
    if (enemyActive.fainted || playerActive.fainted) return [];
    const enemyMove = chooseEnemyMove(enemyActive, playerActive);
    return pushStateEvents(state, resolveMove(enemyActive, playerActive, enemyMove, 'enemy', state.turn));
  }

  if (step.kind === 'resolve_faints') {
    const events = [];

    if (enemyActive.fainted) {
      const nextEnemyIdx = pickNextEnemyIndex(state.enemyTeam, playerActive);
      if (nextEnemyIdx === -1) {
        state.phase = 'victory';
        events.push({
          type: 'victory',
          side: 'player',
          turn: state.turn,
          tone: 'victory',
          text: 'VICTORY! Wild boss squad defeated!'
        });
        return pushStateEvents(state, events);
      }
      state.enemyActiveIdx = nextEnemyIdx;
      const nextBoss = state.enemyTeam[nextEnemyIdx];
      events.push({
        type: 'enemy_switch',
        side: 'enemy',
        turn: state.turn,
        tone: 'enemy',
        text: `Wild ${nextBoss.commonName} (Lv.${nextBoss.level} ${nextBoss.element}) enters the arena!`
      });
    }

    if (playerActive.fainted) {
      const hasHealthyTeammate = state.playerTeam.some((m) => !m.fainted);
      if (!hasHealthyTeammate) {
        state.phase = 'defeat';
        events.push({
          type: 'defeat',
          side: 'enemy',
          turn: state.turn,
          tone: 'faint',
          text: 'Your squad is out of energy! Return to the TerraDex to regroup.'
        });
        return pushStateEvents(state, events);
      }
      state.phase = 'needs_switch';
      events.push({
        type: 'needs_switch',
        side: 'player',
        turn: state.turn,
        tone: 'system',
        text: 'Select your next squad TerraMon to deploy!'
      });
      return pushStateEvents(state, events);
    }

    state.turn += 1;
    return pushStateEvents(state, events);
  }

  return [];
}

/**
 * Execute one full turn of battle synchronously (useful for simulations / tests):
 * - { type: 'move', moveIndex: 0 | 1 }
 * - { type: 'switch', targetIndex: 0 | 1 | 2 }
 */
export function executeBattleTurn(state, action) {
  if (state.phase === 'victory' || state.phase === 'defeat') return state;

  const combined = [];
  const run = (step) => {
    const evts = executeBattleStep(state, step);
    combined.push(...evts);
  };

  if (state.phase === 'needs_switch') {
    if (action.type !== 'switch') return state;
    run({ kind: 'forced_switch', targetIndex: action.targetIndex });
    state.lastTurnEvents = combined;
    return state;
  }

  if (action.type === 'switch') {
    run({ kind: 'player_switch', targetIndex: action.targetIndex });
    run({ kind: 'enemy_move' });
  } else if (action.type === 'move') {
    const playerFirst = doesPlayerActFirst(state);
    if (playerFirst) {
      run({ kind: 'player_move', moveIndex: action.moveIndex });
      run({ kind: 'enemy_move' });
    } else {
      run({ kind: 'enemy_move' });
      run({ kind: 'player_move', moveIndex: action.moveIndex });
    }
  }

  run({ kind: 'resolve_faints' });
  state.lastTurnEvents = combined;
  return state;
}

/**
 * Compute XP & level-up rewards for a battle victory and apply them to card objects
 */
export function applyBattleVictoryRewards(squadCards, enemyTeam, mode = 'wild') {
  const baseXpPool = enemyTeam.reduce((sum, foe) => {
    const rarity = RARITY_BY_ID[foe.rarity] || RARITY_BY_ID.Common;
    return sum + Math.round((rarity.xpReward + foe.level * 12) * 0.6);
  }, 0);

  const baseXpEach = Math.max(
    35,
    Math.round(baseXpPool * (mode === 'apex' ? 1.5 : 1.0))
  );

  const results = [];
  let totalXpAwarded = 0;

  const updatedCards = squadCards.map((card) => {
    const verifiedBonus = Boolean(card.cvVerified);
    const xpGained = verifiedBonus ? Math.round(baseXpEach * 1.2) : baseXpEach;
    totalXpAwarded += xpGained;

    const prevLevel = card.level || 1;
    const prevStats = computeStatsForLevel(card.baseStats, prevLevel);
    let level = prevLevel;
    let xp = (card.xp || 0) + xpGained;

    while (xp >= xpRequiredForLevel(level) && level < 50) {
      xp -= xpRequiredForLevel(level);
      level += 1;
    }

    const nextStats = computeStatsForLevel(card.baseStats, level);
    const updated = { ...card, level, xp };

    results.push({
      uid: card.uid,
      commonName: card.commonName,
      element: card.element,
      cvVerified: verifiedBonus,
      xpGained,
      prevLevel,
      newLevel: level,
      leveledUp: level > prevLevel,
      statDeltas: {
        hp: nextStats.hp - prevStats.hp,
        atk: nextStats.atk - prevStats.atk,
        def: nextStats.def - prevStats.def,
        spd: nextStats.spd - prevStats.spd
      }
    });

    return updated;
  });

  return { xpEach: baseXpEach, totalXpAwarded, updatedCards, results };
}
