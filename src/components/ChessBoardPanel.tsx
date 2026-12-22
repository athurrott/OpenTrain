import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { Chess, type Square } from 'chess.js';
import type { EngineEval } from '../lib/stockfishWorker';

export interface BreadcrumbMove {
  san: string;
  ply: number; // 1-indexed ply
}

interface ChessBoardPanelProps {
  fen: string;
  boardRevision?: number;
  orientation?: 'white' | 'black';
  movableColor?: 'white' | 'black' | 'both' | 'none';
  lastMove?: [Key, Key];
  shapes?: DrawShape[];
  breadcrumbs?: BreadcrumbMove[];
  showBreadcrumbs?: boolean;
  onUserMove: (from: string, to: string, promotion?: string) => void;
  stockfishEval?: EngineEval | null;
  showEvalBar?: boolean;
}

function getDests(fen: string): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  const chess = new Chess(fen);
  for (const m of chess.moves({ verbose: true })) {
    const from = m.from as Key;
    const to = m.to as Key;
    const arr = dests.get(from);
    if (arr) {
      if (!arr.includes(to)) arr.push(to);
    } else {
      dests.set(from, [to]);
    }
  }
  return dests;
}

function isPromotionMove(fen: string, from: string, to: string): boolean {
  const chess = new Chess(fen);
  const piece = chess.get(from as Square);
  if (!piece || piece.type !== 'p') return false;
  return (piece.color === 'w' && to[1] === '8') || (piece.color === 'b' && to[1] === '1');
}

function formatEvalBar(ev: EngineEval | null | undefined): { pct: number; label: string } {
  if (!ev) return { pct: 50, label: '0.0' };
  if (ev.mate !== null) {
    return {
      pct: ev.mate > 0 ? 100 : 0,
      label: `M${Math.abs(ev.mate)}`,
    };
  }
  const cp = ev.cp ?? 0;
  // Sigmoid-like mapping for visual eval bar
  const pawns = cp / 100;
  const pct = Math.min(96, Math.max(4, 50 + (50 * (2 / (1 + Math.exp(-0.4 * pawns)) - 1))));
  const sign = pawns > 0 ? '+' : '';
  return { pct, label: `${sign}${pawns.toFixed(1)}` };
}

