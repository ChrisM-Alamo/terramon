/**
 * TerraMon UI Rendering Helpers
 * Escapes all dynamic text safely and builds collectible trading cards,
 * TerraDex grid tiles, Squad bays, Battle HUDs, and Type Chart matrices.
 */

import {
  ELEMENT_ORDER,
  ELEMENT_TYPES,
  RARITY_BY_ID,
  TYPE_CHART,
  getTypeMultiplier
} from './constants.js';
import { computeStatsForLevel, xpRequiredForLevel } from './generator.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatNumber(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString();
}

export function formatCaptureDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: '2-digit'
    });
  } catch {
    return 'Field';
  }
}

export function getCardPower(card) {
  const s = computeStatsForLevel(card.baseStats, card.level);
  return s.hp + s.atk + s.def + s.spd;
}

export function renderElementBadge(element) {
  const safe = ELEMENT_TYPES[element] ? element : 'Wild';
  return `<span class="el-badge el-${safe}">${safe}</span>`;
}

export function renderRarityBadge(rarityId) {
  const tier = RARITY_BY_ID[rarityId] || RARITY_BY_ID.Common;
  const stars = '★'.repeat(tier.stars);
  return `<span class="rarity-badge rar-${tier.id}">${tier.label} ${stars}</span>`;
}

/**
 * Full collectible TerraMon trading card (used in Scan Live Preview & Card Detail Modal)
 */
export function renderFullTerraMonCard(card, { inSquad = false } = {}) {
  const stats = computeStatsForLevel(card.baseStats, card.level);
  const xpNext = xpRequiredForLevel(card.level);
  const xpPct = Math.min(100, Math.round(((card.xp || 0) / xpNext) * 100));

  const statBar = (label, key, value, maxVal) => {
    const pct = Math.min(100, Math.round((value / maxVal) * 100));
    return `
      <div class="stat-row">
        <div class="stat-row-head">
          <span class="stat-key">${label}</span>
          <span class="stat-num">${value}</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill ${key}" style="width:${pct}%"></div>
        </div>
      </div>
    `;
  };

  const movesHtml = (card.moves || [])
    .map((m) => {
      const rightTag =
        m.kind === 'attack'
          ? `<span class="tm-move-pwr">PWR ${m.power} • ${escapeHtml(m.element)}</span>`
          : `<span class="tm-move-pwr">TACTICAL</span>`;
      return `
        <div class="tm-move-item">
          <div class="tm-move-top">
            <span class="tm-move-name">${escapeHtml(m.name)}</span>
            ${rightTag}
          </div>
          <span class="tm-move-desc">${escapeHtml(m.desc)}</span>
        </div>
      `;
    })
    .join('');

  return `
    <article class="tm-card rar-${escapeHtml(card.rarity)}">
      <div class="tm-card-head">
        <div class="tm-card-titles">
          <h3 class="tm-card-name">${escapeHtml(card.commonName)}</h3>
          <div class="tm-card-sci">${escapeHtml(card.scientificName)}</div>
        </div>
        <div class="tm-card-badges">
          ${renderElementBadge(card.element)}
          ${renderRarityBadge(card.rarity)}
        </div>
      </div>

      <div class="tm-card-media">
        <img src="${escapeHtml(card.photoDataUrl)}" alt="${escapeHtml(card.commonName)}">
        <span class="tm-level-chip">LV.${card.level}</span>
        ${inSquad ? '<span class="tm-squad-ribbon">SQUAD</span>' : ''}
        ${
          card.cvVerified
            ? '<span class="tm-verified-chip" title="Computer Vision Verified (+20% Battle XP)">✓ VERIFIED • +20% XP</span>'
            : ''
        }
        <span class="tm-dex-chip">#${String(card.taxonId).padStart(6, '0')}</span>
      </div>

      <div class="tm-stats-grid">
        ${statBar('HP', 'hp', stats.hp, 220)}
        ${statBar('ATK', 'atk', stats.atk, 160)}
        ${statBar('DEF', 'def', stats.def, 160)}
        ${statBar('SPD', 'spd', stats.spd, 160)}
      </div>

      <div class="stat-row">
        <div class="stat-row-head">
          <span class="stat-key">XP PROGRESS</span>
          <span class="stat-num">${card.xp || 0} / ${xpNext}</span>
        </div>
        <div class="stat-track">
          <div class="stat-fill hp" style="width:${xpPct}%"></div>
        </div>
      </div>

      <div class="tm-moves-list">${movesHtml}</div>

      <div class="tm-card-footer">
        <span class="tm-card-loc">${escapeHtml(card.locationLabel)} • ${formatCaptureDate(card.capturedAt)}</span>
        <span>OBS ${formatNumber(card.observationsCount)}</span>
      </div>
    </article>
  `;
}

