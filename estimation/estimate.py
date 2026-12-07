#!/usr/bin/env python3
"""過去のAI実績(task-log.jsonl)から工数を見積もる。

考え方:
  - 同じ「タスク種別 × 規模」の実績を母集団にする。
  - 特性タグ(characteristics)の重なりが大きい実績を優先し、なければ広げてフォールバックする。
  - 待ち時間 と 実作業時間 を分けて統計を出す（p50/p80）。
  - サンプル数から信頼度を出す。少数なら「要注意」。

単一タスクの見積り:
    python3 estimation/estimate.py --task-type feature \\
        --characteristics crud,api-integration --complexity M

案件まるごとの見積り（タスク一覧のJSONから合計）:
    python3 estimation/estimate.py --batch estimation/plan.example.json

JSON出力（他ツール連携用）:
    python3 estimation/estimate.py --task-type feature --complexity M --json
"""
import argparse
import json
import os
import sys

LOG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "task-log.jsonl")


# ---- データ読み込み -------------------------------------------------------

def load_records(path=LOG_PATH):
    records = []
    if not os.path.exists(path):
        return records
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return records


# ---- 統計ヘルパー（stdlibのみ） -------------------------------------------

def percentile(values, pct):
    """線形補間パーセンタイル。values は数値list。"""
    if not values:
        return 0.0
    xs = sorted(values)
    if len(xs) == 1:
        return float(xs[0])
    k = (len(xs) - 1) * (pct / 100.0)
    lo = int(k)
    hi = min(lo + 1, len(xs) - 1)
    frac = k - lo
    return xs[lo] + (xs[hi] - xs[lo]) * frac


def total_of(rec):
    """総所要。total_minutes があればそれ、無ければ wait+hands_on。"""
    if rec.get("total_minutes") is not None:
        return float(rec["total_minutes"])
    return float(rec.get("wait_minutes", 0)) + float(rec.get("hands_on_minutes", 0))


# ---- マッチング -----------------------------------------------------------

def select_sample(records, task_type, complexity, characteristics):
    """母集団を段階的に絞る。使ったマッチ基準も返す（透明性のため）。"""
    chars = set(characteristics or [])

    pool = [r for r in records if r.get("task_type") == task_type]
    basis = f"task_type={task_type}"

    if complexity:
        same_cx = [r for r in pool if r.get("complexity") == complexity]
        if same_cx:
            pool = same_cx
            basis += f", complexity={complexity}"
        else:
            basis += f", complexity={complexity}(実績なし→全規模でフォールバック)"

    if chars:
        with_overlap = [r for r in pool if chars & set(r.get("characteristics", []))]
        # 特性が重なる実績が十分あれば、それに絞る。少なければ絞らずフォールバック。
        if len(with_overlap) >= 3:
            pool = with_overlap
            basis += f", characteristics∩{sorted(chars)}"
        elif with_overlap:
            pool = with_overlap
            basis += f", characteristics∩{sorted(chars)}(少数)"
        else:
            basis += f", characteristics{sorted(chars)}(重なり無し→種別/規模のみ)"

    return pool, basis


def confidence(n):
    if n == 0:
        return "実績なし"
    if n <= 3:
        return "低（サンプル少・要注意）"
    if n <= 7:
        return "中"
    return "高"


# ---- 見積り本体 -----------------------------------------------------------

def estimate_one(records, task_type, complexity=None, characteristics=None):
    pool, basis = select_sample(records, task_type, complexity, characteristics)
    n = len(pool)

    wait = [float(r.get("wait_minutes", 0)) for r in pool]
    hands = [float(r.get("hands_on_minutes", 0)) for r in pool]
    totals = [total_of(r) for r in pool]
    rework = sum(1 for r in pool if r.get("outcome") == "rework")

    return {
        "task_type": task_type,
        "complexity": complexity,
        "characteristics": characteristics or [],
        "match_basis": basis,
        "sample_size": n,
        "confidence": confidence(n),
        "rework_rate": round(rework / n, 2) if n else None,
        "hands_on": {
            "p50": round(percentile(hands, 50)),
            "p80": round(percentile(hands, 80)),
        },
        "wait": {
            "p50": round(percentile(wait, 50)),
            "p80": round(percentile(wait, 80)),
        },
        "total": {
            "p50": round(percentile(totals, 50)),
            "p80": round(percentile(totals, 80)),
        },
    }


def fmt_minutes(m):
    h, mm = divmod(int(round(m)), 60)
    return f"{h}h{mm:02d}m" if h else f"{mm}m"


