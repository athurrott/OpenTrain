import {
  Lightbulb,
  Eye,
  Play,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Swords,
  Trophy,
  ArrowRight,
  Gauge,
} from 'lucide-react';
import type { AttackProgress, AttackPuzzle } from '../types';
import type { EngineEval } from '../lib/stockfishWorker';
import {
  StockfishExplorePanel,
  type ExploreHistoryEntry,
} from './StockfishExplorePanel';

export type ReplaySpeedOption = 800 | 550 | 250;
export type PuzzleQueueMode = 'all' | 'missed';

interface AttackPatternPanelProps {
  availableMotifs: string[];
  playerSide?: 'white' | 'black';
  baseFilteredPuzzles: AttackPuzzle[];
  filteredPuzzles: AttackPuzzle[];
  currentIndex: number;
  currentPuzzle: AttackPuzzle | null;
  hasNextPuzzle?: boolean;
  puzzleQueueMode: PuzzleQueueMode;
  onChangeQueueMode: (mode: PuzzleQueueMode) => void;
  puzzleTainted: boolean;
  selectedMotif: string;
  onSelectMotif: (m: string) => void;
  selectedTabiya: string;
  onSelectTabiya: (t: string) => void;
  tabiyas: string[];
  progress: AttackProgress;
  status: 'active' | 'completed';
  feedbackText: string;
  solutionStep: number;
  totalSolutionSteps: number;
  isAnimating: boolean;
  isReplyPending?: boolean;
  replaySpeedMs: ReplaySpeedOption;
  onChangeReplaySpeed: (ms: ReplaySpeedOption) => void;
  onReplayOpening: () => void;
  onSkipAnimation: () => void;
  onHint: () => void;
  onShowAnswer: () => void;
  onPrevPuzzle: () => void;
  onNextPuzzle: () => void;
  exploreMode: boolean;
  onToggleExplore: () => void;
  showThreat: boolean;
  onToggleThreat: () => void;
  exploreFen: string;
  exploreHistory: ExploreHistoryEntry[];
  explorePly: number;
  onJumpToPly: (ply: number) => void;
  stockfishEval: EngineEval | null;
}

function formatEvalSwing(sw: AttackPuzzle['eval_swing']): string {
  const before = sw.before_cp !== null ? `${(sw.before_cp / 100).toFixed(2)}` : '?';
  const after =
    sw.after_mate !== null
      ? `M${sw.after_mate}`
      : sw.after_cp !== null
      ? `+${(sw.after_cp / 100).toFixed(2)}`
      : '?';
  return `${before} → ${after}`;
}