/**
 * Compact trading card tile for the 2-column TerraDex Grid
 */
export function renderDexMiniCard(card, { inSquad = false } = {}) {
  const stats = computeStatsForLevel(card.baseStats, card.level);
  return `
    <button type="button" class="dex-mini-card rar-${escapeHtml(card.rarity)}" data-card-uid="${escapeHtml(card.uid)}">
      <div class="dex-mini-media">
        <img src="${escapeHtml(card.photoDataUrl)}" alt="${escapeHtml(card.commonName)}" loading="lazy">
        <span class="tm-level-chip">LV.${card.level}</span>
        ${inSquad ? '<span class="tm-squad-ribbon">SQUAD</span>' : ''}
        ${card.cvVerified ? '<span class="tm-verified-mini" title="CV Verified (+20% XP)">✓ CV</span>' : ''}
      </div>
      <div class="dex-mini-name">${escapeHtml(card.commonName)}</div>
      <div class="dex-mini-badges">
        ${renderElementBadge(card.element)}
        ${renderRarityBadge(card.rarity)}
      </div>
      <div class="dex-mini-stats">
        <div><span>HP</span><strong>${stats.hp}</strong></div>
        <div><span>ATK</span><strong>${stats.atk}</strong></div>
        <div><span>DEF</span><strong>${stats.def}</strong></div>
        <div><span>SPD</span><strong>${stats.spd}</strong></div>
      </div>
    </button>
  `;
}

/**
 * Render Elemental Type Effectiveness Matrix
 */
