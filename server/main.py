"""
围棋助手后端服务（FastAPI）

- POST /analyze  分析局面，返回最佳候选下一手
- GET  /health   健康检查

引擎路径通过环境变量配置：
  KATAGO_PATH   katago 可执行文件路径
  KATAGO_CONFIG analysis 配置文件路径
  KATAGO_MODEL  神经网络权重路径
"""
import os
import re
import time
import urllib.request

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from puzzle_progress import router as puzzle_router
from katago_engine import KataGoEngine

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

KATAGO_PATH = os.environ.get(
    "KATAGO_PATH",
    os.path.join(BASE_DIR, "..", "engine", "opencl-win", "katago.exe"),
)
KATAGO_CONFIG = os.environ.get(
    "KATAGO_CONFIG",
    os.path.join(BASE_DIR, "..", "engine", "opencl-win", "analysis.cfg"),
)
KATAGO_MODEL = os.environ.get(
    "KATAGO_MODEL",
    os.path.join(BASE_DIR, "..", "engine", "opencl-win", "b10-transformer.bin.gz"),
)
# HumanSL 人类风格模型（可选）：默认同目录下的 humanv0.bin.gz，存在则加载
KATAGO_HUMAN_MODEL = os.environ.get(
    "KATAGO_HUMAN_MODEL",
    os.path.join(os.path.dirname(KATAGO_MODEL), "humanv0.bin.gz"),
)
if not os.path.exists(KATAGO_HUMAN_MODEL):
    KATAGO_HUMAN_MODEL = ""

# 合法的 GTP 坐标：A-T（不含 I），1-19
MOVE_RE = re.compile(r"^[A-HJ-T](1[0-9]|[1-9])$")
# 合法段位：20k~1k、1d~9d
RANK_RE = re.compile(r"^((20|1[0-9]|[1-9])k|[1-9]d)$")

engine = KataGoEngine(
    KATAGO_PATH, KATAGO_CONFIG, KATAGO_MODEL,
    human_model_path=KATAGO_HUMAN_MODEL or None,
)

# 云端 CPU 较慢时可通过环境变量限制计算量，防止网关 60s 超时
MAX_VISITS_CAP = int(os.environ.get("KATAGO_MAX_VISITS", "100000"))

app = FastAPI(title="GoAssistant API")
app.include_router(puzzle_router)


class Stone(BaseModel):
    color: str = Field(..., pattern="^[BWbw]$", description="B=黑 W=白")
    move: str = Field(..., description="GTP 坐标，如 Q16、D4")


class AnalyzeRequest(BaseModel):
    stones: list[Stone] = []
    moves: list[Stone] = []  # 试下模式：快照局面之后的有序着手（使 AI 感知打劫/禁着）
    nextPlayer: str = Field("B", pattern="^[BWbw]$", description="轮到谁下")
    komi: float = 7.5
    boardSize: int = Field(19, ge=7, le=19)
    maxVisits: int = Field(500, ge=1, le=10000)
    rank: str | None = Field(None, description="人类段位，如 5k/1d/9d；不传则用 AI 最强")
    puzzle: bool = False
    local: bool = Field(False, description="死活题模式：仅分析棋子周围局部区域")


@app.on_event("startup")
def startup():
    engine.start()


@app.get("/health")
def health():
    return {"ok": engine.is_alive(), "humanModel": engine.has_human_model()}


# ==== 临时诊断接口：探测云端能否访问指定下载源（部署稳定后可删除）====
PROBE_ALLOWED_PREFIXES = (
    "https://github.com/",
    "https://objects.githubusercontent.com/",
    "https://media.katagotraining.org/",
    "https://mirrors.nju.edu.cn/",
)


@app.get("/probe")
def probe(url: str = ""):
    if not url.startswith(PROBE_ALLOWED_PREFIXES):
        raise HTTPException(400, "url not allowed")
    req = urllib.request.Request(url, headers={"Range": "bytes=0-2047"})
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read(2048)
            return {
                "ok": True,
                "status": r.status,
                "elapsedSec": round(time.time() - t, 2),
                "gotBytes": len(data),
                "contentRange": r.headers.get("Content-Range"),
            }
    except Exception as e:
        return {"ok": False, "elapsedSec": round(time.time() - t, 2), "error": str(e)}


@app.post("/analyze")
def analyze(req: AnalyzeRequest):
    stones: list[tuple[str, str]] = []
    for s in req.stones:
        move = s.move.upper()
        if not MOVE_RE.match(move):
            raise HTTPException(400, f"非法坐标: {s.move}")
        stones.append((s.color.upper(), move))
    if req.rank and not RANK_RE.match(req.rank):
        raise HTTPException(400, f"非法段位: {req.rank}（应为 20k~1k 或 1d~9d）")
    moves: list[tuple[str, str]] = []
    for s in req.moves:
        move = s.move.upper()
        if not MOVE_RE.match(move):
            raise HTTPException(400, f"非法着手: {s.move}")
        moves.append((s.color.upper(), move))
    try:
        result = engine.analyze(
            stones=stones,
            next_player=req.nextPlayer.upper(),
            komi=req.komi,
            board_size=req.boardSize,
            max_visits=min(req.maxVisits, MAX_VISITS_CAP),
            rank=req.rank,
            local=req.local or req.puzzle,
            puzzle=req.puzzle,
            moves=moves or None,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return result


@app.get("/")
def web_app():
    return FileResponse(os.path.join(BASE_DIR, "web", "index.html"))
