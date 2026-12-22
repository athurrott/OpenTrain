import {
  Lightbulb,
  Eye,
  SkipForward,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Info,
  ArrowRight,
} from 'lucide-react';
import type { AppSettings, ChapterInfo, Rating, SrsCardState } from '../types';
import type { EngineEval } from '../lib/stockfishWorker';
import {
  StockfishExplorePanel,
  type ExploreHistoryEntry,
} from './StockfishExplorePanel';

export type DrillFeedback =
  | { type: 'prompt'; text: string; comment?: string }
  | { type: 'correct'; text: string; comment?: string }
  | { type: 'alternative'; text: string }
  | { type: 'mistake'; text: string; comment?: string }
  | { type: 'complete'; text: string; comment?: string };

interface OpeningSrsPanelProps {
  chapters: ChapterInfo[];
  playerSide?: 'white' | 'black';
  activeChapterIds: string[];
  onToggleChapter: (id: string) => void;
  onSelectAllChapters: () => void;
  stats: { newCount: number; learningCount: number; dueCount: number; totalCount: number };
  currentCardState: SrsCardState | null;
  drillStatus: 'active' | 'completed';
  feedback: DrillFeedback;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onHint: () => void;
  onShowAnswer: () => void;
  onNextDrill: () => void;
  onRateCard: (rating: Rating) => void;
  canRate: boolean;
  isAnimating: boolean;
  isReplyPending?: boolean;
  onSkipAnimation: () => void;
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

function renderCardBadge(card: SrsCardState | null) {
  if (!card || card.state === 'new') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/40">
        New Card
      </span>
    );
  }
  if (card.state === 'learning') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40">
        Learning · {card.reps} {card.reps === 1 ? 'rep' : 'reps'}
      </span>
    );
  }
  if (card.state === 'relearning') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/40">
        Relearning · {card.lapses} {card.lapses === 1 ? 'lapse' : 'lapses'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
      Review · {card.reps} {card.reps === 1 ? 'rep' : 'reps'} · {card.stability.toFixed(1)}d
    </span>
  );
}

