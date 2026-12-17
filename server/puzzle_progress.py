import json
import sqlite3
from pathlib import Path
from fastapi import APIRouter, HTTPException

router = APIRouter()
base = Path(__file__).resolve().parent
answers = json.loads((base / "puzzle_answers.json").read_text())
def database():
    db = sqlite3.connect(base / "puzzle_progress.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS solved(ip TEXT, number INTEGER, PRIMARY KEY(ip,number))")
    return db

@router.get("/puzzles/status")
def puzzle_status():
    with database() as db:
        # Share one archive across IP changes. Existing per-IP rows are merged here.
        rows = db.execute("SELECT DISTINCT number FROM solved ORDER BY number")
        return {"solved": [row[0] for row in rows], "graded": list(map(int, answers))}

@router.get("/puzzles/{number}/tree")
def puzzle_tree(number: int):
    return answers.get(str(number))

@router.post("/puzzles/{number}/complete")
def complete(number: int, moves: list[str]):
    node = answers.get(str(number), {})
    for move in moves:
        if move == "ok" or move not in node:
            raise HTTPException(400,"未命中题谱")
        node = node[move]
    if not node.get("ok"):
        raise HTTPException(400,"未完成正解")
    with database() as db:
        db.execute("INSERT OR IGNORE INTO solved VALUES(?,?)",("global",number))
    return {"ok": True}
