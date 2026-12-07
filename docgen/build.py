#!/usr/bin/env python3
"""案件の記入済みテンプレから、清書用の「ドキュメントパッケージ」を組み立てる。

出力は docx/pptx/xlsx スキルがそのまま清書できる中間成果物:
  projects/<案件>/_build/
    ├── requirements-doc.md   要件定義書の元(1枚に統合したMarkdown) → docxスキルで清書
    ├── estimate.json         見積り根拠データ(estimate.pyの結果)    → xlsx/pptxスキルで清書
    └── estimate.csv          見積りの表(Excelで直接開けるフォールバック)

このスクリプト自体は依存ゼロ(標準ライブラリのみ)。清書(見た目の作り込み)は
docgen/README.md の手順で docx/pptx/xlsx スキルに任せる。

使い方:
    python3 docgen/build.py --project projects/<案件>
"""
import argparse
import csv
import io
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "estimation"))
import estimate as est_mod  # noqa: E402  estimation/estimate.py を再利用


# 要件定義書に、どのファイルをどの見出しで、どの順で綴じ込むか
DOC_SECTIONS = [
    ("1. 顧客情報", "00-intake/customer-profile.md"),
    ("2. 課題一覧", "00-intake/issues.md"),
    ("3. 要求一覧", "00-intake/requests.md"),
    ("4. 追加質問・前提事項", "00-intake/open-questions.md"),
    ("5. リスク台帳", "00-intake/risk-register.md"),
    ("6. 機能要件", "01-requirements/functional-requirements.md"),
    ("7. 非機能要件", "01-requirements/non-functional-requirements.md"),
    ("8. トレーサビリティ", "01-requirements/traceability-matrix.md"),
    ("9. 非機能の検証方法", "02-behavior/nfr-verification.md"),
]


def read_md(path):
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return f.read().strip()


def demote_headings(md):
    """綴じ込むファイル内の見出しを1段下げ、文書全体の階層を保つ。"""
    out = []
    for line in md.splitlines():
        if line.startswith("#"):
            out.append("#" + line)
        else:
            out.append(line)
    return "\n".join(out)