export function OpeningSrsPanel({
  chapters,
  playerSide = 'white',
  activeChapterIds,
  onToggleChapter,
  onSelectAllChapters,
  stats,
  currentCardState,
  drillStatus,
  feedback,
  settings,
  onUpdateSettings,
  onHint,
  onShowAnswer,
  onNextDrill,
  onRateCard,
  canRate,
  isAnimating,
  isReplyPending = false,
  onSkipAnimation,
  exploreMode,
  onToggleExplore,
  showThreat,
  onToggleThreat,
  exploreFen,
  exploreHistory,
  explorePly,
  onJumpToPly,
  stockfishEval,
}: OpeningSrsPanelProps) {
  const isAll = activeChapterIds.length === 0;
  const isCompleted = drillStatus === 'completed';

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Stats Bar */}
      <div className="grid grid-cols-4 gap-2">
        <div className="bg-[#161b22] border border-[#2a313c] rounded-lg p-2.5 text-center">
          <div className="text-lg font-bold text-sky-400">{stats.newCount}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">New</div>
        </div>
        <div className="bg-[#161b22] border border-[#2a313c] rounded-lg p-2.5 text-center">
          <div className="text-lg font-bold text-amber-400">{stats.learningCount}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Learning</div>
        </div>
        <div className="bg-[#161b22] border border-[#2a313c] rounded-lg p-2.5 text-center">
          <div className="text-lg font-bold text-emerald-400">{stats.dueCount}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Due</div>
        </div>
        <div className="bg-[#161b22] border border-[#2a313c] rounded-lg p-2.5 text-center">
          <div className="text-lg font-bold text-slate-200">{stats.totalCount}</div>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Cards</div>
        </div>
      </div>

      {/* Chapter Filter */}
      <div className="bg-[#161b22] border border-[#2a313c] rounded-xl p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Repertoire Chapters ({isAll ? `All ${chapters.length}` : activeChapterIds.length})
          </span>
          <button
            onClick={onSelectAllChapters}
            className={`text-xs px-2 py-0.5 rounded transition ${
              isAll
                ? 'bg-amber-500/20 text-amber-300 font-medium'
                : 'text-slate-400 hover:text-slate-200 bg-[#21262d]'
            }`}
          >
            All Chapters
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
          {chapters.map((ch) => {
            const active = activeChapterIds.includes(ch.id);
            return (
              <button
                key={ch.id}
                onClick={() => onToggleChapter(ch.id)}
                className={`text-xs px-2 py-1 rounded-md border transition text-left ${
                  active
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-200 font-medium'
                    : 'bg-[#0e1116] border-[#2a313c] text-slate-400 hover:border-slate-500 hover:text-slate-200'
                }`}
              >
                {ch.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Completion Banner or Coaching Feedback Card */}
      {isCompleted ? (
        <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/35 p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <div className="text-sm font-bold text-emerald-300">
                  Line Complete — Saved to SRS
                </div>
                <p className="text-xs text-slate-200 leading-snug">{feedback.text}</p>
              </div>
            </div>
            {renderCardBadge(currentCardState)}
          </div>
          {'comment' in feedback && feedback.comment && (
            <p className="text-xs text-slate-300 bg-black/25 rounded-lg px-3 py-2 border border-white/5 leading-relaxed">
              {feedback.comment}
            </p>
          )}
          <button
            onClick={onNextDrill}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg"
          >
            <span>Next Drill</span>
            <ArrowRight className="w-4 h-4" />
            <span className="text-[10px] font-mono opacity-75">(Space / Enter)</span>
          </button>
        </div>
      ) : (
        <div
          className={`rounded-xl border p-4 flex flex-col gap-2 transition ${
            feedback.type === 'mistake'
              ? 'bg-rose-950/30 border-rose-500/40'
              : feedback.type === 'alternative'
              ? 'bg-sky-950/30 border-sky-500/40'
              : feedback.type === 'correct'
              ? 'bg-emerald-950/30 border-emerald-500/40'
              : 'bg-[#161b22] border-[#2a313c]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
              Active Card
            </span>
            {renderCardBadge(currentCardState)}
          </div>
          <div className="flex items-start gap-2.5">
            {feedback.type === 'mistake' ? (
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            ) : feedback.type === 'alternative' ? (
              <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            ) : feedback.type === 'correct' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-slate-100 leading-snug">
                {feedback.text}
              </p>
              {'comment' in feedback && feedback.comment && (
                <p className="text-xs text-slate-300 bg-black/25 rounded-lg px-3 py-2 border border-white/5 leading-relaxed">
                  {feedback.comment}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Action Controls */}
      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={onHint}
          disabled={isAnimating || isReplyPending || isCompleted}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 disabled:opacity-40 transition"
        >
          <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
          Hint
        </button>
        <button
          onClick={onShowAnswer}
          disabled={isAnimating || isReplyPending || isCompleted}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 disabled:opacity-40 transition"
        >
          <Eye className="w-3.5 h-3.5 text-sky-400" />
          Show Answer
        </button>
        {isAnimating ? (
          <button
            onClick={onSkipAnimation}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-xs font-medium text-amber-200 transition"
          >
            <SkipForward className="w-3.5 h-3.5" />
            Jump
          </button>
        ) : (
          <button
            onClick={onNextDrill}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs font-medium text-slate-200 transition"
          >
            <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
            Next Line
          </button>
        )}
      </div>

      {/* FSRS Rating Buttons when line/card is ready to rate */}
      {canRate && (
        <div className="bg-[#161b22] border border-[#2a313c] rounded-xl p-3 flex flex-col gap-2">
          <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Override FSRS Recall Rating
          </span>
          <div className="grid grid-cols-4 gap-2">
            <button
              onClick={() => onRateCard(1)}
              className="py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-semibold text-rose-300 transition"
            >
              Again
            </button>
            <button
              onClick={() => onRateCard(2)}
              className="py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-semibold text-amber-300 transition"
            >
              Hard
            </button>
            <button
              onClick={() => onRateCard(3)}
              className="py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-semibold text-emerald-300 transition"
            >
              Good
            </button>
            <button
              onClick={() => onRateCard(4)}
              className="py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-xs font-semibold text-sky-300 transition"
            >
              Easy
            </button>
          </div>
        </div>
      )}

      {/* Drill Options & Stockfish Explore */}
      <div className="mt-auto bg-[#161b22] border border-[#2a313c] rounded-xl p-3 flex flex-col gap-2.5 text-xs">
        <label className="flex items-center justify-between cursor-pointer text-slate-300">
          <span>Animate leading moves (~200ms/ply)</span>
          <input
            type="checkbox"
            checked={settings.autoPlayLeading}
            onChange={(e) => onUpdateSettings({ autoPlayLeading: e.target.checked })}
            className="accent-amber-500 w-4 h-4"
          />
        </label>
        <label className="flex items-center justify-between cursor-pointer text-slate-300">
          <span>Test {playerSide === 'black' ? 'White' : 'Black'} trap sidelines (? / ??)</span>
          <input
            type="checkbox"
            checked={settings.includeTraps}
            onChange={(e) => onUpdateSettings({ includeTraps: e.target.checked })}
            className="accent-amber-500 w-4 h-4"
          />
        </label>
        <div className="pt-2 border-t border-[#2a313c]">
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
      </div>
    </div>
  );
}
