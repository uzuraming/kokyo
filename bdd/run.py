#!/usr/bin/env python3
"""feature を実行するCLI。

    python3 bdd/run.py --features <featureのディレクトリ or ファイル> \\
                       --steps <ステップ定義のディレクトリ>

例（同梱デモ）:
    python3 bdd/run.py --features bdd/features --steps bdd/steps

例（案件）:
    python3 bdd/run.py --features projects/acme/02-behavior \\
                       --steps projects/acme/tests/steps --tags @正常系

タグ: --tags "@a,@b" は該当タグを含むシナリオのみ。先頭 ~ は除外(例: ~@wip)。
未定義ステップは既定で失敗扱い。仕様の網羅だけ確認したいときは --allow-undefined。
"""
import argparse
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
# ステップ定義が `from gherkin_runner import given, ...` できるようにする
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import gherkin_runner as gr  # noqa: E402


def load_steps(steps_dirs):
    for d in steps_dirs:
        if not os.path.isdir(d):
            print(f"警告: ステップ定義ディレクトリがありません: {d}", file=sys.stderr)
            continue
        for fname in sorted(os.listdir(d)):
            if not fname.endswith(".py") or fname.startswith("_"):
                continue
            path = os.path.join(d, fname)
            spec = importlib.util.spec_from_file_location(f"_steps_{fname[:-3]}", path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)


def collect_features(paths):
    features = []
    for p in paths:
        if os.path.isdir(p):
            for root, _, files in os.walk(p):
                for f in sorted(files):
                    if f.endswith(".feature"):
                        features.append(os.path.join(root, f))
        elif os.path.isfile(p):
            features.append(p)
        else:
            print(f"警告: featureが見つかりません: {p}", file=sys.stderr)
    return sorted(features)


def parse_tags(raw):
    includes, excludes = [], []
    if not raw:
        return includes, excludes
    for tok in raw.replace(",", " ").split():
        if tok.startswith("~") or tok.startswith("!"):
            excludes.append(tok[1:])
        else:
            includes.append(tok)
    return includes, excludes


def main(argv=None):
    p = argparse.ArgumentParser(description="日本語Gherkinを実行する")
    p.add_argument("--features", nargs="+", required=True, help="featureのディレクトリ/ファイル")
    p.add_argument("--steps", nargs="+", required=True, help="ステップ定義ディレクトリ")
    p.add_argument("--tags", default="", help='例: "@正常系,~@wip"')
    p.add_argument("--allow-undefined", action="store_true", help="未定義ステップを失敗扱いにしない")
    p.add_argument("-q", "--quiet", action="store_true")
    args = p.parse_args(argv)

    gr.reset_registry()
    load_steps(args.steps)
    features = collect_features(args.features)
    if not features:
        print("実行対象の feature がありません", file=sys.stderr)
        return 2

    includes, excludes = parse_tags(args.tags)
    result = gr.run(features, includes, excludes, verbose=not args.quiet)

    print()
    print(f"シナリオ: 成功 {result.passed} / 失敗 {result.failed}")
    if result.undefined:
        print(f"未定義ステップ: {len(result.undefined)} 件")
        for text in sorted(result.undefined):
            print(f"  - {text}")
            print(f"    ヒント: @step(r'{_suggest(text)}')")

    for feat, scen, step_text, err in result.failures:
        head = err.splitlines()[0] if err else ""
        print(f"\n✗ [{feat}] {scen}\n    ステップ: {step_text}\n    原因: {head}")

    hard_fail = result.failed
    if args.allow_undefined:
        hard_fail -= len(result.undefined)
    return 0 if hard_fail <= 0 else 1


def _suggest(text):
    """未定義ステップから正規表現パターンの雛形を作る。引用符の中身を捕捉群にする。"""
    import re
    out, i = [], 0
    for m in re.finditer(r'"[^"]*"', text):
        out.append(re.escape(text[i:m.start()]))
        out.append('"(?P<value>[^"]*)"')
        i = m.end()
    out.append(re.escape(text[i:]))
    return "".join(out)


if __name__ == "__main__":
    sys.exit(main())
