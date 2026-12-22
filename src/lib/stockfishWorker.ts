import { Chess } from 'chess.js';

export interface EngineLine {
  multipv: number;
  depth: number;
  cp: number | null;
  mate: number | null;
  pvUci: string[];
}

export interface EngineEval {
  depth: number;
  cp: number | null;
  mate: number | null;
  pvUci: string[];
  bestMove: string | null;
  lines: EngineLine[];
  threatMove: string | null;
}

export function makeNullMoveFen(fen: string): string | null {
  try {
    const chess = new Chess(fen);
    if (chess.inCheck() || chess.isGameOver()) return null;
    const parts = fen.split(' ');
    if (parts.length < 4) return null;
    parts[1] = parts[1] === 'w' ? 'b' : 'w';
    parts[3] = '-';
    return parts.join(' ');
  } catch {
    return null;
  }
}

interface PendingSearch {
  id: number;
  fen: string;
  depth: number;
  showThreat: boolean;
  onEval: (ev: EngineEval) => void;
}

export class StockfishClient {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private ready = false;
  private onEvalCallback: ((ev: EngineEval) => void) | null = null;
  private currentFen = '';
  private phase: 'idle' | 'syncing' | 'main' | 'threat' = 'idle';
  private searchSeq = 0;
  private activeSearchId = 0;
  private awaitingReadyCount = 0;
  private pendingSearch: PendingSearch | null = null;
  private wantThreat = true;
  private latestLines = new Map<number, EngineLine>();
  private latestThreat: string | null = null;

  init(): Promise<void> {
    if (this.worker && this.ready) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    this.initPromise = new Promise((resolve, reject) => {
      try {
        const w = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-nnue-16-single.js`);
        this.worker = w;
        w.onmessage = (e: MessageEvent<string>) => {
          const line = typeof e.data === 'string' ? e.data : String(e.data);
          if (line === 'uciok') {
            w.postMessage('setoption name MultiPV value 2');
            w.postMessage('isready');
          } else if (line === 'readyok') {
            if (!this.ready) {
              this.ready = true;
              resolve();
              return;
            }
            this.handleReadyOk();
          } else if (line.startsWith('info depth ')) {
            this.parseInfo(line);
          } else if (line.startsWith('bestmove ')) {
            this.handleBestMove(line);
          }
        };
        w.onerror = (err) => {
          this.initPromise = null;
          reject(err);
        };
        w.postMessage('uci');
      } catch (err) {
        this.initPromise = null;
        reject(err);
      }
    });
    return this.initPromise;
  }

  private handleReadyOk() {
    this.awaitingReadyCount = Math.max(0, this.awaitingReadyCount - 1);
    if (
      this.awaitingReadyCount === 0 &&
      this.pendingSearch &&
      this.pendingSearch.id === this.searchSeq &&
      this.worker
    ) {
      const job = this.pendingSearch;
      this.pendingSearch = null;
      this.activeSearchId = job.id;
      this.currentFen = job.fen;
      this.wantThreat = job.showThreat;
      this.onEvalCallback = job.onEval;
      this.latestLines.clear();
      this.latestThreat = null;
      this.phase = 'main';
      this.worker.postMessage('setoption name MultiPV value 2');
      this.worker.postMessage(`position fen ${job.fen}`);
      this.worker.postMessage(`go depth ${job.depth}`);
    }
  }

  private emitEval() {
    if (!this.onEvalCallback || this.activeSearchId !== this.searchSeq) return;
    const sorted = Array.from(this.latestLines.values()).sort(
      (a, b) => a.multipv - b.multipv
    );
    const pv1 = sorted[0];
    if (!pv1) return;
    this.onEvalCallback({
      depth: pv1.depth,
      cp: pv1.cp,
      mate: pv1.mate,
      pvUci: pv1.pvUci,
      bestMove: pv1.pvUci[0] || null,
      lines: sorted,
      threatMove: this.latestThreat,
    });
  }

  private parseInfo(line: string) {
    if (
      !this.onEvalCallback ||
      this.activeSearchId !== this.searchSeq ||
      this.phase === 'syncing' ||
      this.phase === 'idle'
    ) {
      return;
    }
    const depthMatch = line.match(/\bdepth (\d+)/);
    const cpMatch = line.match(/\bscore cp (-?\d+)/);
    const mateMatch = line.match(/\bscore mate (-?\d+)/);
    const pvMatch = line.match(/\bpv (.+)$/);
    if (!depthMatch || (!cpMatch && !mateMatch) || !pvMatch) return;

    const multipvMatch = line.match(/\bmultipv (\d+)/);
    const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;
    const pvUci = pvMatch[1].trim().split(/\s+/);

    if (this.phase === 'threat') {
      if (multipv === 1 && pvUci[0]) {
        this.latestThreat = pvUci[0];
        this.emitEval();
      }
      return;
    }

    const depth = parseInt(depthMatch[1], 10);
    const turn = this.currentFen.split(' ')[1] || 'w';
    const sign = turn === 'b' ? -1 : 1;
    const cp = cpMatch ? parseInt(cpMatch[1], 10) * sign : null;
    const mate = mateMatch ? parseInt(mateMatch[1], 10) * sign : null;

    this.latestLines.set(multipv, {
      multipv,
      depth,
      cp,
      mate,
      pvUci,
    });
    this.emitEval();
  }

  private handleBestMove(line: string) {
    if (
      this.activeSearchId !== this.searchSeq ||
      this.phase === 'syncing' ||
      this.phase === 'idle'
    ) {
      return;
    }
    if (this.phase === 'main' && this.wantThreat && this.worker) {
      const nullFen = makeNullMoveFen(this.currentFen);
      if (nullFen) {
        this.phase = 'threat';
        this.worker.postMessage('setoption name MultiPV value 1');
        this.worker.postMessage(`position fen ${nullFen}`);
        this.worker.postMessage('go depth 10');
        return;
      }
    }
    if (this.phase === 'threat' && this.worker) {
      const parts = line.split(/\s+/);
      if (parts[1] && parts[1] !== '(none)') {
        this.latestThreat = parts[1];
        this.emitEval();
      }
      this.worker.postMessage('setoption name MultiPV value 2');
    }
    this.phase = 'idle';
  }

  analyze(
    fen: string,
    onEval: (ev: EngineEval) => void,
    options?: { depth?: number; showThreat?: boolean }
  ) {
    const depth = options?.depth ?? 14;
    const showThreat = options?.showThreat ?? true;
    const id = ++this.searchSeq;
    this.pendingSearch = { id, fen, depth, showThreat, onEval };
    this.phase = 'syncing';
    this.latestLines.clear();
    this.latestThreat = null;

    const requestSync = () => {
      if (!this.worker || this.searchSeq !== id) return;
      this.awaitingReadyCount += 1;
      this.worker.postMessage('stop');
      this.worker.postMessage('isready');
    };

    if (!this.worker || !this.ready) {
      this.init().then(requestSync);
      return;
    }
    requestSync();
  }

  stop() {
    this.searchSeq += 1;
    this.pendingSearch = null;
    this.onEvalCallback = null;
    this.phase = 'idle';
    this.worker?.postMessage('stop');
  }

  destroy() {
    this.searchSeq += 1;
    this.pendingSearch = null;
    this.awaitingReadyCount = 0;
    this.initPromise = null;
    this.onEvalCallback = null;
    this.phase = 'idle';
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
  }
}