def collect_features(project):
    """02-behavior/*.feature の feature名とシナリオ数を要約する。"""
    bdir = os.path.join(project, "02-behavior")
    rows = []
    if not os.path.isdir(bdir):
        return rows
    for fname in sorted(os.listdir(bdir)):
        if not fname.endswith(".feature"):
            continue
        name, scenarios = fname, 0
        with open(os.path.join(bdir, fname), encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if s.startswith("機能:") or s.startswith("Feature:"):
                    name = s.split(":", 1)[1].strip() or fname
                if s.startswith("シナリオ") or s.startswith("Scenario"):
                    scenarios += 1
        rows.append((fname, name, scenarios))
    return rows


def build_requirements_doc(project, out_dir):
    proj_name = os.path.basename(os.path.normpath(project))
    parts = [f"# 要件定義書：{proj_name}", "", "> 本書は docgen/build.py が案件テンプレから自動生成した元原稿。",
             "> docxスキルで清書して納品する。", ""]

    for heading, rel in DOC_SECTIONS:
        parts.append(f"## {heading}")
        parts.append("")
        content = read_md(os.path.join(project, rel))
        if content is None:
            parts.append(f"_（未作成: {rel}）_")
        else:
            parts.append(demote_headings(content))
        parts.append("")

    # 振る舞い定義(feature)の一覧
    parts.append("## 10. 振る舞い定義（feature 一覧）")
    parts.append("")
    feats = collect_features(project)
    if feats:
        parts.append("| feature | 機能名 | シナリオ数 |")
        parts.append("|---------|--------|-----------|")
        for fname, name, n in feats:
            parts.append(f"| {fname} | {name} | {n} |")
    else:
        parts.append("_（feature 未作成）_")
    parts.append("")

    path = os.path.join(out_dir, "requirements-doc.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(parts) + "\n")
    return path, len(feats)


def build_estimate(project, out_dir):
    plan_path = os.path.join(project, "plan.json")
    if not os.path.exists(plan_path):
        return None, None
    with open(plan_path, encoding="utf-8") as f:
        tasks = json.load(f)

    records = est_mod.load_records()
    rows, totals = [], {"hands_p80": 0, "wait_p80": 0, "total_p80": 0, "hands_p50": 0, "wait_p50": 0, "total_p50": 0}
    for t in tasks:
        count = int(t.get("count", 1))
        e = est_mod.estimate_one(records, t["task_type"], t.get("complexity"), t.get("characteristics"))
        row = {
            "task_type": e["task_type"],
            "complexity": e["complexity"],
            "characteristics": ",".join(e["characteristics"]),
            "count": count,
            "sample_size": e["sample_size"],
            "confidence": e["confidence"],
            "rework_rate": e["rework_rate"],
            "hands_on_p50": e["hands_on"]["p50"], "hands_on_p80": e["hands_on"]["p80"],
            "wait_p50": e["wait"]["p50"], "wait_p80": e["wait"]["p80"],
            "total_p50": e["total"]["p50"], "total_p80": e["total"]["p80"],
            "hands_on_p80_total": e["hands_on"]["p80"] * count,
            "total_p80_total": e["total"]["p80"] * count,
        }
        rows.append(row)
        totals["hands_p80"] += e["hands_on"]["p80"] * count
        totals["wait_p80"] += e["wait"]["p80"] * count
        totals["total_p80"] += e["total"]["p80"] * count
        totals["hands_p50"] += e["hands_on"]["p50"] * count
        totals["wait_p50"] += e["wait"]["p50"] * count
        totals["total_p50"] += e["total"]["p50"] * count

    payload = {
        "project": os.path.basename(os.path.normpath(project)),
        "sample_pool": len(records),
        "percentile_adopted": "p80",
        "tasks": rows,
        "totals": totals,
        "low_confidence_tasks": [r for r in rows if r["sample_size"] <= 3],
        "note": "採用はp80。実績が少ないタスク(low_confidence)とリスク台帳の未解決事項ぶんのバッファを別途上乗せする。",
    }
    json_path = os.path.join(out_dir, "estimate.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    # CSV(Excelで直接開けるフォールバック)
    csv_path = os.path.join(out_dir, "estimate.csv")
    with io.open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["タスク種別", "規模", "特性", "件数", "母集団", "信頼度", "手戻り率",
                    "実作業p80(分)", "待ちp80(分)", "総所要p80(分)", "実作業合計(分)", "総所要合計(分)"])
        for r in rows:
            w.writerow([r["task_type"], r["complexity"], r["characteristics"], r["count"],
                        r["sample_size"], r["confidence"], r["rework_rate"],
                        r["hands_on_p80"], r["wait_p80"], r["total_p80"],
                        r["hands_on_p80_total"], r["total_p80_total"]])
        w.writerow(["合計", "", "", "", "", "", "",
                    "", "", "", totals["hands_p80"], totals["total_p80"]])
    return json_path, csv_path


def main(argv=None):
    p = argparse.ArgumentParser(description="案件テンプレからドキュメントパッケージを組み立てる")
    p.add_argument("--project", required=True, help="案件ディレクトリ (例: projects/acme)")
    args = p.parse_args(argv)

    project = args.project
    if not os.path.isdir(project):
        print(f"案件ディレクトリがありません: {project}", file=sys.stderr)
        return 2

    out_dir = os.path.join(project, "_build")
    os.makedirs(out_dir, exist_ok=True)

    doc_path, n_feats = build_requirements_doc(project, out_dir)
    print(f"要件定義書の元原稿: {doc_path}  (feature {n_feats}件)")

    json_path, csv_path = build_estimate(project, out_dir)
    if json_path:
        print(f"見積り根拠(JSON): {json_path}")
        print(f"見積り表(CSV)   : {csv_path}")
    else:
        print("plan.json が無いため見積りはスキップしました")

    print()
    print("次: docgen/README.md の手順で docx/pptx/xlsx スキルに清書させる")
    return 0


if __name__ == "__main__":
    sys.exit(main())