export function ChessBoardPanel({
  fen,
  boardRevision = 0,
  orientation = 'white',
  movableColor = 'white',
  lastMove,
  shapes = [],
  breadcrumbs = [],
  showBreadcrumbs = true,
  onUserMove,
  stockfishEval,
  showEvalBar = false,
}: ChessBoardPanelProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<Api | null>(null);
  const onUserMoveRef = useRef(onUserMove);
  onUserMoveRef.current = onUserMove;

  const fenRef = useRef(fen);
  fenRef.current = fen;

  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string } | null>(null);
  const [crumbsExpanded, setCrumbsExpanded] = useState(false);
  const crumbsScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPendingPromo(null);
  }, [fen, boardRevision]);

  useEffect(() => {
    if (!crumbsExpanded && crumbsScrollRef.current) {
      crumbsScrollRef.current.scrollLeft = crumbsScrollRef.current.scrollWidth;
    }
  }, [breadcrumbs, crumbsExpanded]);

  useEffect(() => {
    if (!boardRef.current) return;
    const isLocked = movableColor === 'none';
    const api = Chessground(boardRef.current, {
      fen,
      orientation,
      viewOnly: false,
      coordinates: true,
      highlight: {
        lastMove: true,
        check: true,
      },
      animation: {
        enabled: true,
        duration: 180,
      },
      movable: {
        free: false,
        color: isLocked ? undefined : movableColor,
        dests: isLocked ? new Map() : getDests(fen),
        showDests: true,
        events: {
          after: (orig, dest) => {
            if (isPromotionMove(fenRef.current, orig, dest)) {
              setPendingPromo({ from: orig, to: dest });
            } else {
              onUserMoveRef.current(orig, dest);
            }
          },
        },
      },
      drawable: {
        enabled: true,
        visible: true,
        autoShapes: shapes,
      },
    });
    cgRef.current = api;
    const ro = new ResizeObserver(() => {
      api.redrawAll();
    });
    ro.observe(boardRef.current);
    return () => {
      ro.disconnect();
      api.destroy();
      cgRef.current = null;
    };
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      cgRef.current?.redrawAll();
    });
    return () => cancelAnimationFrame(id);
  }, [showEvalBar]);

  useEffect(() => {
    const api = cgRef.current;
    if (!api) return;
    const chess = new Chess(fen);
    const turnColor = chess.turn() === 'w' ? 'white' : 'black';
    const isLocked = movableColor === 'none';
    api.set({
      fen,
      orientation,
      viewOnly: false,
      turnColor,
      lastMove,
      check: chess.inCheck() ? turnColor : false,
      movable: {
        free: false,
        color: isLocked ? undefined : movableColor,
        dests: isLocked ? new Map() : getDests(fen),
      },
    });
    api.setAutoShapes(shapes);
  }, [fen, boardRevision, orientation, movableColor, lastMove, shapes]);

  const evalInfo = formatEvalBar(stockfishEval);

  return (
    <div className="flex flex-col gap-2.5 w-full">
      {showBreadcrumbs && (
        <div className="relative h-[38px] w-full max-w-[660px] z-20">
          <div
            className={`bg-[#161b22] border border-[#2a313c] rounded-lg px-3 text-xs font-mono text-slate-300 flex items-start gap-2 transition-shadow ${
              crumbsExpanded
                ? 'absolute inset-x-0 top-0 py-2 shadow-2xl border-amber-500/40 max-h-44 overflow-y-auto'
                : 'h-[38px] items-center overflow-hidden'
            }`}
          >
            <div
              ref={crumbsScrollRef}
              className={`flex-1 flex gap-x-1.5 gap-y-1 ${
                crumbsExpanded
                  ? 'flex-wrap items-center'
                  : 'items-center whitespace-nowrap overflow-x-auto'
              }`}
            >
              {breadcrumbs.length === 0 ? (
                <span className="text-slate-500 italic">Starting position</span>
              ) : (
                breadcrumbs.map((b, i) => {
                  const isWhite = b.ply % 2 === 1;
                  const moveNum = Math.ceil(b.ply / 2);
                  const isLast = i === breadcrumbs.length - 1;
                  return (
                    <span key={`${b.ply}-${b.san}`} className="inline-flex items-center gap-1 shrink-0">
                      {isWhite && <span className="text-slate-500">{moveNum}.</span>}
                      <span
                        className={
                          isLast
                            ? 'px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold'
                            : 'text-slate-300'
                        }
                      >
                        {b.san}
                      </span>
                    </span>
                  );
                })
              )}
            </div>
            {breadcrumbs.length > 0 && (
              <button
                type="button"
                onClick={() => setCrumbsExpanded((v) => !v)}
                title={crumbsExpanded ? 'Collapse move line' : 'Show full move line'}
                className="p-1 rounded bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-slate-300 shrink-0"
              >
                {crumbsExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-stretch gap-2.5 w-full">
        {showEvalBar && (
          <div
            className={`w-7 bg-[#1b2028] border border-[#2a313c] rounded-md overflow-hidden flex flex-col relative select-none shrink-0 ${
              orientation === 'black' ? 'justify-start' : 'justify-end'
            }`}
          >
            <div
              className="w-full bg-slate-100 transition-all duration-300"
              style={{ height: `${evalInfo.pct}%` }}
            />
            <span
              className={`absolute inset-x-0 text-[10px] font-mono font-bold text-center py-1 ${
                orientation === 'black'
                  ? evalInfo.pct > 55
                    ? 'top-0 text-slate-900'
                    : 'bottom-0 text-slate-100'
                  : evalInfo.pct > 55
                  ? 'bottom-0 text-slate-900'
                  : 'top-0 text-slate-100'
              }`}
            >
              {evalInfo.label}
            </span>
          </div>
        )}

        <div className="relative w-full max-w-[660px] aspect-square rounded-lg overflow-hidden shadow-2xl ring-1 ring-white/10">
          <div ref={boardRef} className="w-full h-full" />

          {pendingPromo && (
            <div className="absolute inset-0 bg-black/60 flex items-center justify-center z-20">
              <div className="bg-[#161b22] border border-[#30363d] rounded-xl p-4 shadow-2xl flex flex-col items-center gap-3">
                <span className="text-sm font-medium text-slate-200">Choose Promotion</span>
                <div className="flex gap-2">
                  {(['q', 'r', 'b', 'n'] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => {
                        const { from, to } = pendingPromo;
                        setPendingPromo(null);
                        onUserMove(from, to, p);
                      }}
                      className="w-12 h-12 rounded-lg bg-[#21262d] hover:bg-amber-500/20 border border-[#30363d] hover:border-amber-400 text-lg font-bold uppercase text-amber-300 transition"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
