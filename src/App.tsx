import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { Download, Upload, BookOpen, Swords } from 'lucide-react';
import { ChessBoardPanel, type BreadcrumbMove } from './components/ChessBoardPanel';
import { OpeningSrsPanel, type DrillFeedback } from './components/OpeningSrsPanel';
import {
  AttackPatternPanel,
  type PuzzleQueueMode,
  type ReplaySpeedOption,
} from './components/AttackPatternPanel';
import type { ExploreHistoryEntry } from './components/StockfishExplorePanel';
import { buildRepertoireGraph, getPathForNode, normalizeFen } from './lib/pgnGraph';
import {
  createNewCard,
  edgeMatchesChapters,
  exportBackup,
  getSessionStats,
  importBackup,
  isCardDueOrNew,
  loadAttackProgress,
  loadSelectedOpeningId,
  loadSettings,
  loadSrsCards,
  pickOpponentBranch,
  reviewCard,
  saveAttackProgress,
  saveSelectedOpeningId,
  saveSettings,
  saveSrsCards,
  selectNextCard,
} from './lib/fsrs';
import { StockfishClient, type EngineEval } from './lib/stockfishWorker';
import type {
  AppSettings,
  AttackProgress,
  AttackPuzzle,
  OpeningConfig,
  Rating,
  RepertoireEdge,
  RepertoireGraph,
  SrsCardState,
  TrainerMode,
} from './types';

function uciToKeys(uci: string): [Key, Key] {
  return [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key];
}

