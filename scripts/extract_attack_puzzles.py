#!/usr/bin/env python3
"""
extract_attack_puzzles.py

Fast, multi-core tactical puzzle & attacking-game extractor for any chess opening PGN.
Uses unique-FEN pre-deduplication and two-pass Stockfish evaluation (shallow screen ->
deep MultiPV verification) to achieve ~8x-12x speedups on local PCs or cloud VMs.

Usage examples:
  python extract_attack_puzzles.py \
      --pgn Esserman.pgn PGNMentor.pgn \
      --out-prefix morra \
      --side white \
      --min-elo 2150 \
      --specialists Esserman Zelic Lochte Papapostolou Corbin Battaglini

  python extract_attack_puzzles.py \
      --pgn kings_gambit.pgn \
      --out-prefix kings_gambit \
      --side white \
      --min-elo 2200
"""

import argparse
import collections
import concurrent.futures
import json
import os
import shutil
import time
from pathlib import Path

import chess
import chess.engine
import chess.pgn

DEFAULT_STOCKFISH = (
    shutil.which("stockfish")
    or shutil.which("stockfish-windows-x86-64-universal.exe")
    or r"C:\Users\Allan\Projects\stockfish-windows-x86-64-universal.exe"
)


def normalize_fen(board: chess.Board) -> str:
    """Normalize FEN by stripping halfmove clock and fullmove number."""
    return " ".join(board.fen().split(" ")[:4])


def score_to_cp(score: chess.engine.PovScore, perspective: chess.Color) -> tuple[int, int | None]:
    """Return (centipawns, mate_in_n) from the target player's perspective."""
    pov = score.pov(perspective)
    if pov.is_mate():
        m = pov.mate()
        cp = 10000 - m if m > 0 else -10000 - m
        return cp, m
    return pov.score() or 0, None


def parse_elo(val: str | None) -> int | None:
    if val and val.isdigit():
        return int(val)
    return None


