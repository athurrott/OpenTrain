import { parse } from '@mliebelt/pgn-parser';
import { Chess } from 'chess.js';
import type {
  ChapterInfo,
  NodePath,
  RepertoireEdge,
  RepertoireGraph,
  RepertoireNode,
} from '../types';

export function normalizeFen(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function getPathForNode(
  node: RepertoireNode | undefined,
  activeChapterIds: string[]
): NodePath {
  if (!node) {
    return { startFen: new Chess().fen(), uci: [], san: [] };
  }
  if (activeChapterIds.length > 0) {
    for (const chId of activeChapterIds) {
      const chPath = node.pathsByChapter[chId];
      if (chPath) return chPath;
    }
  }
  return {
    startFen: node.sampleStartFen,
    uci: node.samplePathUci,
    san: node.samplePathSan,
  };
}

interface ParsedMove {
  notation: { notation: string };
  variations?: ParsedMove[][];
  commentAfter?: string;
  commentDiag?: { comment?: string };
  commentMove?: string;
  nag?: string[];
}

interface ParsedGame {
  tags?: Record<string, string>;
  moves?: ParsedMove[];
}

function getComment(m: ParsedMove): string {
  const parts: string[] = [];
  if (m.commentMove) parts.push(m.commentMove.trim());
  if (m.commentAfter) parts.push(m.commentAfter.trim());
  if (m.commentDiag?.comment) parts.push(m.commentDiag.comment.trim());
  return Array.from(new Set(parts.filter(Boolean))).join(' ');
}

function isTrapMove(nags: string[], comment: string): boolean {
  if (
    nags.some(
      (n) => n === '$2' || n === '$4' || n === '?' || n === '??'
    )
  ) {
    return true;
  }
  return /^trap\b/i.test(comment.trim());
}

export function buildRepertoireGraph(
  pgnText: string,
  side: 'white' | 'black' = 'white'
): RepertoireGraph {
  const targetColor: 'w' | 'b' = side === 'black' ? 'b' : 'w';
  const parsed = parse(pgnText, { startRule: 'games' }) as unknown as ParsedGame[];
  const nodes = new Map<string, RepertoireNode>();
  const targetCards = new Map<string, RepertoireEdge>();
  const allTargetMovesByFen = new Map<string, Set<string>>();
  const chapters: ChapterInfo[] = [];

  const ensureNode = (
    fen: string,
    turn: 'w' | 'b',
    ply: number,
    chapterId: string,
    startFen: string,
    pathUci: string[],
    pathSan: string[]
  ): RepertoireNode => {
    let node = nodes.get(fen);
    if (!node) {
      node = {
        fen,
        turn,
        minPly: ply,
        edges: [],
        chapterIds: [chapterId],
        sampleStartFen: startFen,
        samplePathUci: [...pathUci],
        samplePathSan: [...pathSan],
        pathsByChapter: {
          [chapterId]: {
            startFen,
            uci: [...pathUci],
            san: [...pathSan],
          },
        },
      };
      nodes.set(fen, node);
    } else {
      if (!node.chapterIds.includes(chapterId)) {
        node.chapterIds.push(chapterId);
      }
      const existingChPath = node.pathsByChapter[chapterId];
      if (!existingChPath || pathUci.length < existingChPath.uci.length) {
        node.pathsByChapter[chapterId] = {
          startFen,
          uci: [...pathUci],
          san: [...pathSan],
        };
      }
      if (ply < node.minPly) {
        node.minPly = ply;
        node.sampleStartFen = startFen;
        node.samplePathUci = [...pathUci];
        node.samplePathSan = [...pathSan];
      }
    }
    return node;
  };

  parsed.forEach((game, idx) => {
    const tags = game.tags || {};
    const eventTitle = tags.Event || '';
    const studyPrefix = tags.StudyName ? `${tags.StudyName.trim()}:` : '';
    const cleanedEvent =
      studyPrefix && eventTitle.toLowerCase().startsWith(studyPrefix.toLowerCase())
        ? eventTitle.slice(studyPrefix.length).trim()
        : eventTitle;
    const chapterName = tags.ChapterName || cleanedEvent || `Chapter ${idx + 1}`;
    const chapterId = `ch-${idx + 1}-${chapterName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    let initialFen = new Chess().fen();
    if (tags.FEN && typeof tags.FEN === 'string' && tags.FEN.trim()) {
      const candidateFen = tags.FEN.trim();
      try {
        initialFen = new Chess(candidateFen).fen();
      } catch (err) {
        console.warn(
          `[pgnGraph] Invalid FEN "${candidateFen}" in chapter "${chapterName}"; falling back to starting position.`,
          err
        );
      }
    }

    const rootMovesUci: string[] = [];
    const rootChess = new Chess(initialFen);
    for (const m of (game.moves || []).slice(0, 12)) {
      const notation = m.notation?.notation?.trim() || '';
      if (!notation || notation === '--' || notation === 'Z0') break;
      try {
        const res = rootChess.move(notation);
        if (res) rootMovesUci.push(res.from + res.to + (res.promotion || ''));
      } catch {
        break;
      }
    }

    chapters.push({
      id: chapterId,
      name: chapterName,
      eco: tags.ECO || '',
      opening: tags.Opening || tags.StudyName || 'Opening Repertoire',
      rootMovesUci,
    });

    const walk = (
      moves: ParsedMove[],
      startFen: string,
      ply: number,
      pathUci: string[],
      pathSan: string[],
      inMainline: boolean,
      inTrapSubtree: boolean,
      rootFen: string
    ) => {
      const chess = new Chess(startFen);
      let curFen = normalizeFen(chess.fen());
      let curPly = ply;
      let curInTrap = inTrapSubtree;
      const curPathUci = [...pathUci];
      const curPathSan = [...pathSan];

      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const preMoveFenFull = chess.fen();
        const turnBefore = chess.turn() as 'w' | 'b';

        ensureNode(curFen, turnBefore, curPly, chapterId, rootFen, curPathUci, curPathSan);

        // Process any variations branching BEFORE/AT this move from the same preMoveFenFull
        if (m.variations && m.variations.length > 0) {
          for (const varLine of m.variations) {
            walk(varLine, preMoveFenFull, curPly, curPathUci, curPathSan, false, curInTrap, rootFen);
          }
        }

        const notation = m.notation?.notation?.trim() || '';
        if (!notation || notation === '--' || notation === 'Z0') {
          console.warn(
            `[pgnGraph] Skipping null/empty move "${notation}" in chapter "${chapterName}" at ply ${curPly}.`
          );
          break;
        }

        let moveRes;
        try {
          moveRes = chess.move(notation);
        } catch (err) {
          console.warn(
            `[pgnGraph] Failed to parse move "${notation}" in chapter "${chapterName}" at ply ${curPly}.`,
            err
          );
          break;
        }
        if (!moveRes) {
          console.warn(
            `[pgnGraph] Invalid move "${notation}" in chapter "${chapterName}" at ply ${curPly}.`
          );
          break;
        }

        const uci = moveRes.from + moveRes.to + (moveRes.promotion || '');
        const san = moveRes.san;
        const nextFen = normalizeFen(chess.fen());
        const nextTurn = chess.turn() as 'w' | 'b';
        const comment = getComment(m);
        const nag = m.nag || [];
        const isTrap = isTrapMove(nag, comment);
        const edgeInTrap = curInTrap || isTrap;
        const edgeId = `${curFen}|${uci}`;

        const fromNode = nodes.get(curFen)!;
        let existingEdge = fromNode.edges.find((e) => e.id === edgeId);
        if (!existingEdge) {
          existingEdge = {
            id: edgeId,
            fromFen: curFen,
            toFen: nextFen,
            san,
            uci,
            color: turnBefore,
            comment,
            nag,
            isTrap,
            onlyInTrap: edgeInTrap,
            chapterIds: [chapterId],
            minPly: curPly,
            isMainline: inMainline,
          };
          fromNode.edges.push(existingEdge);
        } else {
          if (!existingEdge.chapterIds.includes(chapterId)) {
            existingEdge.chapterIds.push(chapterId);
          }
          if (!existingEdge.comment && comment) {
            existingEdge.comment = comment;
          }
          if (isTrap) existingEdge.isTrap = true;
          if (!edgeInTrap) existingEdge.onlyInTrap = false;
          if (inMainline) existingEdge.isMainline = true;
          if (curPly < existingEdge.minPly) existingEdge.minPly = curPly;
        }

        if (turnBefore === targetColor) {
          targetCards.set(edgeId, existingEdge);
          let set = allTargetMovesByFen.get(curFen);
          if (!set) {
            set = new Set<string>();
            allTargetMovesByFen.set(curFen, set);
          }
          set.add(uci);
        }

        curPathUci.push(uci);
        curPathSan.push(san);
        curPly += 1;
        curFen = nextFen;
        curInTrap = edgeInTrap;
        ensureNode(curFen, nextTurn, curPly, chapterId, rootFen, curPathUci, curPathSan);
      }
    };

    if (game.moves && game.moves.length > 0) {
      walk(game.moves, initialFen, 0, [], [], true, false, initialFen);
    }
  });

  return { targetColor, chapters, nodes, targetCards, allTargetMovesByFen };
}