export function AttackPatternPanel({
  availableMotifs,
  playerSide = 'white',
  baseFilteredPuzzles,
  filteredPuzzles,
  currentIndex,
  currentPuzzle,
  hasNextPuzzle = false,
  puzzleQueueMode,
  onChangeQueueMode,
  puzzleTainted,
  selectedMotif,
  onSelectMotif,
  selectedTabiya,
  onSelectTabiya,
  tabiyas,
  progress,
  status,
  feedbackText,
  solutionStep,
  totalSolutionSteps,
  isAnimating,
  isReplyPending = false,
  replaySpeedMs,
  onChangeReplaySpeed,
  onReplayOpening,
  onSkipAnimation,
  onHint,
  onShowAnswer,
  onPrevPuzzle,
  onNextPuzzle,
  exploreMode,
  onToggleExplore,
  showThreat,
  onToggleThreat,
  exploreFen,
  exploreHistory,
  explorePly,
  onJumpToPly,
  stockfishEval,
}: AttackPatternPanelProps) {
  const solvedInFilter = baseFilteredPuzzles.filter((p) =>
    progress.solvedIds.includes(p.id)
  ).length;
  const missedInFilter = baseFilteredPuzzles.filter((p) =>
    progress.missedIds.includes(p.id)
  ).length;
  const isCompleted = status === 'completed';

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Progress Summary (Puzzle & Missed are selectable) */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => onChangeQueueMode('all')}
          className={`rounded-lg p-2.5 text-center border transition ${
            puzzleQueueMode === 'all'
              ? 'bg-amber-500/15 border-amber-500/60 ring-1 ring-amber-500/40'
              : 'bg-[#161b22] border-[#2a313c] hover:border-slate-500'
          }`}
        >
          <div className="text-lg font-bold text-amber-400">
            {filteredPuzzles.length > 0 ? Math.min(currentIndex + 1, filteredPuzzles.length) : 0}/{filteredPuzzles.length}
          </div>
          <div className="text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            Puzzle
          </div>
        </button>
        <div className="bg-[#161b22] border border-[#2a313c] rounded-lg p-2.5 text-center">
          <div className="text-lg font-bold text-emerald-400">{solvedInFilter}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Solved</div>
        </div>
        <button
          type="button"
          onClick={() => onChangeQueueMode('missed')}
          className={`rounded-lg p-2.5 text-center border transition ${
            puzzleQueueMode === 'missed'
              ? 'bg-rose-500/15 border-rose-500/60 ring-1 ring-rose-500/40'
              : 'bg-[#161b22] border-[#2a313c] hover:border-slate-500'
          }`}
        >
          <div className="text-lg font-bold text-rose-400">{missedInFilter}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-300 font-semibold">
            Missed
          </div>
        </button>
      </div>

      {/* Filters */}
      <div className="bg-[#161b22] border border-[#2a313c] rounded-xl p-3 flex flex-col gap-2.5">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5">
            Attacking Motif
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['All Motifs', ...availableMotifs].map((m) => (
              <button
                key={m}
                onClick={() => onSelectMotif(m)}
                className={`text-xs px-2 py-1 rounded-md border transition ${
                  selectedMotif === m
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-medium'
                    : 'bg-[#0e1116] border-[#2a313c] text-slate-400 hover:text-slate-200'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">
            Opening Tabiya
          </span>
          <select
            value={selectedTabiya}
            onChange={(e) => onSelectTabiya(e.target.value)}
            className="w-full bg-[#0e1116] border border-[#2a313c] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-amber-500"
          >
            <option value="All Tabiyas">All Opening Tabiyas</option>
            {tabiyas.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Puzzle Status / Completion Banner */}
      {isCompleted ? (
        <div
          className={`rounded-xl border p-4 flex flex-col gap-3 ${
            puzzleTainted
              ? 'border-amber-500/50 bg-amber-950/30'
              : 'border-emerald-500/50 bg-emerald-950/35'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`inline-flex items-center gap-1.5 text-sm font-bold ${
                puzzleTainted ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              <Trophy
                className={`w-4 h-4 ${
                  puzzleTainted ? 'text-amber-400' : 'text-emerald-400'
                }`}
              />
              {puzzleTainted ? 'Completed (Marked Missed)' : 'Puzzle Solved!'}
            </span>
            <span
              className={`text-xs font-mono ${
                puzzleTainted ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {totalSolutionSteps}/{totalSolutionSteps}
            </span>
          </div>
          <p className="text-xs text-slate-200 leading-snug">{feedbackText}</p>
          <button
            onClick={onNextPuzzle}
            disabled={!hasNextPuzzle}
            className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-slate-950 font-bold text-xs transition shadow-lg disabled:opacity-40 ${
              puzzleTainted
                ? 'bg-amber-400 hover:bg-amber-300'
                : 'bg-emerald-500 hover:bg-emerald-400'
            }`}
          >
            <span>Next Drill</span>
            <ArrowRight className="w-4 h-4" />
            <span className="text-[10px] font-mono opacity-75">(Space / Enter)</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border p-4 flex flex-col gap-2 bg-[#161b22] border-[#2a313c]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <Swords className="w-4 h-4" />
              <span>Find {playerSide === 'black' ? "Black's" : "White's"} Winning Attack</span>
            </span>
            <span className="text-xs font-mono text-slate-400">
              Move {Math.min(solutionStep + 1, totalSolutionSteps)}/{totalSolutionSteps}
            </span>
          </div>
          <p className="text-sm text-slate-200 leading-snug">{feedbackText}</p>
        </div>
      )}

      {/* Replay Speed Control + Action Buttons */}
      <div className="bg-[#161b22] border border-[#2a313c] rounded-xl p-2.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <Gauge className="w-3.5 h-3.5 text-amber-400" />
          Replay Speed
        </span>
        <div className="flex items-center gap-1">
          {(
            [
              { label: 'Slow', ms: 800 },
              { label: 'Normal', ms: 550 },
              { label: 'Fast', ms: 250 },
            ] as const
          ).map((opt) => (
            <button
              key={opt.ms}
              onClick={() => onChangeReplaySpeed(opt.ms)}
              className={`px-2 py-1 rounded text-[11px] font-medium border transition ${
                replaySpeedMs === opt.ms
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                  : 'bg-[#0e1116] border-[#2a313c] text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label} ({opt.ms}ms)
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {isAnimating ? (
          <button
            onClick={onSkipAnimation}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-xs font-medium text-amber-200 transition col-span-2"
          >
            <SkipForward className="w-3.5 h-3.5" />
            Skip to Trigger
          </button>
        ) : (
          <>
            <button
              onClick={onReplayOpening}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 transition"
            >
              <Play className="w-3.5 h-3.5 text-emerald-400" />
              Replay Opening
            </button>
            <button
              onClick={onHint}
              disabled={isCompleted || isReplyPending || solutionStep % 2 === 1}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 disabled:opacity-40 transition"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
              Hint
            </button>
          </>
        )}
        <button
          onClick={onShowAnswer}
          disabled={isAnimating || isReplyPending || isCompleted || solutionStep % 2 === 1}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 disabled:opacity-40 transition"
        >
          <Eye className="w-3.5 h-3.5 text-sky-400" />
          Show Answer
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={onPrevPuzzle}
            disabled={filteredPuzzles.length <= 1}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 disabled:opacity-40 transition"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev
          </button>
          <button
            onClick={onNextPuzzle}
            disabled={!hasNextPuzzle}
            className="flex items-center justify-center gap-1 px-2 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-xs font-medium text-amber-200 disabled:opacity-40 transition"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Metadata & Stockfish Exploration */}
      {currentPuzzle && (
        <div className="mt-auto bg-[#161b22] border border-[#2a313c] rounded-xl p-3.5 flex flex-col gap-2.5 text-xs">
          {isCompleted ? (
            <>
              <div className="flex items-center justify-between text-slate-200 font-medium">
                <span>
                  {currentPuzzle.white} ({currentPuzzle.whiteElo ?? '?'}) vs{' '}
                  {currentPuzzle.black} ({currentPuzzle.blackElo ?? '?'})
                </span>
                <span className="text-slate-400 font-mono">
                  {currentPuzzle.date.slice(0, 4)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>{currentPuzzle.opening_tabiya}</span>
                <span className="font-mono text-emerald-400 font-semibold">
                  Eval: {formatEvalSwing(currentPuzzle.eval_swing)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(currentPuzzle.motifs.length > 0
                  ? currentPuzzle.motifs
                  : ['Tactical-Blow']
                ).map((m) => (
                  <span
                    key={m}
                    className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px]"
                  >
                    {m}
                  </span>
                ))}
              </div>
              <div className="text-[11px] font-mono text-slate-300 bg-black/30 rounded px-2.5 py-1.5">
                Solution: {currentPuzzle.solution_san.join(' ')}
              </div>
            </>
          ) : (
            <div className="text-slate-400 flex items-center justify-between">
              <span>{currentPuzzle.opening_tabiya}</span>
              <span className="font-mono text-slate-500">{currentPuzzle.source}</span>
            </div>
          )}

          <StockfishExplorePanel
            exploreMode={exploreMode}
            onToggleExplore={onToggleExplore}
            showThreat={showThreat}
            onToggleThreat={onToggleThreat}
            currentFen={exploreFen}
            history={exploreHistory}
            currentPly={explorePly}
            onJumpToPly={onJumpToPly}
            stockfishEval={stockfishEval}
          />
        </div>
      )}
    </div>
  );
}
