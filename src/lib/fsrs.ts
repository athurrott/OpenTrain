import { Chess } from 'chess.js';
import { getPathForNode, normalizeFen } from './pgnGraph';
import type {
  AppSettings,
  AttackProgress,
  BackupPayload,
  Rating,
  RepertoireEdge,
  RepertoireGraph,
  RepertoireNode,
  SrsCardState,
} from '../types';

const SRS_KEY = 'morra_trainer_srs_v1';
const ATTACK_KEY = 'morra_trainer_attack_v1';
const SETTINGS_KEY = 'morra_trainer_settings_v1';
const OPENING_KEY = 'opentrain_selected_opening_v1';

function srsKeyFor(openingId: string): string {
  return `${SRS_KEY}_${openingId}`;
}

function attackKeyFor(openingId: string): string {
  return `${ATTACK_KEY}_${openingId}`;
}

export function loadSelectedOpeningId(): string {
  try {
    return localStorage.getItem(OPENING_KEY) || 'smith-morra';
  } catch {
    return 'smith-morra';
  }
}

export function saveSelectedOpeningId(openingId: string): void {
  localStorage.setItem(OPENING_KEY, openingId);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

export const DEFAULT_SETTINGS: AppSettings = {
  autoPlayLeading: true,
  leadingSpeedMs: 200,
  includeTraps: true,
  showBreadcrumbs: true,
};

export function createNewCard(id: string, now = Date.now()): SrsCardState {
  return {
    id,
    due_date: now,
    stability: 0.4,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    last_review: null,
    state: 'new',
  };
}

/**
 * Simplified FSRS-4.5 scheduler for chess repertoire cards.
 * Rating: 1=Again, 2=Hard, 3=Good, 4=Easy
 */
export function reviewCard(
  prev: SrsCardState,
  rating: Rating,
  now = Date.now()
): SrsCardState {
  const card = { ...prev };
  const elapsedDays =
    card.last_review !== null ? Math.max(0, (now - card.last_review) / DAY_MS) : 0;

  // Update difficulty (clamped 1..10)
  const diffDelta = -0.6 * (rating - 3);
  card.difficulty = Math.min(10, Math.max(1, card.difficulty + diffDelta));

  if (rating === 1) {
    // Again: reset short-term stability, increment lapses, re-queue in 1 minute
    card.lapses += card.reps > 0 ? 1 : 0;
    card.stability = Math.max(0.2, card.stability * 0.4);
    card.state = card.reps === 0 ? 'learning' : 'relearning';
    card.due_date = now + MIN_MS;
    card.last_review = now;
    return card;
  }

  card.reps += 1;

  if (card.state === 'new' || card.reps === 1) {
    const initStability: Record<number, number> = {
      2: 0.6, // Hard
      3: 1.5, // Good
      4: 4.0, // Easy
    };
    card.stability = initStability[rating];
  } else {
    // Retrievability R = exp(-elapsed / (9 * S))
    const r = Math.exp(-elapsedDays / Math.max(0.5, 9 * card.stability));
    const hardPenalty = rating === 2 ? 0.75 : 1.0;
    const easyBonus = rating === 4 ? 1.35 : 1.0;
    const factor =
      1 +
      (11 - card.difficulty) *
        0.18 *
        Math.pow(Math.max(0.2, card.stability), -0.2) *
        (Math.exp(1 - r) - 0.5) *
        hardPenalty *
        easyBonus;
    card.stability = Math.min(365, Math.max(0.5, card.stability * Math.max(1.1, factor)));
  }

  card.state = 'review';
  const intervalDays =
    rating === 2
      ? Math.max(0.5, card.stability * 0.8)
      : rating === 4
      ? card.stability * 1.3
      : card.stability;
  card.due_date = now + Math.round(intervalDays * DAY_MS);
  card.last_review = now;
  return card;
}

export function loadSrsCards(openingId = 'smith-morra'): Record<string, SrsCardState> {
  try {
    const raw =
      localStorage.getItem(srsKeyFor(openingId)) ??
      (openingId === 'smith-morra' ? localStorage.getItem(SRS_KEY) : null);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveSrsCards(cards: Record<string, SrsCardState>, openingId = 'smith-morra'): void {
  localStorage.setItem(srsKeyFor(openingId), JSON.stringify(cards));
}

export function loadAttackProgress(openingId = 'smith-morra'): AttackProgress {
  try {
    const raw =
      localStorage.getItem(attackKeyFor(openingId)) ??
      (openingId === 'smith-morra' ? localStorage.getItem(ATTACK_KEY) : null);
    if (!raw) return { solvedIds: [], missedIds: [] };
    const parsed = JSON.parse(raw);
    return {
      solvedIds: Array.isArray(parsed.solvedIds) ? parsed.solvedIds : [],
      missedIds: Array.isArray(parsed.missedIds) ? parsed.missedIds : [],
    };
  } catch {
    return { solvedIds: [], missedIds: [] };
  }
}

export function saveAttackProgress(progress: AttackProgress, openingId = 'smith-morra'): void {
  localStorage.setItem(attackKeyFor(openingId), JSON.stringify(progress));
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function exportBackup(openingId = 'smith-morra'): BackupPayload {
  return {
    version: 1,
    openingId,
    exportedAt: new Date().toISOString(),
    srsCards: loadSrsCards(openingId),
    attackProgress: loadAttackProgress(openingId),
    settings: loadSettings(),
  };
}

export function importBackup(payload: BackupPayload, openingId = 'smith-morra'): void {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid backup JSON');
  }
  const targetOpening = payload.openingId || openingId;
  if (payload.srsCards) saveSrsCards(payload.srsCards, targetOpening);
  if (payload.attackProgress) saveAttackProgress(payload.attackProgress, targetOpening);
  if (payload.settings) saveSettings({ ...DEFAULT_SETTINGS, ...payload.settings });
}

export function edgeMatchesChapters(
  edge: RepertoireEdge,
  activeChapterIds: string[]
): boolean {
  if (activeChapterIds.length === 0) return true;
  return edge.chapterIds.some((id) => activeChapterIds.includes(id));
}

export function getSessionStats(
  graph: RepertoireGraph,
  cards: Record<string, SrsCardState>,
  activeChapterIds: string[],
  includeTraps = true,
  now = Date.now()
) {
  let newCount = 0;
  let learningCount = 0;
  let dueCount = 0;
  let totalCount = 0;

  for (const edge of graph.targetCards.values()) {
    if (!edgeMatchesChapters(edge, activeChapterIds)) continue;
    if (!includeTraps && (edge.isTrap || edge.onlyInTrap)) continue;
    totalCount += 1;
    const c = cards[edge.id];
    if (!c || c.state === 'new') {
      newCount += 1;
    } else if (c.state === 'learning' || c.state === 'relearning') {
      learningCount += 1;
      if (c.due_date <= now) dueCount += 1;
    } else if (c.due_date <= now) {
      dueCount += 1;
    }
  }

  return { newCount, learningCount, dueCount, totalCount };
}

export function isCardDueOrNew(
  cards: Record<string, SrsCardState>,
  edgeId: string,
  now = Date.now()
): boolean {
  const c = cards[edgeId];
  return !c || c.state === 'new' || c.due_date <= now;
}

function isParentLearned(
  graph: RepertoireGraph,
  cards: Record<string, SrsCardState>,
  edge: RepertoireEdge,
  activeChapterIds: string[]
): boolean {
  if (edge.minPly <= 4) return true;
  const node = graph.nodes.get(edge.fromFen);
  if (!node) return true;

  const relevantChapters =
    activeChapterIds.length > 0
      ? activeChapterIds.filter((id) => edge.chapterIds.includes(id))
      : edge.chapterIds;
  const path = getPathForNode(node, relevantChapters);
  if (path.uci.length === 0) return true;

  const chess = new Chess(path.startFen);
  for (const u of path.uci) {
    if (chess.turn() === graph.targetColor) {
      const ancestorId = `${normalizeFen(chess.fen())}|${u}`;
      if (graph.targetCards.has(ancestorId)) {
        const c = cards[ancestorId];
        if (!c || c.reps === 0) {
          return false;
        }
      }
    }
    try {
      const res = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4] || undefined,
      });
      if (!res) break;
    } catch {
      break;
    }
  }
  return true;
}

