"""
KataGo analysis engine wrapper.

启动一个常驻的 KataGo analysis 子进程，通过 stdin/stdout 的 JSON 协议与其通信。
协议文档见 KataGo/docs/Analysis_Engine.md
"""
import json
import os
import random
import subprocess
import tempfile
import threading


import json
import os
import subprocess
import tempfile
import threading

GTP_LETTERS = "ABCDEFGHJKLMNOPQRST"  # 无 I


def _policy_index_to_move(i: int, size: int) -> str:
    """policy 数组下标 -> GTP 坐标（行优先，从左上角 A19 开始，最后一个值是 pass）"""
    if i >= size * size:
        return "pass"
    x = i % size
    y = i // size
    return GTP_LETTERS[x] + str(size - y)


class KataGoEngine:
    def __init__(self, katago_path: str, config_path: str, model_path: str,
                 human_model_path: str | None = None):
        self.katago_path = katago_path
        self.config_path = config_path
        self.model_path = model_path
        # HumanSL 人类风格模型（可选）：加载后可通过 humanSLProfile 模拟不同段位人类棋手
        self.human_model_path = human_model_path or None
        self._proc: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self._counter = 0

    def start(self):
        """启动引擎进程（首次启动会做 OpenCL/后端调优，可能耗时数分钟）"""
        if self.is_alive():
            return
        cmd = [
            self.katago_path,
            "analysis",
            "-config", self.config_path,
            "-model", self.model_path,
        ]
        if self.human_model_path:
            cmd += ["-human-model", self.human_model_path]
        workdir = os.path.dirname(os.path.abspath(self.katago_path))
        # 引擎日志：stderr 写入临时文件，出错时便于诊断
        self._log_path = os.path.join(tempfile.gettempdir(), "katago_engine.log")
        self._log_file = open(self._log_path, "a", encoding="utf-8", errors="replace")
        self._proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self._log_file,
            cwd=workdir,
            bufsize=1,
            universal_newlines=True,
            encoding="utf-8",
        )

    def is_alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def has_human_model(self) -> bool:
        return bool(self.human_model_path)

    def analyze(
        self,
        stones: list[tuple[str, str]],
        next_player: str = "B",
        komi: float = 7.5,
        board_size: int = 19,
        max_visits: int = 500,
        rules: str = "chinese",
        rank: str | None = None,
        local: bool = False,
        puzzle: bool = False,
        moves: list[tuple[str, str]] | None = None,
    ) -> dict:
        """
        分析给定局面。

        stones: [(color, move)] 如 [("B","Q16"),("W","D4")]，color 为 "B"/"W"
        next_player: "B" 或 "W"，轮到谁下
        rank: 如 "5k"/"1d"/"9d"，传入时使用 HumanSL 模型模拟该段位人类棋手的下法
        返回: {
            "winrate": float,   # 黑方胜率（主模型，cfg 中 reportAnalysisWinratesAs=BLACK）
            "scoreLead": float, # 黑方领先目数
            "visits": int,
            "moves": [{move, winrate, scoreLead, visits, order, pv}],  # AI 最强候选点
            "humanMoves": [{move, prob}],  # 仅 rank 模式：该段位人类最可能的下法
        }
        """
        if rank and not self.human_model_path:
            raise ValueError("未加载人类风格模型，无法使用段位模式")
        if not self.is_alive():
            self.start()
        assert self._proc is not None and self._proc.stdin and self._proc.stdout

        with self._lock:
            query = {
                "id": "",
                "initialStones": [[c, m] for c, m in stones],
                # 试下模式传入有序着手，使引擎正确感知打劫/禁着
                "moves": [[c, m] for c, m in moves] if moves else [],
                "initialPlayer": next_player,
                "rules": rules,
                "komi": komi,
                "boardXSize": board_size,
                "boardYSize": board_size,
                "maxVisits": max_visits,
                "includeOwnership": True,  # 势力范围（局势图用）
            }
            if rank:
                # HumanSL：rank_20k ~ rank_9d（现代开局风格）
                query["overrideSettings"] = {"humanSLProfile": f"rank_{rank}", "ignorePreRootHistory": False}
                query["includePolicy"] = True
            # 死活题模式：把双方搜索范围限制在棋子包围盒外扩 2 路的局部区域内，防止脱先
            region_set = None
            all_stones = [(c, mv) for c, mv in [*stones, *(moves or [])] if mv.lower() != "pass"]
            if local and all_stones:
                xs, ys = [], []
                for _, mv in (stones if puzzle and stones else all_stones):
                    xs.append(GTP_LETTERS.index(mv[0].upper()))
                    ys.append(board_size - int(mv[1:]))
                margin = 1 if puzzle else 2
                x0 = max(min(xs) - margin, 0)
                x1 = min(max(xs) + margin, board_size - 1)
                y0 = max(min(ys) - margin, 0)
                y1 = min(max(ys) + margin, board_size - 1)
                region = [
                    GTP_LETTERS[x] + str(board_size - y)
                    for x in range(x0, x1 + 1)
                    for y in range(y0, y1 + 1)
                ]
                if puzzle and moves:
                    # Keep recommended replies near the last move or an original
                    # stone of the side to play, inside the fixed problem bounds.
                    last_color, last_move = moves[-1]
                    anchors = [mv for color, mv in stones if color != last_color]
                    if last_move != "pass":
                        anchors.append(last_move)
                    points = [(GTP_LETTERS.index(mv[0]), int(mv[1:])) for mv in anchors]
                    close = [mv for mv in region if any(
                        abs(GTP_LETTERS.index(mv[0]) - x) + abs(int(mv[1:]) - y) <= 2
                        for x, y in points)]
                    if close:
                        side = "W" if last_color == "B" else "B"
                        query["allowMoves"] = [
                            {"player": side, "moves": close, "untilDepth": 1},
                            {"player": last_color, "moves": region, "untilDepth": 100},
                        ]
                region_set = set(region)
                if "allowMoves" not in query:
                    query["allowMoves"] = [
                        {"player": "B", "moves": region, "untilDepth": 100},
                    {"player": "W", "moves": region, "untilDepth": 100},
                ]
            white_defense = puzzle and moves and moves[-1][0] == "B"
            if white_defense:
                query["includeMovesOwnership"] = True
            resp = self._query_once(query)
            if "error" in resp:
                raise ValueError(f"KataGo error: {resp['error']}")
            # 盘面占用（含试下着法），用于数子统计
            occupied = {}
            for c, mv in all_stones:
                x = GTP_LETTERS.index(mv[0].upper())
                y = board_size - int(mv[1:])
                occupied[(x, y)] = c.upper()
            result = self._parse(resp, board_size, region_set, occupied)
            if white_defense:
                # Black-positive ownership on the original problem stones measures
                # both survival of white groups and pressure on black groups.
                targets = [int(board_size - int(m[1:])) * board_size + GTP_LETTERS.index(m[0])
                           for _, m in stones]
                infos = {m["move"]: m for m in resp.get("moveInfos", [])}
                def local_score(candidate):
                    values = infos[candidate["move"]].get("ownership", [])
                    if not targets or len(values) != board_size ** 2:
                        return 0
                    return sum(values[i] for i in targets)
                result["moves"].sort(key=local_score)
            return result

    def _query_once(self, query: dict) -> dict:
        """发送一条查询并等待最终结果（调用方需持有 _lock）"""
        assert self._proc is not None and self._proc.stdin and self._proc.stdout
        self._counter += 1
        query_id = f"q{self._counter}"
        query["id"] = query_id
        self._proc.stdin.write(json.dumps(query) + "\n")
        self._proc.stdin.flush()
        while True:
            line = self._proc.stdout.readline()
            if not line:
                raise RuntimeError(
                    "KataGo engine terminated unexpectedly. " + self._log_tail()
                )
            line = line.strip()
            if not line:
                continue
            try:
                resp = json.loads(line)
            except json.JSONDecodeError:
                continue
            if resp.get("id") != query_id:
                continue
            if "error" in resp:
                return resp
            if resp.get("isDuringSearch"):
                continue  # 搜索中间结果，继续等
            return resp

    def _log_tail(self, n: int = 800) -> str:
        try:
            self._log_file.flush()
            with open(self._log_path, "r", encoding="utf-8", errors="replace") as f:
                return f.read()[-n:]
        except Exception:
            return ""

    @staticmethod
    def _parse(resp: dict, board_size: int = 19,
               region_set: set | None = None,
               occupied: dict | None = None) -> dict:
        root = resp.get("rootInfo", {})
        move_infos = resp.get("moveInfos", [])
        # moveInfos 已按 order（推荐度）排序，取前 5
        moves = [
            {
                "move": mi.get("move"),
                "winrate": mi.get("winrate"),
                "scoreLead": mi.get("scoreLead"),
                "visits": mi.get("visits"),
                "order": mi.get("order"),
                "pv": mi.get("pv", []),
            }
            for mi in move_infos[:5]
            if mi.get("move") != "pass"
        ]
        result = {
            "winrate": root.get("winrate"),
            "scoreLead": root.get("scoreLead"),
            "visits": root.get("visits"),
            "moves": moves,
            # 引擎认为最佳着手是停着（终局信号，对弈模式据此应停着）
            "aiPass": bool(move_infos and move_infos[0].get("move") == "pass"),
        }
        # The configured engine reports every winrate from Black's perspective.
        candidates = [m for m in move_infos if m.get("winrate") is not None]
        if candidates:
            for color, select in (("B", max), ("W", min)):
                best = select(candidates, key=lambda m: m["winrate"])
                result.setdefault("bestByWinrate", {})[color] = {
                    key: best.get(key) for key in ("move", "winrate", "scoreLead")
                }
        # HumanSL 人类策略（rank 模式时存在）：概率从高到低取前 5
        # 死活题模式下只在局部区域内的着法中取（人类全盘 top5 可能全在区域外，
        # 必须在完整概率分布里按区域过滤，否则区域着法概率再合理也会被丢弃）
        human_policy = resp.get("humanPolicy")
        if human_policy:
            human_moves = []
            for i in sorted(range(len(human_policy)), key=lambda i: -human_policy[i]):
                prob = human_policy[i]
                if prob is None or prob < 0:
                    continue
                move = _policy_index_to_move(i, board_size)
                if move == "pass" or (region_set and move not in region_set):
                    continue
                human_moves.append({"move": move, "prob": round(prob, 4)})
                if len(human_moves) >= 5:
                    break
            if human_moves:
                result["humanMoves"] = human_moves
                # 按官方推荐方式模拟该段位：从完整概率分布中按概率随机抽样（温度 1.0）
                # 而非每手都取 argmax（argmax 会让低段位棋手“每手都超常发挥”，显著偏强）
                result["chosenMove"] = _sample_human_move(human_policy, board_size, region_set)
                result["aiPass"] = result["chosenMove"] == "pass"
        # 势力范围（-1 白 ~ +1 黑，长度 boardYSize*boardXSize）
        ownership = resp.get("ownership")
        if ownership is not None:
            result["ownership"] = ownership
            # 数子统计（中国规则）：子 + 空点归属（|归属| > 0.5 才算，避免边界误判）
            if occupied is not None:
                b_st = w_st = b_ter = w_ter = neutral = 0
                for y in range(board_size):
                    for x in range(board_size):
                        c = occupied.get((x, y))
                        if c == "B":
                            b_st += 1
                        elif c == "W":
                            w_st += 1
                        else:
                            v = ownership[y * board_size + x]
                            if v is None or abs(v) <= 0.5:
                                neutral += 1
                            elif v > 0:
                                b_ter += 1
                            else:
                                w_ter += 1
                result["areaScore"] = {
                    "blackStones": b_st,
                    "whiteStones": w_st,
                    "blackTerritory": b_ter,
                    "whiteTerritory": w_ter,
                    "blackArea": b_st + b_ter,
                    "whiteArea": w_st + w_ter,
                    "neutral": neutral,
                }
        return result


def _sample_human_move(human_policy: list, board_size: int,
                       allowed: set | None = None) -> str | None:
    """按 humanPolicy 概率分布抽样一手（含停着，排除非法点及局部分析范围外的点）。"""
    weights = []
    indexes = []
    for i, p in enumerate(human_policy):
        if p is None or p <= 0:
            continue
        if allowed is not None and _policy_index_to_move(i, board_size) not in allowed:
            continue
        indexes.append(i)
        weights.append(p)
    if not indexes:
        return None
    choice = random.choices(indexes, weights=weights, k=1)[0]
    return _policy_index_to_move(choice, board_size)
