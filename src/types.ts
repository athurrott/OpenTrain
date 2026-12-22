export type TrainerMode = 'opening' | 'attack';

export interface OpeningConfig {
  id: string;
  name: string;
  subtitle: string;
  side: 'white' | 'black';
  repertoirePath: string;
  puzzlesPath: string;
}

export interface ChapterInfo {
  id: string;
  name: string;
  eco: string;
  opening: string;
  rootMovesUci: string[];
}

export interface RepertoireEdge {
  id: string; // `${fromFen}|${uci}`
  fromFen: string;
  toFen: string;
  san: string;
  uci: string;
  color: 'w' | 'b';
  comment: string;
  nag: string[];
  isTrap: boolean;
  onlyInTrap: boolean;
  chapterIds: string[];
  minPly: number;
  isMainline: boolean;
}

export interface NodePath {
  startFen: string;
  uci: string[];
  san: string[];
}

export interface RepertoireNode {
  fen: string; // normalized 4-field FEN
  turn: 'w' | 'b';
  minPly: number;
  edges: RepertoireEdge[];
  chapterIds: string[];
  // Shortest path from startpos (or initial FEN) to reach this FEN
  sampleStartFen: string;
  samplePathUci: string[];
  samplePathSan: string[];
  pathsByChapter: Record<string, NodePath>;
}

export interface RepertoireGraph {
  targetColor: 'w' | 'b';
  chapters: ChapterInfo[];
  nodes: Map<string, RepertoireNode>;
  targetCards: Map<string, RepertoireEdge>;
  // Maps normalized FEN -> Set of all target-side UCIs in the entire repertoire
  allTargetMovesByFen: Map<string, Set<string>>;
}

export type CardLearningState = 'new' | 'learning' | 'review' | 'relearning';

export interface SrsCardState {
  id: string;
  due_date: number; // epoch ms
  stability: number; // days
  difficulty: number; // 1..10
  reps: number;
  lapses: number;
  last_review: number | null;
  state: CardLearningState;
}

export type Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface AttackPuzzle {
  id: number;
  side?: 'white' | 'black';
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  date: string;
  source: string;
  opening_tabiya: string;
  motifs: string[];
  game_moves: string[];
  trigger_fen: string;
  solution_san: string[];
  solution_uci: string[];
  eval_swing: {
    before_cp: number | null;
    after_cp: number | null;
    after_mate: number | null;
    second_best_cp: number | null;
  };
}

export interface AppSettings {
  autoPlayLeading: boolean;
  leadingSpeedMs: number;
  includeTraps: boolean;
  showBreadcrumbs: boolean;
}

export interface AttackProgress {
  solvedIds: number[];
  missedIds: number[];
}

export interface BackupPayload {
  version: number;
  openingId?: string;
  exportedAt: string;
  srsCards: Record<string, SrsCardState>;
  attackProgress: AttackProgress;
  settings: AppSettings;
}