export function selectNextCard(
  graph: RepertoireGraph,
  cards: Record<string, SrsCardState>,
  activeChapterIds: string[],
  includeTraps: boolean,
  againQueue: string[],
  now = Date.now()
): RepertoireEdge | null {
  // 1. Check in-session Again queue first
  for (const id of againQueue) {
    const edge = graph.targetCards.get(id);
    if (!edge || !edgeMatchesChapters(edge, activeChapterIds)) continue;
    if (!includeTraps && (edge.isTrap || edge.onlyInTrap)) continue;
    return edge;
  }

  const dueCandidates: { edge: RepertoireEdge; card: SrsCardState }[] = [];
  const newCandidates: RepertoireEdge[] = [];

  for (const edge of graph.targetCards.values()) {
    if (!edgeMatchesChapters(edge, activeChapterIds)) continue;
    // If includeTraps is false, skip cards that are traps or only reachable inside trap subtrees
    if (!includeTraps && (edge.isTrap || edge.onlyInTrap)) continue;

    const c = cards[edge.id];
    if (!c || c.state === 'new') {
      newCandidates.push(edge);
    } else if (c.due_date <= now) {
      dueCandidates.push({ edge, card: c });
    }
  }

  if (dueCandidates.length > 0) {
    dueCandidates.sort((a, b) => {
      // Learning/relearning first, then most overdue
      const aLearn = a.card.state === 'learning' || a.card.state === 'relearning' ? 0 : 1;
      const bLearn = b.card.state === 'learning' || b.card.state === 'relearning' ? 0 : 1;
      if (aLearn !== bLearn) return aLearn - bLearn;
      return a.card.due_date - b.card.due_date;
    });
    return dueCandidates[0].edge;
  }

  if (newCandidates.length > 0) {
    // Gate deeper plies until shallow ancestor nodes on the path are learned
    const unlocked = newCandidates.filter((e) =>
      isParentLearned(graph, cards, e, activeChapterIds)
    );
    const pool = unlocked.length > 0 ? unlocked : newCandidates;
    pool.sort((a, b) => {
      if (a.minPly !== b.minPly) return a.minPly - b.minPly;
      return (b.isMainline ? 1 : 0) - (a.isMainline ? 1 : 0);
    });
    return pool[0];
  }

  return null;
}