function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}${path.replace(/^\/+/, '')}`;
}

export function App() {
  const [mode, setMode] = useState<TrainerMode>('opening');
  const [openings, setOpenings] = useState<OpeningConfig[]>([]);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>(() =>
    loadSelectedOpeningId()
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Data
  const [graph, setGraph] = useState<RepertoireGraph | null>(null);
  const [puzzles, setPuzzles] = useState<AttackPuzzle[]>([]);

  // Persisted State (scoped per opening)
  const [srsCards, setSrsCards] = useState<Record<string, SrsCardState>>(() =>
    loadSrsCards(loadSelectedOpeningId())
  );
  const [attackProgress, setAttackProgress] = useState<AttackProgress>(() =>
    loadAttackProgress(loadSelectedOpeningId())
  );
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  // Board Display State
  const [boardFen, setBoardFen] = useState<string>(new Chess().fen());
  const [boardRevision, setBoardRevision] = useState<number>(0);
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(undefined);
  const [shapes, setShapes] = useState<DrawShape[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbMove[]>([]);
  const [isAnimating, setIsAnimating] = useState(false);
  const [isOpponentReplying, setIsOpponentReplying] = useState(false);
  const animTimerRef = useRef<number | null>(null);

  // Stockfish Exploration & Move History State
  const [exploreMode, setExploreMode] = useState(false);
  const [showThreat, setShowThreat] = useState(true);
  const [exploreHistory, setExploreHistory] = useState<ExploreHistoryEntry[]>([]);
  const [explorePly, setExplorePly] = useState(0);
  const [stockfishEval, setStockfishEval] = useState<EngineEval | null>(null);
  const sfRef = useRef<StockfishClient | null>(null);

  // Mode 1: Opening SRS State
  const [activeChapterIds, setActiveChapterIds] = useState<string[]>([]);
  const [targetCard, setTargetCard] = useState<RepertoireEdge | null>(null);
  const [srsStatus, setSrsStatus] = useState<'active' | 'completed'>('active');
  const [againQueue, setAgainQueue] = useState<string[]>([]);
  const [hadMistakeOnCurrent, setHadMistakeOnCurrent] = useState(false);
  const [canRate, setCanRate] = useState(false);
  const visitedDrillFensRef = useRef<Set<string>>(new Set());
  const preReviewCardRef = useRef<{ id: string; state: SrsCardState } | null>(null);
  const [srsFeedback, setSrsFeedback] = useState<DrillFeedback>({
    type: 'prompt',
    text: 'Loading repertoire...',
  });

  // Mode 2: Attack Pattern State
  const [selectedMotif, setSelectedMotif] = useState<string>('All Motifs');
  const [selectedTabiya, setSelectedTabiya] = useState<string>('All Tabiyas');
  const [puzzleIndex, setPuzzleIndex] = useState<number>(0);
  const [activePuzzle, setActivePuzzle] = useState<AttackPuzzle | null>(null);
  const [solutionStep, setSolutionStep] = useState<number>(0);
  const [puzzleStatus, setPuzzleStatus] = useState<'active' | 'completed'>('active');
  const [puzzleQueueMode, setPuzzleQueueMode] = useState<PuzzleQueueMode>('all');
  const [puzzleTainted, setPuzzleTainted] = useState<boolean>(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState<ReplaySpeedOption>(550);
  const [puzzleFeedback, setPuzzleFeedback] = useState<string>(
    'White to move — Find the attack!'
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopAnimation = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    setIsAnimating(false);
    setIsOpponentReplying(false);
  }, []);

  // Load openings manifest on mount
  useEffect(() => {
    let cancelled = false;
    async function loadManifest() {
      try {
        const res = await fetch(withBase('openings/manifest.json'));
        if (!res.ok) throw new Error('Failed to load openings manifest.');
        const list = (await res.json()) as OpeningConfig[];
        if (cancelled) return;
        setOpenings(list);
        if (list.length > 0 && !list.some((o) => o.id === selectedOpeningId)) {
          setSelectedOpeningId(list[0].id);
          saveSelectedOpeningId(list[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unknown error loading manifest');
          setLoading(false);
        }
      }
    }
    loadManifest();
    return () => {
      cancelled = true;
      stopAnimation();
      sfRef.current?.destroy();
    };
  }, [stopAnimation]);

  const activeOpening = useMemo(
    () => openings.find((o) => o.id === selectedOpeningId) || openings[0] || null,
    [openings, selectedOpeningId]
  );

  const playerSide: 'white' | 'black' = activeOpening?.side || 'white';
  const playerColor: 'w' | 'b' = playerSide === 'black' ? 'b' : 'w';
  const sideLabel = playerSide === 'black' ? 'Black' : 'White';
  const puzzleSide: 'white' | 'black' = activePuzzle?.side || playerSide;
  const activeSide: 'white' | 'black' = mode === 'attack' ? puzzleSide : playerSide;

  // Load selected opening's repertoire PGN + puzzles JSON
  useEffect(() => {
    if (!activeOpening) return;
    const opening = activeOpening;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    stopAnimation();
    setExploreMode(false);
    setShapes([]);
    setActiveChapterIds([]);
    setAgainQueue([]);
    setTargetCard(null);
    preReviewCardRef.current = null;
    setSrsStatus('active');
    setPuzzleStatus('active');
    setSelectedMotif('All Motifs');
    setSelectedTabiya('All Tabiyas');
    setPuzzleQueueMode('all');
    setPuzzleIndex(0);
    setActivePuzzle(null);

    const loadedSrs = loadSrsCards(opening.id);
    const loadedAttack = loadAttackProgress(opening.id);
    setSrsCards(loadedSrs);
    setAttackProgress(loadedAttack);

    async function loadOpeningData() {
      try {
        const [pgnRes, jsonRes] = await Promise.all([
          fetch(withBase(opening.repertoirePath)),
          fetch(withBase(opening.puzzlesPath)),
        ]);
        if (!pgnRes.ok || !jsonRes.ok) {
          throw new Error(`Failed to load ${opening.name} repertoire or puzzle files.`);
        }
        const pgnText = await pgnRes.text();
        const puzzleJson = (await jsonRes.json()) as AttackPuzzle[];
        if (cancelled) return;

        const g = buildRepertoireGraph(pgnText, opening.side);
        setGraph(g);
        setPuzzles(puzzleJson);
        setSrsFeedback({ type: 'prompt', text: 'Loading repertoire...' });
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unknown error loading opening data');
          setLoading(false);
        }
      }
    }
    loadOpeningData();
    return () => {
      cancelled = true;
    };
  }, [activeOpening, stopAnimation]);

  // Stockfish analysis trigger when exploreMode is active
  useEffect(() => {
    if (!exploreMode) {
      sfRef.current?.stop();
      setStockfishEval(null);
      return;
    }
    if (!sfRef.current) {
      sfRef.current = new StockfishClient();
    }
    sfRef.current.analyze(
      boardFen,
      (ev) => {
        setStockfishEval(ev);
      },
      { depth: 14, showThreat }
    );
  }, [exploreMode, boardFen, showThreat]);

  // Compute exploration arrows (green best move + red threat)
  const effectiveShapes = useMemo<DrawShape[]>(() => {
    if (!exploreMode) return shapes;
    const arr: DrawShape[] = [];
    if (stockfishEval?.bestMove && stockfishEval.bestMove.length >= 4) {
      const [orig, dest] = uciToKeys(stockfishEval.bestMove);
      arr.push({ orig, dest, brush: 'green' });
    }
    if (
      showThreat &&
      stockfishEval?.threatMove &&
      stockfishEval.threatMove.length >= 4
    ) {
      const [orig, dest] = uciToKeys(stockfishEval.threatMove);
      arr.push({ orig, dest, brush: 'red' });
    }
    return arr;
  }, [exploreMode, shapes, stockfishEval, showThreat]);

  const handleToggleExplore = useCallback(() => {
    stopAnimation();
    setExploreMode((prev) => {
      const next = !prev;
      if (next) {
        const chess = new Chess();
        const history: ExploreHistoryEntry[] = [
          { fen: chess.fen(), san: 'Start', lastMove: undefined },
        ];
        for (const b of breadcrumbs) {
          try {
            const res = chess.move(b.san);
            if (res) {
              history.push({
                fen: chess.fen(),
                san: res.san,
                lastMove: [res.from as Key, res.to as Key],
              });
            }
          } catch {
            break;
          }
        }
        // Fallback if breadcrumbs were empty or didn't match boardFen
        if (history.length === 1 && boardFen !== chess.fen()) {
          history[0] = { fen: boardFen, san: 'Start', lastMove };
        }
        setExploreHistory(history);
        setExplorePly(history.length - 1);
      } else {
        setShapes([]);
      }
      return next;
    });
  }, [stopAnimation, boardFen, lastMove, breadcrumbs]);

  const handleJumpToPly = useCallback(
    (ply: number) => {
      if (ply < 0 || ply >= exploreHistory.length) return;
      const entry = exploreHistory[ply];
      setExplorePly(ply);
      setBoardFen(entry.fen);
      setLastMove(entry.lastMove);
    },
    [exploreHistory]
  );

  // Helper: animate a list of UCI moves from startpos (or custom initialFen)
  const animateUciPath = useCallback(
    (
      pathUci: string[],
      speedMs: number,
      endPauseMs: number,
      onDone: (finalFen: string, crumbs: BreadcrumbMove[], lm?: [Key, Key]) => void,
      initialFen?: string
    ) => {
      stopAnimation();
      const chess = initialFen ? new Chess(initialFen) : new Chess();
      const crumbs: BreadcrumbMove[] = [];
      if (pathUci.length === 0 || speedMs <= 0) {
        let lm: [Key, Key] | undefined;
        for (let i = 0; i < pathUci.length; i++) {
          const u = pathUci[i];
          const res = chess.move({
            from: u.slice(0, 2),
            to: u.slice(2, 4),
            promotion: u[4] || undefined,
          });
          if (res) {
            crumbs.push({ san: res.san, ply: i + 1 });
            lm = [res.from as Key, res.to as Key];
          }
        }
        setBoardFen(chess.fen());
        setBreadcrumbs(crumbs);
        setLastMove(lm);
        onDone(chess.fen(), crumbs, lm);
        return;
      }

      setIsAnimating(true);
      setBoardFen(chess.fen());
      setBreadcrumbs([]);
      setLastMove(undefined);

      let idx = 0;
      let latestLm: [Key, Key] | undefined;
      const step = () => {
        if (idx >= pathUci.length) {
          animTimerRef.current = window.setTimeout(() => {
            setIsAnimating(false);
            animTimerRef.current = null;
            onDone(chess.fen(), crumbs, latestLm);
          }, endPauseMs);
          return;
        }
        const u = pathUci[idx];
        const res = chess.move({
          from: u.slice(0, 2),
          to: u.slice(2, 4),
          promotion: u[4] || undefined,
        });
        if (res) {
          crumbs.push({ san: res.san, ply: idx + 1 });
          latestLm = [res.from as Key, res.to as Key];
          setBoardFen(chess.fen());
          setBreadcrumbs([...crumbs]);
          setLastMove(latestLm);
        }
        idx += 1;
        animTimerRef.current = window.setTimeout(step, speedMs);
      };
      animTimerRef.current = window.setTimeout(step, 80);
    },
    [stopAnimation]
  );

  // Start next SRS drill
  const startNextSrsDrill = useCallback(
    (overrideCards?: Record<string, SrsCardState>, overrideAgain?: string[]) => {
      if (!graph) return;
      stopAnimation();
      setExploreMode(false);
      setShapes([]);
      setCanRate(false);
      setHadMistakeOnCurrent(false);
      preReviewCardRef.current = null;
      setSrsStatus('active');

      const cardsToUse = overrideCards || srsCards;
      const queueToUse = overrideAgain || againQueue;
      const nextEdge = selectNextCard(
        graph,
        cardsToUse,
        activeChapterIds,
        settings.includeTraps,
        queueToUse
      );

      if (!nextEdge) {
        setTargetCard(null);
        setSrsStatus('completed');
        setBoardFen(new Chess().fen());
        setBreadcrumbs([]);
        setLastMove(undefined);
        setSrsFeedback({
          type: 'complete',
          text: 'All due and new cards in the selected chapter(s) are complete for now!',
        });
        return;
      }

      setTargetCard(nextEdge);
      const node = graph.nodes.get(nextEdge.fromFen);
      const nodePath = getPathForNode(node, activeChapterIds);
      const pathUci = nodePath.uci;
      const speed = settings.autoPlayLeading ? settings.leadingSpeedMs : 0;

      // Record all normalized FENs along the leading path so repetition cycles terminate cleanly
      const visited = new Set<string>();
      const vChess = new Chess(nodePath.startFen);
      visited.add(normalizeFen(vChess.fen()));
      for (const u of pathUci) {
        try {
          vChess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
          visited.add(normalizeFen(vChess.fen()));
        } catch {
          break;
        }
      }
      visitedDrillFensRef.current = visited;

      const targetSideLabel = graph.targetColor === 'b' ? 'Black' : 'White';
      setSrsFeedback({
        type: 'prompt',
        text: `Play ${targetSideLabel}’s repertoire move.`,
      });

      animateUciPath(
        pathUci,
        speed,
        0,
        () => {
          setSrsFeedback({
            type: 'prompt',
            text: `Your turn — play ${targetSideLabel}’s repertoire move.`,
          });
        },
        nodePath.startFen
      );
    },
    [graph, srsCards, againQueue, activeChapterIds, settings, stopAnimation, animateUciPath]
  );

  // Initialize first drill/puzzle once opening data loads
  useEffect(() => {
    if (loading || !graph) return;
    if (mode === 'opening' && !targetCard && srsFeedback.text === 'Loading repertoire...') {
      startNextSrsDrill();
    } else if (mode === 'attack' && filteredPuzzles.length > 0) {
      const idx =
        puzzleQueueMode === 'missed'
          ? 0
          : getFirstNewIndex(
              filteredPuzzles,
              attackProgress.solvedIds,
              attackProgress.missedIds
            );
      setPuzzleIndex(idx);
      loadPuzzleOnBoard(filteredPuzzles[idx], false);
    }
  }, [loading, graph, mode, targetCard, srsFeedback.text]);

  // Mode 2: available motifs & filtered puzzles
  const availableMotifs = useMemo(() => {
    const set = new Set<string>();
    for (const p of puzzles) {
      for (const m of p.motifs) set.add(m);
    }
    return Array.from(set).sort();
  }, [puzzles]);

  const tabiyas = useMemo(() => {
    const set = new Set(puzzles.map((p) => p.opening_tabiya));
    return Array.from(set).sort();
  }, [puzzles]);

  const baseFilteredPuzzles = useMemo(() => {
    return puzzles.filter((p) => {
      const motifOk =
        selectedMotif === 'All Motifs' || p.motifs.includes(selectedMotif);
      const tabiyaOk =
        selectedTabiya === 'All Tabiyas' || p.opening_tabiya === selectedTabiya;
      return motifOk && tabiyaOk;
    });
  }, [puzzles, selectedMotif, selectedTabiya]);

  const filteredPuzzles = useMemo(() => {
    if (puzzleQueueMode === 'missed') {
      return baseFilteredPuzzles.filter((p) =>
        attackProgress.missedIds.includes(p.id)
      );
    }
    return baseFilteredPuzzles;
  }, [baseFilteredPuzzles, puzzleQueueMode, attackProgress.missedIds]);

  const loadPuzzleOnBoard = useCallback(
    (p: AttackPuzzle, animateOpening: boolean, speedOverride?: ReplaySpeedOption) => {
      stopAnimation();
      setActivePuzzle(p);
      setExploreMode(false);
      setShapes([]);
      setSolutionStep(0);
      setPuzzleStatus('active');
      setPuzzleTainted(false);

      const pSideLabel = (p.side || playerSide) === 'black' ? 'Black' : 'White';
      if (!animateOpening || p.game_moves.length === 0) {
        const chess = new Chess();
        const crumbs: BreadcrumbMove[] = [];
        let lm: [Key, Key] | undefined;
        for (let i = 0; i < p.game_moves.length; i++) {
          const res = chess.move(p.game_moves[i]);
          if (res) {
            crumbs.push({ san: res.san, ply: i + 1 });
            lm = [res.from as Key, res.to as Key];
          }
        }
        setBoardFen(p.trigger_fen);
        setBreadcrumbs(crumbs);
        setLastMove(lm);
        setPuzzleFeedback(`${pSideLabel} to move — Find the attack!`);
        return;
      }

      setPuzzleFeedback('Replaying opening moves...');
      const temp = new Chess();
      const ucis: string[] = [];
      for (const san of p.game_moves) {
        const res = temp.move(san);
        if (res) ucis.push(res.from + res.to + (res.promotion || ''));
      }
      const speed = speedOverride ?? replaySpeedMs;
      animateUciPath(ucis, speed, 300, () => {
        setBoardFen(p.trigger_fen);
        setPuzzleFeedback(`${pSideLabel} to move — Find the attack!`);
      });
    },
    [stopAnimation, animateUciPath, replaySpeedMs, playerSide]
  );

  const handleNextPuzzle = useCallback(() => {
    if (filteredPuzzles.length === 0) {
      setActivePuzzle(null);
      return;
    }
    let nextIdx: number;
    if (
      puzzleQueueMode === 'missed' &&
      activePuzzle !== null &&
      !filteredPuzzles.some((p) => p.id === activePuzzle.id)
    ) {
      nextIdx = puzzleIndex % filteredPuzzles.length;
    } else {
      nextIdx = (puzzleIndex + 1) % filteredPuzzles.length;
      if (puzzleQueueMode === 'all') {
        for (let offset = 1; offset <= filteredPuzzles.length; offset++) {
          const cand = (puzzleIndex + offset) % filteredPuzzles.length;
          if (!attackProgress.missedIds.includes(filteredPuzzles[cand].id)) {
            nextIdx = cand;
            break;
          }
        }
      }
    }
    setPuzzleIndex(nextIdx);
    loadPuzzleOnBoard(filteredPuzzles[nextIdx], false);
  }, [filteredPuzzles, puzzleIndex, puzzleQueueMode, activePuzzle, attackProgress.missedIds, loadPuzzleOnBoard]);

  const getFirstNewIndex = useCallback(
    (list: AttackPuzzle[], solvedIds: number[], missedIds: number[]) => {
      const idx = list.findIndex(
        (p) => !solvedIds.includes(p.id) && !missedIds.includes(p.id)
      );
      if (idx >= 0) return idx;
      const nonMissed = list.findIndex((p) => !missedIds.includes(p.id));
      return nonMissed >= 0 ? nonMissed : 0;
    },
    []
  );

  // Switch modes cleanly
  const handleSwitchMode = (nextMode: TrainerMode) => {
    if (nextMode === mode) return;
    stopAnimation();
    setExploreMode(false);
    setShapes([]);
    setMode(nextMode);
    if (nextMode === 'opening') {
      startNextSrsDrill();
    } else if (filteredPuzzles.length > 0) {
      const idx =
        puzzleQueueMode === 'missed'
          ? 0
          : getFirstNewIndex(
              filteredPuzzles,
              attackProgress.solvedIds,
              attackProgress.missedIds
            );
      setPuzzleIndex(idx);
      loadPuzzleOnBoard(filteredPuzzles[idx], false);
    }
  };

  // When Attack filter changes, jump to first new puzzle (or first missed in Missed mode)
  useEffect(() => {
    if (mode === 'attack') {
      if (filteredPuzzles.length > 0) {
        const idx =
          puzzleQueueMode === 'missed'
            ? 0
            : getFirstNewIndex(
                filteredPuzzles,
                attackProgress.solvedIds,
                attackProgress.missedIds
              );
        setPuzzleIndex(idx);
        loadPuzzleOnBoard(filteredPuzzles[idx], false);
      } else {
        stopAnimation();
        setActivePuzzle(null);
        setPuzzleIndex(0);
        setPuzzleFeedback(
          puzzleQueueMode === 'missed'
            ? 'No missed puzzles in this filter!'
            : 'No puzzles match the selected filter.'
        );
      }
    }
  }, [selectedMotif, selectedTabiya, puzzleQueueMode]);

  // Keyboard shortcuts: Left/Right in Explore mode, Space/Enter when drill completed
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (exploreMode) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleJumpToPly(Math.max(0, explorePly - 1));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleJumpToPly(Math.min(exploreHistory.length - 1, explorePly + 1));
        }
        return;
      }

      if (e.key === ' ' || e.key === 'Enter') {
        if (mode === 'opening' && srsStatus === 'completed') {
          e.preventDefault();
          startNextSrsDrill();
        } else if (mode === 'attack' && puzzleStatus === 'completed') {
          e.preventDefault();
          handleNextPuzzle();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    exploreMode,
    explorePly,
    exploreHistory.length,
    handleJumpToPly,
    mode,
    srsStatus,
    puzzleStatus,
    startNextSrsDrill,
    handleNextPuzzle,
  ]);

  // Handle user move on board
  const handleUserMove = useCallback(
    (from: string, to: string, promotion?: string) => {
      const chess = new Chess(boardFen);
      let moveRes;
      try {
        moveRes = chess.move({ from, to, promotion });
      } catch {
        return;
      }
      if (!moveRes) return;

      const uci = moveRes.from + moveRes.to + (moveRes.promotion || '');
      const lm: [Key, Key] = [moveRes.from as Key, moveRes.to as Key];

      // Free Stockfish exploration mode
      if (exploreMode) {
        const nextFen = chess.fen();
        const truncated = exploreHistory.slice(0, explorePly + 1);
        const nextHistory: ExploreHistoryEntry[] = [
          ...truncated,
          { fen: nextFen, san: moveRes.san, lastMove: lm },
        ];
        setExploreHistory(nextHistory);
        setExplorePly(nextHistory.length - 1);
        setBoardFen(nextFen);
        setLastMove(lm);
        setShapes([]);
        return;
      }

      // Guard: if drill is already completed, ignore moves
      if (mode === 'opening' && srsStatus === 'completed') return;
      if (mode === 'attack' && puzzleStatus === 'completed') return;

      // Mode 1: Opening SRS
      if (mode === 'opening' && graph && targetCard) {
        if (uci === targetCard.uci) {
          // Exact Match!
          setShapes([]);
          setBoardFen(chess.fen());
          setLastMove(lm);
          const nextCrumbs = [
            ...breadcrumbs,
            { san: moveRes.san, ply: breadcrumbs.length + 1 },
          ];
          setBreadcrumbs(nextCrumbs);

          const existing = srsCards[targetCard.id] || createNewCard(targetCard.id);
          const shouldGrade = !hadMistakeOnCurrent && isCardDueOrNew(srsCards, targetCard.id);
          if (!hadMistakeOnCurrent) {
            preReviewCardRef.current = { id: targetCard.id, state: { ...existing } };
          }
          const updatedCard = shouldGrade ? reviewCard(existing, 3) : existing;
          const nextCards = shouldGrade
            ? { ...srsCards, [targetCard.id]: updatedCard }
            : srsCards;
          if (shouldGrade) {
            setSrsCards(nextCards);
            saveSrsCards(nextCards, selectedOpeningId);
          }

          const nextAgain = againQueue.filter((id) => id !== targetCard.id);
          if (!hadMistakeOnCurrent) {
            setAgainQueue(nextAgain);
          }

          const afterWhiteNorm = normalizeFen(chess.fen());
          const whiteRepeated = visitedDrillFensRef.current.has(afterWhiteNorm);
          visitedDrillFensRef.current.add(afterWhiteNorm);

          if (whiteRepeated || chess.isDraw()) {
            setSrsStatus('completed');
            setCanRate(true);
            setSrsFeedback({
              type: 'complete',
              text: `Draw by repetition (${targetCard.san}). Line complete & saved to FSRS.`,
              comment: targetCard.comment || undefined,
            });
            return;
          }

          // Check if opponent has a continuation in active chapters
          const nextNode = graph.nodes.get(targetCard.toFen);
          const oppEdge = nextNode
            ? pickOpponentBranch(
                graph,
                nextCards,
                nextNode,
                activeChapterIds,
                settings.includeTraps
              )
            : null;

          if (oppEdge) {
            setSrsFeedback({
              type: 'correct',
              text: `Correct! ${targetCard.san}`,
              comment: targetCard.comment || undefined,
            });
            setIsOpponentReplying(true);
            animTimerRef.current = window.setTimeout(() => {
              animTimerRef.current = null;
              setIsOpponentReplying(false);
              const bChess = new Chess(chess.fen());
              const bRes = bChess.move({
                from: oppEdge.uci.slice(0, 2),
                to: oppEdge.uci.slice(2, 4),
                promotion: oppEdge.uci[4] || undefined,
              });
              if (!bRes) return;
              const bFen = bChess.fen();
              const afterOppNorm = normalizeFen(bFen);
              const oppRepeated = visitedDrillFensRef.current.has(afterOppNorm);
              visitedDrillFensRef.current.add(afterOppNorm);

              setBoardFen(bFen);
              setLastMove([bRes.from as Key, bRes.to as Key]);
              setBreadcrumbs((prev) => [
                ...prev,
                { san: bRes.san, ply: prev.length + 1 },
              ]);

              if (oppRepeated || bChess.isDraw()) {
                setSrsStatus('completed');
                setCanRate(true);
                setSrsFeedback({
                  type: 'complete',
                  text: `Draw by repetition (${bRes.san}). Line complete & saved to FSRS.`,
                  comment: oppEdge.comment || targetCard.comment || undefined,
                });
                return;
              }

              const afterOppNode = graph.nodes.get(afterOppNorm);
              const nextTargetCandidates =
                afterOppNode?.edges.filter(
                  (e) =>
                    e.color === playerColor &&
                    edgeMatchesChapters(e, activeChapterIds) &&
                    (settings.includeTraps || !(e.isTrap || e.onlyInTrap))
                ) || [];
              const dueNext = nextTargetCandidates.filter((e) =>
                isCardDueOrNew(nextCards, e.id)
              );
              if (dueNext.length > 0) {
                const nextT = dueNext.find((e) => e.isMainline) || dueNext[0];
                setTargetCard(nextT);
                setHadMistakeOnCurrent(false);
                setSrsFeedback({
                  type: 'correct',
                  text: `${oppEdge.isTrap ? 'Trap sideline: ' : ''}${bRes.san} — continue ${sideLabel}’s attack!`,
                  comment: oppEdge.comment || targetCard.comment || undefined,
                });
              } else {
                setSrsStatus('completed');
                setCanRate(true);
                setSrsFeedback({
                  type: 'complete',
                  text: `Played ${targetCard.san}. No further due cards on this branch — saved to FSRS.`,
                  comment: targetCard.comment || undefined,
                });
              }
            }, 320);
          } else {
            setSrsStatus('completed');
            setCanRate(true);
            setSrsFeedback({
              type: 'complete',
              text: `Played ${targetCard.san}. Card updated in FSRS.`,
              comment: targetCard.comment || undefined,
            });
          }
          return;
        }

        // Check if alternative repertoire move exists at this FEN
        const altSet = graph.allTargetMovesByFen.get(targetCard.fromFen);
        if (altSet && altSet.has(uci)) {
          setBoardRevision((n) => n + 1);
          setShapes([{ orig: from as Key, dest: to as Key, brush: 'blue' }]);
          setSrsFeedback({
            type: 'alternative',
            text: `${moveRes.san} is also in your repertoire — try the active chapter's line.`,
          });
          return;
        }

        // Mistake!
        if (!hadMistakeOnCurrent) {
          const existing = srsCards[targetCard.id] || createNewCard(targetCard.id);
          preReviewCardRef.current = { id: targetCard.id, state: { ...existing } };
          const failedCard = reviewCard(existing, 1);
          const nextCards = { ...srsCards, [targetCard.id]: failedCard };
          setSrsCards(nextCards);
          saveSrsCards(nextCards, selectedOpeningId);
          setAgainQueue((prev) =>
            prev.includes(targetCard.id) ? prev : [...prev, targetCard.id]
          );
          setHadMistakeOnCurrent(true);
        }

        const [cFrom, cTo] = uciToKeys(targetCard.uci);
        setShapes([
          { orig: from as Key, dest: to as Key, brush: 'red' },
          { orig: cFrom, dest: cTo, brush: 'green' },
        ]);
        setBoardRevision((n) => n + 1);
        setSrsFeedback({
          type: 'mistake',
          text: `Not ${moveRes.san}. Play ${targetCard.san} on the board to continue.`,
          comment: targetCard.comment || undefined,
        });
        return;
      }

      // Mode 2: Attack Pattern Trainer
      if (mode === 'attack' && activePuzzle && puzzleStatus === 'active') {
        const expectedUci = activePuzzle.solution_uci[solutionStep];
        if (uci === expectedUci) {
          setShapes([]);
          setBoardFen(chess.fen());
          setLastMove(lm);
          setBreadcrumbs((prev) => [
            ...prev,
            { san: moveRes.san, ply: prev.length + 1 },
          ]);

          const nextStep = solutionStep + 1;
          if (nextStep >= activePuzzle.solution_uci.length) {
            setPuzzleStatus('completed');
            setSolutionStep(nextStep);
            if (!puzzleTainted) {
              setPuzzleFeedback(
                `Found the full winning sequence cleanly: ${activePuzzle.solution_san.join(' ')}`
              );
              const nextSolved = attackProgress.solvedIds.includes(activePuzzle.id)
                ? attackProgress.solvedIds
                : [...attackProgress.solvedIds, activePuzzle.id];
              const nextMissed = attackProgress.missedIds.filter(
                (id) => id !== activePuzzle.id
              );
              const nextProg: AttackProgress = {
                ...attackProgress,
                solvedIds: nextSolved,
                missedIds: nextMissed,
              };
              setAttackProgress(nextProg);
              saveAttackProgress(nextProg, selectedOpeningId);
            } else {
              setPuzzleFeedback(
                `Completed with hints/mistakes (marked Missed): ${activePuzzle.solution_san.join(' ')}`
              );
              const nextMissed = attackProgress.missedIds.includes(activePuzzle.id)
                ? attackProgress.missedIds
                : [...attackProgress.missedIds, activePuzzle.id];
              const nextSolved = attackProgress.solvedIds.filter(
                (id) => id !== activePuzzle.id
              );
              const nextProg: AttackProgress = {
                ...attackProgress,
                solvedIds: nextSolved,
                missedIds: nextMissed,
              };
              setAttackProgress(nextProg);
              saveAttackProgress(nextProg, selectedOpeningId);
            }
          } else {
            const blackUci = activePuzzle.solution_uci[nextStep];
            setSolutionStep(nextStep);
            setPuzzleFeedback(`Good (${moveRes.san})! Keep attacking...`);
            setIsOpponentReplying(true);
            animTimerRef.current = window.setTimeout(() => {
              animTimerRef.current = null;
              setIsOpponentReplying(false);
              const bChess = new Chess(chess.fen());
              const bRes = bChess.move({
                from: blackUci.slice(0, 2),
                to: blackUci.slice(2, 4),
                promotion: blackUci[4] || undefined,
              });
              if (bRes) {
                setBoardFen(bChess.fen());
                setLastMove([bRes.from as Key, bRes.to as Key]);
                setBreadcrumbs((prev) => [
                  ...prev,
                  { san: bRes.san, ply: prev.length + 1 },
                ]);
                setSolutionStep(nextStep + 1);
              }
            }, 280);
          }
        } else {
          setPuzzleTainted(true);
          setShapes([{ orig: from as Key, dest: to as Key, brush: 'red' }]);
          setBoardRevision((n) => n + 1);
          setPuzzleFeedback(`Not ${moveRes.san} — look for a more forcing tactical blow!`);
        }
      }
    },
    [
      boardFen,
      exploreMode,
      exploreHistory,
      explorePly,
      mode,
      srsStatus,
      puzzleStatus,
      graph,
      targetCard,
      breadcrumbs,
      srsCards,
      hadMistakeOnCurrent,
      againQueue,
      activeChapterIds,
      settings.includeTraps,
      activePuzzle,
      solutionStep,
      puzzleTainted,
      attackProgress,
      selectedOpeningId,
      playerColor,
      sideLabel,
    ]
  );

  const handleExportBackup = () => {
    const payload = exportBackup(selectedOpeningId);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedOpeningId}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        importBackup(parsed, selectedOpeningId);
        const targetId = parsed.openingId || selectedOpeningId;
        const loadedSrs = loadSrsCards(targetId);
        const loadedAttack = loadAttackProgress(targetId);
        if (targetId !== selectedOpeningId) {
          setSelectedOpeningId(targetId);
          saveSelectedOpeningId(targetId);
        }
        setSrsCards(loadedSrs);
        setAttackProgress(loadedAttack);
        setSettings(loadSettings());

        if (targetId === selectedOpeningId) {
          if (mode === 'opening') {
            startNextSrsDrill(loadedSrs, []);
          } else {
            const targetList =
              puzzleQueueMode === 'missed'
                ? baseFilteredPuzzles.filter((p) => loadedAttack.missedIds.includes(p.id))
                : baseFilteredPuzzles;
            const idx =
              puzzleQueueMode === 'missed'
                ? 0
                : getFirstNewIndex(targetList, loadedAttack.solvedIds, loadedAttack.missedIds);
            setPuzzleIndex(idx);
            if (targetList[idx]) {
              loadPuzzleOnBoard(targetList[idx], false);
            } else {
              stopAnimation();
              setActivePuzzle(null);
            }
          }
        }
      } catch {
        alert('Invalid backup JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const stats = useMemo(() => {
    if (!graph) return { newCount: 0, learningCount: 0, dueCount: 0, totalCount: 0 };
    return getSessionStats(graph, srsCards, activeChapterIds, settings.includeTraps);
  }, [graph, srsCards, activeChapterIds, settings.includeTraps]);

  const isBoardLocked =
    isAnimating ||
    isOpponentReplying ||
    (!exploreMode &&
      ((mode === 'opening' && srsStatus === 'completed') ||
        (mode === 'attack' && puzzleStatus === 'completed')));

  const hasNextPuzzle =
    filteredPuzzles.length > 1 ||
    (filteredPuzzles.length === 1 &&
      activePuzzle !== null &&
      filteredPuzzles[0].id !== activePuzzle.id);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0e1116] flex items-center justify-center text-slate-300 text-sm">
        Loading {activeOpening ? activeOpening.name : 'opening'} repertoire and tactical database...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#0e1116] flex items-center justify-center text-rose-400 text-sm p-6">
        Error: {loadError}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0e1116] text-[#e6edf3] flex flex-col">
      {/* Top Navigation */}
      <header className="border-b border-[#21262d] bg-[#161b22]/80 backdrop-blur px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/50 flex items-center justify-center font-bold text-amber-300 text-sm">
            OT
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-slate-100 leading-none">
              OpenTrain
            </h1>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {activeOpening ? activeOpening.subtitle : 'Opening Repertoire & Attack Patterns'}
            </p>
          </div>
          {openings.length > 0 && (
            <select
              value={selectedOpeningId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedOpeningId(nextId);
                saveSelectedOpeningId(nextId);
              }}
              aria-label="Select Opening"
              className="ml-1 bg-[#0e1116] border border-[#2a313c] hover:border-amber-500/60 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-amber-200 focus:outline-none focus:border-amber-500"
            >
              {openings.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center bg-[#0e1116] border border-[#2a313c] rounded-lg p-1 gap-1">
          <button
            onClick={() => handleSwitchMode('opening')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              mode === 'opening'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Opening SRS
          </button>
          <button
            onClick={() => handleSwitchMode('attack')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              mode === 'attack'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Swords className="w-3.5 h-3.5" />
            Attack Patterns
          </button>
        </div>

        {/* Backup Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleExportBackup}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs text-slate-300 transition"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#21262d] hover:bg-[#2b323b] border border-[#30363d] text-xs text-slate-300 transition"
          >
            <Upload className="w-3.5 h-3.5" />
            Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportBackup}
            className="hidden"
          />
        </div>
      </header>

      {/* Main 65% / 35% Workspace */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-6 items-start">
        <div className="flex justify-center w-full">
          <ChessBoardPanel
            fen={boardFen}
            boardRevision={boardRevision}
            orientation={activeSide}
            movableColor={
              isBoardLocked ? 'none' : exploreMode ? 'both' : activeSide
            }
            lastMove={lastMove}
            shapes={effectiveShapes}
            breadcrumbs={breadcrumbs}
            showBreadcrumbs={settings.showBreadcrumbs}
            onUserMove={handleUserMove}
            stockfishEval={stockfishEval}
            showEvalBar={exploreMode}
          />
        </div>

        <aside className="w-full">
          {mode === 'opening' && graph ? (
            <OpeningSrsPanel
              chapters={graph.chapters}
              playerSide={playerSide}
              activeChapterIds={activeChapterIds}
              onToggleChapter={(id) => {
                const next = activeChapterIds.includes(id)
                  ? activeChapterIds.filter((x) => x !== id)
                  : [...activeChapterIds, id];
                setActiveChapterIds(next);
                setTargetCard(null);
                setSrsFeedback({ type: 'prompt', text: 'Loading repertoire...' });
              }}
              onSelectAllChapters={() => {
                setActiveChapterIds([]);
                setTargetCard(null);
                setSrsFeedback({ type: 'prompt', text: 'Loading repertoire...' });
              }}
              stats={stats}
              currentCardState={targetCard ? srsCards[targetCard.id] ?? null : null}
              drillStatus={srsStatus}
              feedback={srsFeedback}
              settings={settings}
              onUpdateSettings={(patch) => {
                const next = { ...settings, ...patch };
                setSettings(next);
                saveSettings(next);
                if (
                  patch.includeTraps === false &&
                  targetCard &&
                  (targetCard.isTrap || targetCard.onlyInTrap)
                ) {
                  setTargetCard(null);
                  setSrsFeedback({ type: 'prompt', text: 'Loading repertoire...' });
                }
              }}
              onHint={() => {
                if (!targetCard || srsStatus === 'completed' || isAnimating || isOpponentReplying) return;
                const [from] = uciToKeys(targetCard.uci);
                setShapes([{ orig: from, brush: 'blue' }]);
              }}
              onShowAnswer={() => {
                if (!targetCard || srsStatus === 'completed' || isAnimating || isOpponentReplying) return;
                const [from, to] = uciToKeys(targetCard.uci);
                setShapes([{ orig: from, dest: to, brush: 'green' }]);
                setSrsFeedback({
                  type: 'prompt',
                  text: `Solution: ${targetCard.san}. Play it on the board to advance.`,
                  comment: targetCard.comment || undefined,
                });
              }}
              onNextDrill={() => startNextSrsDrill()}
              onRateCard={(rating: Rating) => {
                if (!targetCard) return;
                const baseCard =
                  preReviewCardRef.current && preReviewCardRef.current.id === targetCard.id
                    ? preReviewCardRef.current.state
                    : srsCards[targetCard.id] || createNewCard(targetCard.id);
                const updated = reviewCard(baseCard, rating);
                const nextCards = { ...srsCards, [targetCard.id]: updated };
                setSrsCards(nextCards);
                saveSrsCards(nextCards, selectedOpeningId);
                const nextAgain =
                  rating === 1
                    ? againQueue.includes(targetCard.id)
                      ? againQueue
                      : [...againQueue, targetCard.id]
                    : againQueue.filter((id) => id !== targetCard.id);
                setAgainQueue(nextAgain);
                startNextSrsDrill(nextCards, nextAgain);
              }}
              canRate={canRate}
              isAnimating={isAnimating}
              isReplyPending={isOpponentReplying}
              onSkipAnimation={() => {
                if (!graph || !targetCard) return;
                const node = graph.nodes.get(targetCard.fromFen);
                const nodePath = getPathForNode(node, activeChapterIds);
                const targetSideLabel = graph.targetColor === 'b' ? 'Black' : 'White';
                animateUciPath(
                  nodePath.uci,
                  0,
                  0,
                  () => {
                    setSrsFeedback({
                      type: 'prompt',
                      text: `Your turn — play ${targetSideLabel}’s repertoire move.`,
                    });
                  },
                  nodePath.startFen
                );
              }}
              exploreMode={exploreMode}
              onToggleExplore={handleToggleExplore}
              showThreat={showThreat}
              onToggleThreat={() => setShowThreat((v) => !v)}
              exploreFen={boardFen}
              exploreHistory={exploreHistory}
              explorePly={explorePly}
              onJumpToPly={handleJumpToPly}
              stockfishEval={stockfishEval}
            />
          ) : (
            <AttackPatternPanel
              availableMotifs={availableMotifs}
              playerSide={puzzleSide}
              baseFilteredPuzzles={baseFilteredPuzzles}
              filteredPuzzles={filteredPuzzles}
              currentIndex={puzzleIndex}
              currentPuzzle={activePuzzle}
              hasNextPuzzle={hasNextPuzzle}
              puzzleQueueMode={puzzleQueueMode}
              onChangeQueueMode={setPuzzleQueueMode}
              puzzleTainted={puzzleTainted}
              selectedMotif={selectedMotif}
              onSelectMotif={setSelectedMotif}
              selectedTabiya={selectedTabiya}
              onSelectTabiya={setSelectedTabiya}
              tabiyas={tabiyas}
              progress={attackProgress}
              status={puzzleStatus}
              feedbackText={puzzleFeedback}
              solutionStep={solutionStep}
              totalSolutionSteps={activePuzzle?.solution_uci.length || 0}
              isAnimating={isAnimating}
              isReplyPending={isOpponentReplying}
              replaySpeedMs={replaySpeedMs}
              onChangeReplaySpeed={setReplaySpeedMs}
              onReplayOpening={() => {
                if (activePuzzle) loadPuzzleOnBoard(activePuzzle, true);
              }}
              onSkipAnimation={() => {
                if (activePuzzle) loadPuzzleOnBoard(activePuzzle, false);
              }}
              onHint={() => {
                if (!activePuzzle || puzzleStatus === 'completed' || isAnimating || isOpponentReplying || solutionStep % 2 === 1) return;
                const u = activePuzzle.solution_uci[solutionStep];
                if (!u) return;
                setPuzzleTainted(true);
                setShapes([{ orig: u.slice(0, 2) as Key, brush: 'blue' }]);
              }}
              onShowAnswer={() => {
                if (!activePuzzle || puzzleStatus === 'completed' || isAnimating || isOpponentReplying || solutionStep % 2 === 1) return;
                const u = activePuzzle.solution_uci[solutionStep];
                if (!u) return;
                setPuzzleTainted(true);
                const [from, to] = uciToKeys(u);
                setShapes([{ orig: from, dest: to, brush: 'green' }]);
                setPuzzleFeedback(
                  `Next move: ${activePuzzle.solution_san[solutionStep]}. Execute it on the board.`
                );
              }}
              onPrevPuzzle={() => {
                if (filteredPuzzles.length === 0) {
                  setActivePuzzle(null);
                  return;
                }
                let prevIdx =
                  (puzzleIndex - 1 + filteredPuzzles.length) % filteredPuzzles.length;
                if (puzzleQueueMode === 'all') {
                  for (let offset = 1; offset <= filteredPuzzles.length; offset++) {
                    const cand =
                      (puzzleIndex - offset + filteredPuzzles.length) %
                      filteredPuzzles.length;
                    if (!attackProgress.missedIds.includes(filteredPuzzles[cand].id)) {
                      prevIdx = cand;
                      break;
                    }
                  }
                }
                setPuzzleIndex(prevIdx);
                loadPuzzleOnBoard(filteredPuzzles[prevIdx], false);
              }}
              onNextPuzzle={handleNextPuzzle}
              exploreMode={exploreMode}
              onToggleExplore={handleToggleExplore}
              showThreat={showThreat}
              onToggleThreat={() => setShowThreat((v) => !v)}
              exploreFen={boardFen}
              exploreHistory={exploreHistory}
              explorePly={explorePly}
              onJumpToPly={handleJumpToPly}
              stockfishEval={stockfishEval}
            />
          )}
        </aside>
      </main>
    </div>
  );
}

export default App;
