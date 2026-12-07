#!/usr/bin/env python3
"""AI実績を task-log.jsonl へ1件追記する。

例:
    python3 estimation/record.py \\
        --project acme-inventory --task-type feature \\
        --characteristics crud,api-integration --complexity M \\
        --wait-min 20 --hands-on-min 100 --outcome success \\
        --note "在庫一覧+検索"

待ち時間(--wait-min) と 実作業時間(--hands-on-min) を分けて記録するのが肝。
これにより「実際に手を動かした時間」と「依存待ち」を区別して見積もれる。
"""
import argparse
import json
import os
import sys
from datetime import date

LOG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "task-log.jsonl")

VALID_TASK_TYPES = [
    "requirement", "feature", "test", "design", "infra", "bugfix",
    "review", "research", "docs", "refactor", "integration", "other",
]
VALID_COMPLEXITY = ["XS", "S", "M", "L", "XL"]
VALID_OUTCOME = ["success", "partial", "rework"]
VALID_ACTOR = ["ai", "ai+human", "human"]


def next_id(project):
    """案件内で連番を振る（<project>-NNN）。"""
    n = 0
    if os.path.exists(LOG_PATH):
        with open(LOG_PATH, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if rec.get("project") == project and str(rec.get("id", "")).startswith(project + "-"):
                    try:
                        n = max(n, int(str(rec["id"]).rsplit("-", 1)[1]))
                    except (ValueError, IndexError):
                        pass
    return f"{project}-{n + 1:03d}"


def main(argv=None):
    p = argparse.ArgumentParser(description="AI実績を task-log.jsonl に追記する")
    p.add_argument("--project", required=True, help="案件名")
    p.add_argument("--task-type", required=True, choices=VALID_TASK_TYPES)
    p.add_argument("--characteristics", default="", help="特性タグをカンマ区切りで（例: crud,api-integration）")
    p.add_argument("--complexity", required=True, choices=VALID_COMPLEXITY)
    p.add_argument("--wait-min", type=float, required=True, help="待ち時間(分)")
    p.add_argument("--hands-on-min", type=float, required=True, help="実作業時間(分)")
    p.add_argument("--total-min", type=float, default=None, help="総所要(分)。省略時は wait+hands_on")
    p.add_argument("--outcome", choices=VALID_OUTCOME, default="success")
    p.add_argument("--actor", choices=VALID_ACTOR, default="ai")
    p.add_argument("--date", default=None, help="実施日 YYYY-MM-DD（省略時は本日）")
    p.add_argument("--id", default=None, help="ID（省略時は <project>-連番）")
    p.add_argument("--note", default="")
    p.add_argument("--dry-run", action="store_true", help="追記せず内容だけ表示")
    args = p.parse_args(argv)

    chars = [c.strip() for c in args.characteristics.split(",") if c.strip()]
    rec = {
        "id": args.id or next_id(args.project),
        "date": args.date or date.today().isoformat(),
        "project": args.project,
        "task_type": args.task_type,
        "characteristics": chars,
        "complexity": args.complexity,
        "wait_minutes": args.wait_min,
        "hands_on_minutes": args.hands_on_min,
        "total_minutes": args.total_min if args.total_min is not None else args.wait_min + args.hands_on_min,
        "outcome": args.outcome,
        "actor": args.actor,
        "note": args.note,
    }

    line = json.dumps(rec, ensure_ascii=False)
    if args.dry_run:
        print(line)
        return 0

    with open(LOG_PATH, "a", encoding="utf-8") as f:
        f.write(line + "\n")
    print(f"記録しました: {rec['id']}  ({rec['task_type']}/{rec['complexity']}  "
          f"待ち{rec['wait_minutes']:.0f}分 + 作業{rec['hands_on_minutes']:.0f}分)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
