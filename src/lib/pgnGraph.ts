import { parse } from '@mliebelt/pgn-parser';
import { Chess } from 'chess.js';
import type {
  ChapterInfo,
  RepertoireEdge,
  RepertoireGraph,
  RepertoireNode,
} from '../types';

export function normalizeFen(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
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

export function buildRepertoireGraph(pgnText: string): RepertoireGraph {
  const parsed = parse(pgnText, { startRule: 'games' }) as unknown as ParsedGame[];
  const nodes = new Map<string, RepertoireNode>();
  const whiteCards = new Map<string, RepertoireEdge>();
  const allWhiteMovesByFen = new Map<string, Set<string>>();
  const chapters: ChapterInfo[] = [];

  const ensureNode = (
    fen: string,
    turn: 'w' | 'b',
    ply: number,
    chapterId: string,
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
        samplePathUci: [...pathUci],
        samplePathSan: [...pathSan],
      };
      nodes.set(fen, node);
    } else {
      if (!node.chapterIds.includes(chapterId)) {
        node.chapterIds.push(chapterId);
      }
      if (ply < node.minPly) {
        node.minPly = ply;
        node.samplePathUci = [...pathUci];
        node.samplePathSan = [...pathSan];
      }
    }
    return node;
  };

  parsed.forEach((game, idx) => {
    const tags = game.tags || {};
    const chapterName =
      tags.ChapterName ||
      (tags.Event ? tags.Event.replace(/^Mayhem in the Morra:\s*/i, '') : `Chapter ${idx + 1}`);
    const chapterId = `ch-${idx + 1}-${chapterName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    const rootMovesUci: string[] = [];
    const rootChess = new Chess();
    for (const m of (game.moves || []).slice(0, 12)) {
      try {
        const res = rootChess.move(m.notation.notation);
        if (res) rootMovesUci.push(res.from + res.to + (res.promotion || ''));
      } catch {
        break;
      }
    }

    chapters.push({
      id: chapterId,
      name: chapterName,
      eco: tags.ECO || 'B21',
      opening: tags.Opening || 'Smith-Morra Gambit',
      rootMovesUci,
    });

    const walk = (
      moves: ParsedMove[],
      startFen: string,
      ply: number,
      pathUci: string[],
      pathSan: string[],
      inMainline: boolean
    ) => {
      const chess = new Chess(startFen);
      let curFen = normalizeFen(chess.fen());
      let curPly = ply;
      const curPathUci = [...pathUci];
      const curPathSan = [...pathSan];

      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const preMoveFenFull = chess.fen();
        const turnBefore = chess.turn() as 'w' | 'b';

        ensureNode(curFen, turnBefore, curPly, chapterId, curPathUci, curPathSan);

        // Process any variations branching BEFORE/AT this move from the same preMoveFenFull
        if (m.variations && m.variations.length > 0) {
          for (const varLine of m.variations) {
            walk(varLine, preMoveFenFull, curPly, curPathUci, curPathSan, false);
          }
        }

        let moveRes;
        try {
          moveRes = chess.move(m.notation.notation);
        } catch {
          break;
        }
        if (!moveRes) break;

        const uci = moveRes.from + moveRes.to + (moveRes.promotion || '');
        const san = moveRes.san;
        const nextFen = normalizeFen(chess.fen());
        const nextTurn = chess.turn() as 'w' | 'b';
        const comment = getComment(m);
        const nag = m.nag || [];
        const isTrap = isTrapMove(nag, comment);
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
          if (inMainline) existingEdge.isMainline = true;
          if (curPly < existingEdge.minPly) existingEdge.minPly = curPly;
        }

        if (turnBefore === 'w') {
          whiteCards.set(edgeId, existingEdge);
          let set = allWhiteMovesByFen.get(curFen);
          if (!set) {
            set = new Set<string>();
            allWhiteMovesByFen.set(curFen, set);
          }
          set.add(uci);
        }

        curPathUci.push(uci);
        curPathSan.push(san);
        curPly += 1;
        curFen = nextFen;
        ensureNode(curFen, nextTurn, curPly, chapterId, curPathUci, curPathSan);
      }
    };

    if (game.moves && game.moves.length > 0) {
      walk(game.moves, new Chess().fen(), 0, [], [], true);
    }
  });

  return { chapters, nodes, whiteCards, allWhiteMovesByFen };
}
