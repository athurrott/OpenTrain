import { Chess } from 'chess.js';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Cpu,
  ShieldAlert,
} from 'lucide-react';
import type { Key } from 'chessground/types';
import { makeNullMoveFen, type EngineEval } from '../lib/stockfishWorker';

export interface ExploreHistoryEntry {
  fen: string;
  san: string;
  lastMove?: [Key, Key];
}

interface StockfishExplorePanelProps {
  exploreMode: boolean;
  onToggleExplore: () => void;
  showThreat: boolean;
  onToggleThreat: () => void;
  currentFen: string;
  history: ExploreHistoryEntry[];
  currentPly: number;
  onJumpToPly: (ply: number) => void;
  stockfishEval: EngineEval | null;
}

function formatScore(cp: number | null, mate: number | null): string {
  if (mate !== null) {
    return `${mate > 0 ? '+' : '-'}M${Math.abs(mate)}`;
  }
  if (cp === null) return '0.00';
  const pawns = cp / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function pvUciToSan(fen: string, pvUci: string[], maxMoves = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of pvUci.slice(0, maxMoves)) {
    try {
      const res = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4] || undefined,
      });
      if (!res) break;
      out.push(res.san);
    } catch {
      break;
    }
  }
  return out;
}

function formatThreatSan(fen: string, threatUci: string): string {
  try {
    const nullFen = makeNullMoveFen(fen);
    if (!nullFen || threatUci.length < 4) return threatUci;
    const chess = new Chess(nullFen);
    const res = chess.move({
      from: threatUci.slice(0, 2),
      to: threatUci.slice(2, 4),
      promotion: threatUci[4] || undefined,
    });
    return res ? res.san : threatUci;
  } catch {
    return threatUci;
  }
}

export function StockfishExplorePanel({
  exploreMode,
  onToggleExplore,
  showThreat,
  onToggleThreat,
  currentFen,
  history,
  currentPly,
  onJumpToPly,
  stockfishEval,
}: StockfishExplorePanelProps) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <button
          onClick={onToggleExplore}
          className={`flex-1 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition justify-center ${
            exploreMode
              ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
              : 'bg-[#0e1116] border-[#2a313c] text-slate-300 hover:border-slate-500'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          {exploreMode ? 'Exit Stockfish Explore' : 'Explore with Stockfish'}
        </button>

        {exploreMode && (
          <button
            onClick={onToggleThreat}
            title="Toggle opponent null-move threat arrow (red)"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
              showThreat
                ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                : 'bg-[#0e1116] border-[#2a313c] text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Show Threat
          </button>
        )}
      </div>

      {exploreMode && (
        <div className="bg-[#0e1116] border border-[#2a313c] rounded-lg p-2.5 flex flex-col gap-2">
          {/* Move History Navigation */}
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Explore History ({currentPly}/{Math.max(0, history.length - 1)})
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => onJumpToPly(0)}
                disabled={currentPly <= 0}
                title="Start (|<)"
                className="p-1 rounded bg-[#161b22] border border-[#2a313c] text-slate-300 hover:border-slate-500 disabled:opacity-30"
              >
                <ChevronsLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onJumpToPly(Math.max(0, currentPly - 1))}
                disabled={currentPly <= 0}
                title="Back (Left Arrow)"
                className="p-1 rounded bg-[#161b22] border border-[#2a313c] text-slate-300 hover:border-slate-500 disabled:opacity-30"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() =>
                  onJumpToPly(Math.min(history.length - 1, currentPly + 1))
                }
                disabled={currentPly >= history.length - 1}
                title="Forward (Right Arrow)"
                className="p-1 rounded bg-[#161b22] border border-[#2a313c] text-slate-300 hover:border-slate-500 disabled:opacity-30"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onJumpToPly(Math.max(0, history.length - 1))}
                disabled={currentPly >= history.length - 1}
                title="Latest (>|)"
                className="p-1 rounded bg-[#161b22] border border-[#2a313c] text-slate-300 hover:border-slate-500 disabled:opacity-30"
              >
                <ChevronsRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Clickable Move List */}
          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto text-xs font-mono">
            {history.map((entry, idx) => {
              const isWhite = idx % 2 === 1;
              const moveNum = Math.ceil(idx / 2);
              const label =
                idx === 0
                  ? 'Start'
                  : isWhite
                  ? `${moveNum}. ${entry.san}`
                  : entry.san;
              return (
                <button
                  key={`${idx}-${entry.san}`}
                  onClick={() => onJumpToPly(idx)}
                  className={`px-1.5 py-0.5 rounded transition ${
                    idx === currentPly
                      ? 'bg-amber-500/25 text-amber-200 font-semibold border border-amber-500/40'
                      : 'bg-[#161b22] text-slate-300 hover:bg-[#21262d]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Engine PV1 & PV2 */}
          {stockfishEval && stockfishEval.lines.length > 0 && (
            <div className="border-t border-[#2a313c] pt-2 flex flex-col gap-1 text-[11px] font-mono">
              {stockfishEval.lines.slice(0, 2).map((line) => {
                const sans = pvUciToSan(currentFen, line.pvUci, 6);
                return (
                  <div
                    key={line.multipv}
                    className="flex items-baseline gap-2 bg-[#161b22] rounded px-2 py-1"
                  >
                    <span
                      className={`font-bold shrink-0 ${
                        line.multipv === 1 ? 'text-emerald-400' : 'text-sky-400'
                      }`}
                    >
                      {formatScore(line.cp, line.mate)}
                    </span>
                    <span className="text-slate-500 shrink-0">d{line.depth}</span>
                    <span className="text-slate-200 truncate">
                      {sans.join(' ')}
                    </span>
                  </div>
                );
              })}
              {showThreat && stockfishEval.threatMove && (
                <div className="text-[11px] text-rose-300 flex items-center gap-1.5 px-1">
                  <span className="inline-block w-2 h-2 rounded-full bg-rose-500" />
                  <span>
                    Opponent threat (if passed):{' '}
                    <strong className="font-mono">
                      {formatThreatSan(currentFen, stockfishEval.threatMove)}
                    </strong>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