def print_one(est, indent=""):
    print(f"{indent}■ {est['task_type']} / 規模 {est['complexity'] or '-'} "
          f"/ 特性 {','.join(est['characteristics']) or '-'}")
    print(f"{indent}  母集団: {est['sample_size']}件  信頼度: {est['confidence']}")
    print(f"{indent}  マッチ基準: {est['match_basis']}")
    if est["rework_rate"] is not None:
        print(f"{indent}  手戻り率: {est['rework_rate']:.0%}")
    if est["sample_size"] == 0:
        print(f"{indent}  → 実績が無いため見積れません。近い種別で代用するか、実施後に record.py で蓄積してください。")
        return
    print(f"{indent}  実作業時間  p50 {fmt_minutes(est['hands_on']['p50'])}  / p80 {fmt_minutes(est['hands_on']['p80'])}")
    print(f"{indent}  待ち時間    p50 {fmt_minutes(est['wait']['p50'])}  / p80 {fmt_minutes(est['wait']['p80'])}")
    print(f"{indent}  総所要      p50 {fmt_minutes(est['total']['p50'])}  / p80 {fmt_minutes(est['total']['p80'])}")


def run_batch(records, tasks):
    """tasks: [{task_type, complexity, characteristics, count?}] の list。合計を出す。"""
    results = []
    sum_hands_p80 = sum_wait_p80 = sum_total_p80 = 0
    sum_hands_p50 = sum_wait_p50 = sum_total_p50 = 0
    low_conf = []
    for t in tasks:
        count = int(t.get("count", 1))
        est = estimate_one(records, t["task_type"], t.get("complexity"), t.get("characteristics"))
        est["count"] = count
        results.append(est)
        sum_hands_p50 += est["hands_on"]["p50"] * count
        sum_hands_p80 += est["hands_on"]["p80"] * count
        sum_wait_p50 += est["wait"]["p50"] * count
        sum_wait_p80 += est["wait"]["p80"] * count
        sum_total_p50 += est["total"]["p50"] * count
        sum_total_p80 += est["total"]["p80"] * count
        if est["sample_size"] <= 3:
            low_conf.append(est)

    print("=== タスク別見積り ===")
    for est in results:
        c = est["count"]
        head = f"× {c}" if c != 1 else ""
        print()
        print_one(est, indent="")
        if c != 1:
            print(f"  （{head}: 実作業 {fmt_minutes(est['hands_on']['p80'] * c)} / 総所要 {fmt_minutes(est['total']['p80'] * c)}）")

    print()
    print("=== 合計（p80基準を推奨見積りとする） ===")
    print(f"  実作業時間  p50 {fmt_minutes(sum_hands_p50)}  / p80 {fmt_minutes(sum_hands_p80)}")
    print(f"  待ち時間    p50 {fmt_minutes(sum_wait_p50)}  / p80 {fmt_minutes(sum_wait_p80)}")
    print(f"  総所要      p50 {fmt_minutes(sum_total_p50)}  / p80 {fmt_minutes(sum_total_p80)}")
    if low_conf:
        print()
        print(f"  ⚠ 実績が少ないタスクが {len(low_conf)} 件あります（信頼度 低）。")
        print("    リスク台帳の未解決事項とあわせて、バッファ(コンティンジェンシー)を上乗せしてください。")
    return {
        "tasks": results,
        "total": {
            "hands_on": {"p50": sum_hands_p50, "p80": sum_hands_p80},
            "wait": {"p50": sum_wait_p50, "p80": sum_wait_p80},
            "total": {"p50": sum_total_p50, "p80": sum_total_p80},
        },
    }


def main(argv=None):
    p = argparse.ArgumentParser(description="AI実績から工数を見積もる")
    p.add_argument("--task-type", help="タスク種別（単一見積り時）")
    p.add_argument("--complexity", help="規模 XS/S/M/L/XL")
    p.add_argument("--characteristics", default="", help="特性タグをカンマ区切りで")
    p.add_argument("--batch", help="タスク一覧JSONファイルから案件合計を見積もる")
    p.add_argument("--log", default=LOG_PATH, help="実績ログのパス")
    p.add_argument("--json", action="store_true", help="機械可読なJSONで出力")
    args = p.parse_args(argv)

    records = load_records(args.log)
    if not records:
        print("実績ログが空です。record.py で蓄積してから見積もってください。", file=sys.stderr)
        # 続行はする（すべて「実績なし」になる）

    if args.batch:
        with open(args.batch, encoding="utf-8") as f:
            tasks = json.load(f)
        result = run_batch(records, tasks)
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    if not args.task_type:
        p.error("--task-type か --batch のいずれかを指定してください")

    chars = [c.strip() for c in args.characteristics.split(",") if c.strip()]
    est = estimate_one(records, args.task_type, args.complexity, chars)
    if args.json:
        print(json.dumps(est, ensure_ascii=False, indent=2))
    else:
        print_one(est)
    return 0


if __name__ == "__main__":
    sys.exit(main())