export function renderTypeChartHtml() {
  return `
    <div class="type-chart-list">
      ${ELEMENT_ORDER.map((el) => {
        const matchups = TYPE_CHART[el] || {};
        const strong = Object.entries(matchups)
          .filter(([, m]) => m > 1)
          .map(([t]) => t);
        const weak = Object.entries(matchups)
          .filter(([, m]) => m < 1)
          .map(([t]) => t);

        const parts = [];
        if (strong.length) {
          parts.push(`<span class="matchup-pill strong">1.5x ${strong.join(', ')}</span>`);
        }
        if (weak.length) {
          parts.push(`<span class="matchup-pill weak">0.75x ${weak.join(', ')}</span>`);
        }
        if (!parts.length) {
          parts.push(`<span class="matchup-pill neutral">1.0x Neutral</span>`);
        }

        return `
          <div class="type-chart-row">
            ${renderElementBadge(el)}
            <div class="type-chart-matchups">${parts.join('')}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/**
 * Render active battle combatant panel (Enemy or Player)
 */
export function renderCombatantHud(team, activeIdx, side) {
  const mon = team[activeIdx];
  const hpPct = Math.max(0, Math.min(100, Math.round((mon.currentHp / mon.maxHp) * 100)));
  const hpClass = hpPct <= 25 ? 'low' : hpPct <= 55 ? 'mid' : '';

  const pipsHtml = team
    .map((m, i) => {
      const cls = m.fainted ? 'fainted' : i === activeIdx ? 'active' : '';
      return `<span class="team-pip ${cls}" title="${escapeHtml(m.commonName)}"></span>`;
    })
    .join('');

  const modChips = [];
  for (const [k, label] of [
    ['atk', 'ATK'],
    ['def', 'DEF'],
    ['spd', 'SPD']
  ]) {
    const pct = Math.round(((mon.mods[k] || 1) - 1) * 100);
    if (pct > 0) modChips.push(`<span class="mod-chip">${label} +${pct}%</span>`);
    else if (pct < 0) modChips.push(`<span class="mod-chip down">${label} ${pct}%</span>`);
  }

  const prefix = side === 'enemy' ? (mon.isApexLeader ? 'APEX BOSS ' : 'WILD ') : '';

  return `
    <div class="combatant-row">
      <img
        class="combatant-avatar"
        src="${escapeHtml(mon.photoDataUrl || mon.fallbackArtUrl)}"
        alt="${escapeHtml(mon.commonName)}"
        onerror="this.onerror=null;this.src='${escapeHtml(mon.fallbackArtUrl)}';"
      >
      <div class="combatant-main">
        <div class="combatant-title-row">
          <span class="combatant-name">${prefix}${escapeHtml(mon.commonName)}</span>
          <div class="team-pips">${pipsHtml}</div>
        </div>
        <div class="combatant-sub-row">
          <div style="display:flex;gap:5px;align-items:center;">
            ${renderElementBadge(mon.element)}
            <span class="mono-tag">LV.${mon.level}</span>
            ${renderRarityBadge(mon.rarity)}
          </div>
        </div>
        <div class="hp-bar-wrap">
          <div class="hp-bar-head">
            <span class="stat-key">HP</span>
            <span class="stat-num">${mon.currentHp} / ${mon.maxHp}</span>
          </div>
          <div class="hp-track">
            <div class="hp-fill ${hpClass}" style="width:${hpPct}%"></div>
          </div>
        </div>
      </div>
    </div>
    ${modChips.length ? `<div class="mod-chips">${modChips.join('')}</div>` : ''}
  `;
}

/**
 * Render battle action deck buttons for active player TerraMon
 */
export function renderBattleActionDeck(state, { busy = false } = {}) {
  const player = state.playerTeam[state.playerActiveIdx];
  const enemy = state.enemyTeam[state.enemyActiveIdx];
  const strike = player.moves[0];
  const tactical = player.moves[1];
  const mult = getTypeMultiplier(strike.element, enemy.element);

  let effBadge = `<span class="eff-pill neutral">1.0x</span>`;
  if (mult > 1) effBadge = `<span class="eff-pill super">1.5x SUPER</span>`;
  else if (mult < 1) effBadge = `<span class="eff-pill resist">0.75x RESIST</span>`;

  const canSwitch = !busy && state.playerTeam.some((m, i) => !m.fainted && i !== state.playerActiveIdx);
  const disabledMoves = busy || state.phase !== 'active';

  return `
    <button type="button" class="move-btn" data-action="move" data-move-idx="0" ${disabledMoves ? 'disabled' : ''}>
      <div class="move-btn-top">
        <span class="move-btn-title">${escapeHtml(strike.name)}</span>
        ${effBadge}
      </div>
      <div class="move-btn-top">
        ${renderElementBadge(strike.element)}
        <span class="mono-micro">PWR ${strike.power}</span>
      </div>
      <span class="move-btn-sub">${escapeHtml(strike.desc)}</span>
    </button>

    <button type="button" class="move-btn" data-action="move" data-move-idx="1" ${disabledMoves ? 'disabled' : ''}>
      <div class="move-btn-top">
        <span class="move-btn-title">${escapeHtml(tactical.name)}</span>
        <span class="mono-tag">TACTICAL</span>
      </div>
      <span class="move-btn-sub">${escapeHtml(tactical.desc)}</span>
    </button>

    <button type="button" class="btn btn-secondary" data-action="toggle-switch" ${!canSwitch ? 'disabled' : ''}>
      Switch Squad
    </button>

    <button type="button" class="btn btn-ghost" data-action="retreat">
      Retreat
    </button>
  `;
}