/**
 * Count overdue or new White cards reachable from a given node within active chapters.
 */
function countPendingInSubtree(
  graph: RepertoireGraph,
  cards: Record<string, SrsCardState>,
  startFen: string,
  activeChapterIds: string[],
  now: number
): number {
  const visited = new Set<string>();
  const queue = [startFen];
  let score = 0;

  while (queue.length > 0 && visited.size < 40) {
    const fen = queue.shift()!;
    if (visited.has(fen)) continue;
    visited.add(fen);
    const node = graph.nodes.get(fen);
    if (!node) continue;

    for (const edge of node.edges) {
      if (!edgeMatchesChapters(edge, activeChapterIds)) continue;
      if (edge.color === graph.targetColor) {
        const c = cards[edge.id];
        if (!c || c.state === 'new' || c.due_date <= now) {
          score += c && c.due_date <= now ? 2 : 1;
        }
      }
      if (!visited.has(edge.toFen)) {
        queue.push(edge.toFen);
      }
    }
  }
  return score;
}

/**
 * Weight Black's branching choices toward branches with the most overdue/new White cards,
 * while periodically testing ? / ?? trap sidelines.
 */
export function pickOpponentBranch(
  graph: RepertoireGraph,
  cards: Record<string, SrsCardState>,
  opponentNode: RepertoireNode,
  activeChapterIds: string[],
  includeTraps: boolean,
  now = Date.now()
): RepertoireEdge | null {
  const oppColor: 'w' | 'b' = graph.targetColor === 'w' ? 'b' : 'w';
  const candidates = opponentNode.edges.filter((e) => {
    if (e.color !== oppColor) return false;
    if (!edgeMatchesChapters(e, activeChapterIds)) return false;
    if (!includeTraps && e.isTrap) return false;
    return true;
  });

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const weights = candidates.map((edge) => {
    const pending = countPendingInSubtree(graph, cards, edge.toFen, activeChapterIds, now);
    const trapBonus = edge.isTrap ? 2.5 : 0;
    const mainlineBonus = edge.isMainline ? 1.0 : 0.4;
    return Math.max(0.2, pending + trapBonus + mainlineBonus);
  });

  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[0];
}