def classify_tabiya(moves_uci: list[str], headers: dict) -> str:
    """Build a readable move-8 tabiya label from PGN headers + move-8 structure."""
    eco = headers.get("ECO", "").strip()
    opening = headers.get("Opening", "").strip()
    variation = headers.get("Variation", "").strip()

    board = chess.Board()
    sans = []
    for u in moves_uci[:16]:
        m = chess.Move.from_uci(u)
        sans.append(board.san(m))
        board.push(m)

    # Create a compact move-4/5 signature (e.g., "1.e4 c5 2.d4 cxd4 3.c3 dxc3 4.Nxc3 Nc6")
    sig_plies = min(8, len(sans))
    sig_parts = []
    for i in range(0, sig_plies, 2):
        move_num = (i // 2) + 1
        w_san = sans[i]
        b_san = sans[i + 1] if i + 1 < sig_plies else ""
        sig_parts.append(f"{move_num}.{w_san} {b_san}".strip())
    sig = " ".join(sig_parts)

    if opening and variation:
        base = f"{opening}: {variation}"
    elif opening:
        base = f"{opening} ({sig})"
    else:
        base = sig

    return f"{eco} - {base}" if eco else base


def load_filtered_games(
    pgn_paths: list[str],
    target_color: chess.Color,
    min_elo: int,
    specialists: tuple[str, ...],
    min_plies: int,
    max_scan_ply: int,
) -> list[dict]:
    """Load games from one or more PGNs and apply metadata/hygiene filters."""
    target_result = "1-0" if target_color == chess.WHITE else "0-1"
    kept = []

    for path in pgn_paths:
        source_name = Path(path).name
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            idx = 0
            while True:
                game = chess.pgn.read_game(f)
                if game is None:
                    break
                idx += 1
                h = game.headers

                if h.get("Result") != target_result:
                    continue
                if h.get("Termination") == "Time forfeit":
                    continue

                moves = list(game.mainline_moves())
                if len(moves) < min_plies:
                    continue

                white = h.get("White", "")
                black = h.get("Black", "")
                w_elo = parse_elo(h.get("WhiteElo"))
                b_elo = parse_elo(h.get("BlackElo"))

                player_name = white if target_color == chess.WHITE else black
                player_elo = w_elo if target_color == chess.WHITE else b_elo
                opp_elo = b_elo if target_color == chess.WHITE else w_elo

                is_specialist = any(s.lower() in player_name.lower() for s in specialists)
                elo_ok = (player_elo is not None and player_elo >= min_elo) and (
                    opp_elo is None or opp_elo >= (min_elo - 50)
                )

                if not is_specialist and not elo_ok:
                    continue

                # Precompute board FENs & SANs once in Python (very fast, avoids re-walking later)
                board = chess.Board()
                moves_uci = []
                sans = []
                norm_fens = []
                full_fens = []

                for ply, move in enumerate(moves):
                    if ply <= max_scan_ply + 2:
                        norm_fens.append(normalize_fen(board))
                        full_fens.append(board.fen())
                        sans.append(board.san(move))
                    moves_uci.append(move.uci())
                    board.push(move)

                move8_norm = norm_fens[16] if len(norm_fens) > 16 else norm_fens[-1]

                kept.append({
                    "source": source_name,
                    "is_specialist": is_specialist,
                    "game_index": idx,
                    "headers": dict(h),
                    "white": white,
                    "black": black,
                    "whiteElo": w_elo,
                    "blackElo": b_elo,
                    "date": h.get("Date", ""),
                    "eco": h.get("ECO", ""),
                    "opening_tabiya": classify_tabiya(moves_uci, dict(h)),
                    "move8_norm_fen": move8_norm,
                    "moves_uci": moves_uci,
                    "sans": sans,
                    "norm_fens": norm_fens,
                    "full_fens": full_fens,
                })

    return kept


def pass1_eval_fens(
    fen_items: list[tuple[str, str]],
    stockfish_path: str,
    depth: int,
    target_color: chess.Color,
) -> dict[str, tuple[int, int | None]]:
    """Worker: run shallow MultiPV=1 evaluation on a batch of unique FENs."""
    engine = chess.engine.SimpleEngine.popen_uci(stockfish_path)
    engine.configure({"Threads": 1, "Hash": 64})
    limit = chess.engine.Limit(depth=depth)
    out = {}
    try:
        for norm_fen, full_fen in fen_items:
            board = chess.Board(full_fen)
            info = engine.analyse(board, limit, multipv=1)
            out[norm_fen] = score_to_cp(info[0]["score"], target_color)
    finally:
        engine.quit()
    return out


def tag_motifs(
    trigger_fen: str,
    solution_uci: list[str],
    end_mate: int | None,
    target_color: chess.Color,
    motif_style: str = "morra",
) -> list[str]:
    """Tag tactical attacking motifs."""
    motifs = set()
    board = chess.Board(trigger_fen)
    opp_color = not target_color

    # Key focal squares relative to target color
    f7_sq = chess.F7 if target_color == chess.WHITE else chess.F2
    h7_sq = chess.H7 if target_color == chess.WHITE else chess.H2
    d5_sq = chess.D5 if target_color == chess.WHITE else chess.D4
    c6_sq = chess.C6 if target_color == chess.WHITE else chess.C3
    d6_sq = chess.D6 if target_color == chess.WHITE else chess.D3
    e5_sqs = (chess.E5, chess.E6) if target_color == chess.WHITE else (chess.E4, chess.E3)
    infiltration_ranks = (6, 7) if target_color == chess.WHITE else (0, 1)

    for ply_idx, u in enumerate(solution_uci):
        move = chess.Move.from_uci(u)
        piece = board.piece_at(move.from_square)

        if board.turn == target_color and piece is not None:
            pt = piece.piece_type
            to_sq = move.to_square

            if motif_style == "morra":
                if pt == chess.KNIGHT and to_sq == d5_sq and board.is_attacked_by(opp_color, d5_sq):
                    motifs.add("Nd5-Sacrifice")
                if pt != chess.PAWN and to_sq in (f7_sq, h7_sq) and board.is_attacked_by(opp_color, to_sq):
                    motifs.add("f7-h7-Sacrifice")
                if pt == chess.ROOK and to_sq == c6_sq and board.is_capture(move):
                    motifs.add("c6-Exchange-Sac")
                if pt == chess.PAWN and to_sq in e5_sqs:
                    motifs.add("e5-Break-Attack")
                if pt in (chess.ROOK, chess.QUEEN) and (
                    chess.square_rank(to_sq) in infiltration_ranks
                    or (pt == chess.QUEEN and to_sq == d6_sq)
                ):
                    motifs.add("File-Infiltration")
            else:
                if pt == chess.KNIGHT and to_sq == d5_sq and board.is_attacked_by(opp_color, d5_sq):
                    motifs.add("Central-Outpost-Sacrifice")
                if pt != chess.PAWN and to_sq in (f7_sq, h7_sq) and board.is_attacked_by(opp_color, to_sq):
                    motifs.add("King-Shield-Sacrifice")
                if pt == chess.ROOK and board.is_capture(move):
                    captured = board.piece_at(to_sq)
                    if captured and captured.piece_type in (chess.KNIGHT, chess.BISHOP):
                        if to_sq == c6_sq or board.is_attacked_by(opp_color, to_sq):
                            motifs.add("Exchange-Sacrifice")
                if pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
                    if board.is_attacked_by(opp_color, to_sq) and not board.is_capture(move):
                        motifs.add("Piece-Sacrifice")
                if pt == chess.PAWN and to_sq in e5_sqs:
                    motifs.add("Central-Pawn-Break")
                if pt in (chess.ROOK, chess.QUEEN) and (
                    chess.square_rank(to_sq) in infiltration_ranks
                    or (pt == chess.QUEEN and to_sq == d6_sq)
                ):
                    motifs.add("File-Infiltration")
                board.push(move)
                if board.is_check() and ply_idx == 0:
                    motifs.add("Forcing-Check-Attack")
                continue

        board.push(move)

    if board.is_checkmate() or (end_mate is not None and 0 < end_mate <= 5):
        motifs.add("Mating-Attack")

    if not motifs and motif_style != "morra":
        motifs.add("Tactical-Blow")

    return sorted(motifs)


def pass2_verify_candidates(
    candidates: list[dict],
    stockfish_path: str,
    depth: int,
    target_color: chess.Color,
    min_eval_after: int,
    min_pv_gap: int,
    motif_style: str = "morra",
) -> list[dict]:
    """Worker: verify Pass-1 candidate triggers with MultiPV=2 and extract forced lines."""
    engine = chess.engine.SimpleEngine.popen_uci(stockfish_path)
    engine.configure({"Threads": 1, "Hash": 64})
    limit = chess.engine.Limit(depth=depth)
    verified = []

    try:
        for cand in candidates:
            game = cand["game"]
            # Try each candidate ply in this game in chronological order until one verifies
            for ply, prev_cp in cand["candidate_plies"]:
                trigger_fen = game["full_fens"][ply]
                trigger_norm = game["norm_fens"][ply]
                played_move = chess.Move.from_uci(game["moves_uci"][ply])

                board = chess.Board(trigger_fen)
                info = engine.analyse(board, limit, multipv=2)
                pv1 = info[0]
                if not pv1.get("pv") or pv1["pv"][0] != played_move:
                    continue

                cp1, mate1 = score_to_cp(pv1["score"], target_color)
                cp2, mate2 = (
                    score_to_cp(info[1]["score"], target_color)
                    if len(info) > 1
                    else (cp1 - 500, None)
                )

                is_winning = cp1 >= min_eval_after or (mate1 is not None and mate1 > 0)
                is_unique = (cp1 - cp2) >= min_pv_gap or (
                    mate1 is not None and mate1 > 0 and (mate2 is None or mate2 <= 0)
                )
                if not (is_winning and is_unique):
                    continue

                # Extract 3-to-8 ply forced tactical sequence
                sol_board = board.copy()
                sol_san = []
                sol_uci = []

                sol_san.append(sol_board.san(played_move))
                sol_uci.append(played_move.uci())
                sol_board.push(played_move)

                end_mate = mate1
                while len(sol_uci) < 8 and not sol_board.is_game_over():
                    if sol_board.turn != target_color:
                        opp_info = engine.analyse(sol_board, limit, multipv=1)
                        if not opp_info[0].get("pv"):
                            break
                        om = opp_info[0]["pv"][0]
                        sol_san.append(sol_board.san(om))
                        sol_uci.append(om.uci())
                        sol_board.push(om)
                    else:
                        att_info = engine.analyse(sol_board, limit, multipv=2)
                        apv1 = att_info[0]
                        acp1, am1 = score_to_cp(apv1["score"], target_color)
                        acp2, am2 = (
                            score_to_cp(att_info[1]["score"], target_color)
                            if len(att_info) > 1
                            else (acp1 - 500, None)
                        )
                        still_forced = (acp1 - acp2) >= int(min_pv_gap * 0.8) or (
                            am1 is not None and am1 > 0 and (am2 is None or am2 <= 0 or am1 < am2)
                        )
                        if not still_forced or not apv1.get("pv"):
                            break
                        am = apv1["pv"][0]
                        sol_san.append(sol_board.san(am))
                        sol_uci.append(am.uci())
                        sol_board.push(am)
                        end_mate = am1

                # End sequence on attacker's move (unless checkmate/stalemate)
                if len(sol_uci) % 2 == 0 and not sol_board.is_game_over():
                    sol_uci.pop()
                    sol_san.pop()

                if not (3 <= len(sol_uci) <= 8):
                    continue

                motifs = tag_motifs(trigger_fen, sol_uci, end_mate, target_color, motif_style)
                move_prefix = f"{board.fullmove_number}." if target_color == chess.WHITE else f"{board.fullmove_number}..."
                trigger_move_san = f"{move_prefix} {game['sans'][ply]}"

                verified.append({
                    "source": game["source"],
                    "is_specialist": game["is_specialist"],
                    "headers": game["headers"],
                    "white": game["white"],
                    "black": game["black"],
                    "whiteElo": game["whiteElo"],
                    "blackElo": game["blackElo"],
                    "date": game["date"],
                    "eco": game["eco"],
                    "opening_tabiya": game["opening_tabiya"],
                    "move8_norm_fen": game["move8_norm_fen"],
                    "moves_uci": game["moves_uci"],
                    "game_moves": game["sans"][:ply],
                    "trigger_fen": trigger_fen,
                    "trigger_norm_fen": trigger_norm,
                    "trigger_move": trigger_move_san,
                    "solution_san": sol_san,
                    "solution_uci": sol_uci,
                    "motifs": motifs,
                    "eval_swing": {
                        "before_cp": prev_cp,
                        "after_cp": cp1,
                        "after_mate": mate1,
                        "second_best_cp": cp2,
                    },
                })
                break  # Keep earliest valid trigger per game
    finally:
        engine.quit()

    return verified


def main():
    parser = argparse.ArgumentParser(description="Fast two-pass chess attacking puzzle extractor.")
    parser.add_argument("--pgn", nargs="+", required=True, help="Input PGN file path(s).")
    parser.add_argument("--out-prefix", default="opening", help="Output prefix (<prefix>_puzzles.json & <prefix>_attack_database.pgn).")
    parser.add_argument("--out-dir", default=".", help="Directory to write output files.")
    parser.add_argument("--side", choices=["white", "black"], default="white", help="Attacking side to extract puzzles for.")
    parser.add_argument("--min-elo", type=int, default=2150, help="Minimum rating for non-specialist games.")
    parser.add_argument("--specialists", nargs="*", default=[], help="Player surnames to always include regardless of Elo.")
    parser.add_argument("--min-moves", type=int, default=14, help="Minimum full moves in game.")
    parser.add_argument("--max-scan-move", type=int, default=30, help="Maximum full move to scan for triggers.")
    parser.add_argument("--tabiya-cap", type=int, default=65, help="Max puzzles per move-8 position.")
    parser.add_argument("--max-puzzles", type=int, default=450, help="Target max puzzles in final dataset.")
    parser.add_argument("--pass1-depth", type=int, default=9, help="Shallow screening depth.")
    parser.add_argument("--pass2-depth", type=int, default=13, help="Deep MultiPV verification depth.")
    parser.add_argument("--motif-style", choices=["morra", "generic"], default="morra", help="Motif tag naming style.")
    parser.add_argument("--workers", type=int, default=min(12, os.cpu_count() or 4), help="Parallel Stockfish workers.")
    parser.add_argument("--stockfish", default=DEFAULT_STOCKFISH, help="Path to Stockfish executable.")
    args = parser.parse_args()

    if not args.stockfish or not os.path.exists(args.stockfish):
        raise FileNotFoundError(f"Stockfish binary not found at: {args.stockfish}")

    t0 = time.time()
    target_color = chess.WHITE if args.side == "white" else chess.BLACK
    min_plies = args.min_moves * 2
    max_scan_ply = args.max_scan_move * 2

    print(f"[1/4] Loading & filtering PGNs (side={args.side}, min_elo={args.min_elo})...", flush=True)
    games = load_filtered_games(
        pgn_paths=args.pgn,
        target_color=target_color,
        min_elo=args.min_elo,
        specialists=tuple(args.specialists),
        min_plies=min_plies,
        max_scan_ply=max_scan_ply,
    )
    print(f"      Surviving games after metadata filter: {len(games)}", flush=True)
    if not games:
        print("No games matched the filter criteria. Exiting.")
        return

    # Collect all unique normalized FENs needed for Pass 1 (plies 15..max_scan_ply+1)
    unique_fens: dict[str, str] = {}
    for g in games:
        end_ply = min(len(g["norm_fens"]), max_scan_ply + 2)
        for ply in range(15, end_ply):
            nf = g["norm_fens"][ply]
            if nf not in unique_fens:
                unique_fens[nf] = g["full_fens"][ply]

    fen_list = list(unique_fens.items())
    print(
        f"[2/4] Pass 1: Evaluating {len(fen_list)} unique positions at depth={args.pass1_depth} "
        f"across {args.workers} workers...",
        flush=True,
    )

    chunk_size = max(50, (len(fen_list) + (args.workers * 4) - 1) // (args.workers * 4))
    fen_chunks = [fen_list[i : i + chunk_size] for i in range(0, len(fen_list), chunk_size)]

    fen_evals: dict[str, tuple[int, int | None]] = {}
    with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as ex:
        futures = [
            ex.submit(pass1_eval_fens, chunk, args.stockfish, args.pass1_depth, target_color)
            for chunk in fen_chunks
        ]
        for idx, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            fen_evals.update(fut.result())
            if idx % 4 == 0 or idx == len(fen_chunks):
                print(
                    f"      Pass 1 progress: {idx}/{len(fen_chunks)} chunks "
                    f"({len(fen_evals)}/{len(fen_list)} FENs, {time.time() - t0:.1f}s)",
                    flush=True,
                )

    # Identify candidate trigger plies per game from Pass 1 scores
    pass2_candidates = []
    for g in games:
        cand_plies = []
        end_ply = min(len(g["norm_fens"]) - 1, max_scan_ply + 1)
        for ply in range(16, end_ply):
            # Attacker's turn
            is_attacker_turn = (ply % 2 == 0) if target_color == chess.WHITE else (ply % 2 == 1)
            if not is_attacker_turn:
                continue

            # Compare eval BEFORE opponent's last move (ply - 1) vs AFTER opponent's move (ply, attacker to move)
            before_eval = fen_evals.get(g["norm_fens"][ply - 1])
            after_eval = fen_evals.get(g["norm_fens"][ply])
            if not before_eval or not after_eval:
                continue

            b_cp, b_mate = before_eval
            a_cp, a_mate = after_eval

            # Competitive before opponent's move (-50 to +130 cp), sharply winning at attacker's turn (>= +220 cp or mate)
            if b_mate is None and -50 <= b_cp <= 130:
                if a_cp >= 220 or (a_mate is not None and a_mate > 0):
                    cand_plies.append((ply, b_cp))

        if cand_plies:
            pass2_candidates.append({"game": g, "candidate_plies": cand_plies})

    print(
        f"[3/4] Pass 2: Verifying {len(pass2_candidates)} games with MultiPV=2 at depth={args.pass2_depth}...",
        flush=True,
    )

    cand_batch_size = max(1, (len(pass2_candidates) + (args.workers * 3) - 1) // (args.workers * 3))
    cand_batches = [
        pass2_candidates[i : i + cand_batch_size]
        for i in range(0, len(pass2_candidates), cand_batch_size)
    ]

    verified_all = []
    with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as ex:
        futures = [
            ex.submit(
                pass2_verify_candidates,
                batch,
                args.stockfish,
                args.pass2_depth,
                target_color,
                250,
                150,
                args.motif_style,
            )
            for batch in cand_batches
        ]
        for idx, fut in enumerate(concurrent.futures.as_completed(futures), 1):
            verified_all.extend(fut.result())
            print(
                f"      Pass 2 progress: {idx}/{len(cand_batches)} batches "
                f"({len(verified_all)} verified puzzles, {time.time() - t0:.1f}s)",
                flush=True,
            )

    # Sort: specialists first, then by player rating descending
    verified_all.sort(
        key=lambda p: (
            1 if p["is_specialist"] else 0,
            (p["whiteElo"] or 0) if target_color == chess.WHITE else (p["blackElo"] or 0),
            (p["blackElo"] or 0) if target_color == chess.WHITE else (p["whiteElo"] or 0),
        ),
        reverse=True,
    )

    # Deduplicate by trigger FEN and balance by move-8 tabiya
    seen_fens = set()
    tabiya_counts = collections.Counter()
    final_puzzles = []

    for p in verified_all:
        if len(final_puzzles) >= args.max_puzzles:
            break
        tf = p["trigger_norm_fen"]
        if tf in seen_fens:
            continue
        m8 = p["move8_norm_fen"]
        if tabiya_counts[m8] >= args.tabiya_cap:
            continue
        seen_fens.add(tf)
        tabiya_counts[m8] += 1
        final_puzzles.append(p)

    # Write outputs
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_pgn = out_dir / f"{args.out_prefix}_attack_database.pgn"
    out_json = out_dir / f"{args.out_prefix}_puzzles.json"

    json_records = []
    with open(out_pgn, "w", encoding="utf-8") as pgn_out:
        for idx, p in enumerate(final_puzzles, 1):
            game = chess.pgn.Game()
            for k, v in p["headers"].items():
                game.headers[k] = v
            game.headers["PuzzleFEN"] = p["trigger_fen"]
            game.headers["Motif"] = ", ".join(p["motifs"])
            game.headers["TriggerMove"] = p["trigger_move"]

            node = game
            for u in p["moves_uci"]:
                node = node.add_variation(chess.Move.from_uci(u))

            exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=False)
            pgn_out.write(game.accept(exporter) + "\n\n")

            json_records.append({
                "id": idx,
                "side": args.side,
                "white": p["white"],
                "black": p["black"],
                "whiteElo": p["whiteElo"],
                "blackElo": p["blackElo"],
                "date": p["date"],
                "source": p["source"],
                "opening_tabiya": p["opening_tabiya"],
                "motifs": p["motifs"],
                "game_moves": p["game_moves"],
                "trigger_fen": p["trigger_fen"],
                "solution_san": p["solution_san"],
                "solution_uci": p["solution_uci"],
                "eval_swing": p["eval_swing"],
            })

    with open(out_json, "w", encoding="utf-8") as json_out:
        json.dump(json_records, json_out, indent=2)

    print(f"\n[4/4] Done in {time.time() - t0:.1f}s! Wrote {len(final_puzzles)} puzzles:", flush=True)
    print(f"      -> {out_pgn}")
    print(f"      -> {out_json}")

    # Summary tables
    by_source = collections.Counter(p["source"] for p in final_puzzles)
    by_opening = collections.Counter(p["opening_tabiya"] for p in final_puzzles)
    by_motif = collections.Counter(m for p in final_puzzles for m in p["motifs"])

    print("\n=== SUMMARY BY SOURCE ===")
    for src, cnt in by_source.most_common():
        print(f"  {src:<28} {cnt:4d}")

    print("\n=== SUMMARY BY OPENING VARIATION (TOP 15) ===")
    for op, cnt in by_opening.most_common(15):
        print(f"  {op:<55} {cnt:4d}")

    print("\n=== SUMMARY BY MOTIF ===")
    for mot, cnt in by_motif.most_common():
        print(f"  {mot:<28} {cnt:4d}")


if __name__ == "__main__":
    main()