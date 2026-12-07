#!/usr/bin/env python3
"""日本語Gherkin(.feature)を解釈して実行する、依存ゼロの軽量BDDランナー。

本丸(このリポジトリ)は特定技術を持たないため、この核だけを共有し、
案件は「feature(振る舞い) + ステップ定義(実装への橋渡し)」を供給する。

対応記法:
  # language: ja ヘッダ / 機能 / 背景 / シナリオ / シナリオアウトライン+例 /
  前提(Given) もし(When) ならば(Then) かつ(And) しかし(But) / タグ(@..) /
  データテーブル(|..|) / ドキュメント文字列(\"\"\")。英語キーワードも併用可。

ステップ定義側では given/when/then/step デコレータでパターンを登録する。
実際の突き合わせはキーワード種別を問わず正規表現の fullmatch で行う(behave同様に寛容)。
"""
import re
import sys
import traceback

# ---- ステップ登録レジストリ ------------------------------------------------

# 各要素: (compiled_regex, func)
_STEPS = []


def _register(pattern):
    def deco(func):
        _STEPS.append((re.compile(pattern), func))
        return func
    return deco


# given/when/then/step はすべて同じ登録。種別は可読性のためだけに分けている。
def given(pattern):
    return _register(pattern)


def when(pattern):
    return _register(pattern)


def then(pattern):
    return _register(pattern)


def step(pattern):
    return _register(pattern)


def reset_registry():
    _STEPS.clear()


class Context:
    """シナリオごとに新規生成される受け渡し用オブジェクト。"""
    def __init__(self):
        self.table = None   # 直前ステップのデータテーブル(list[dict])
        self.text = None    # 直前ステップのドキュメント文字列(str)


class UndefinedStep(Exception):
    pass


# ---- パース対象のデータ構造 ------------------------------------------------

class Step:
    def __init__(self, keyword, text):
        self.keyword = keyword      # given/when/then/and/but (正規化済み)
        self.text = text
        self.table = None           # list[dict] or None
        self.text_block = None      # docstring or None


class Scenario:
    def __init__(self, name, tags):
        self.name = name
        self.tags = tags
        self.steps = []


class Feature:
    def __init__(self, name, tags):
        self.name = name
        self.tags = tags
        self.background = []        # list[Step]
        self.scenarios = []        # list[Scenario]


# ---- キーワード定義 --------------------------------------------------------

FEATURE_KW = {"機能", "フィーチャ", "Feature"}
BACKGROUND_KW = {"背景", "Background"}
SCENARIO_KW = {"シナリオ", "Scenario"}
OUTLINE_KW = {"シナリオアウトライン", "シナリオテンプレート", "Scenario Outline", "Scenario Template"}
EXAMPLES_KW = {"例", "サンプル", "Examples", "Scenarios"}
STEP_KW = {
    "前提": "given", "もし": "when", "ならば": "then", "かつ": "and", "しかし": "but",
    "Given": "given", "When": "when", "Then": "then", "And": "and", "But": "but", "*": "and",
}
# 長いキーワードから先にマッチさせる
_STEP_KW_SORTED = sorted(STEP_KW, key=len, reverse=True)


# ---- パーサ ----------------------------------------------------------------

def _split_row(line):
    # "| a | b |" -> ["a", "b"]
    return [c.strip() for c in line.strip().strip("|").split("|")]


def parse_feature(path):
    with open(path, encoding="utf-8") as f:
        lines = f.readlines()

    feature = None
    pending_tags = []
    current = None          # 現在の Scenario / Outline(dict)
    target_steps = None     # steps を積む先(background か scenario.steps)
    outlines = []           # (Scenario一時, steps, example_rows)
    in_examples = False
    example_header = None
    example_rows = None
    in_docstring = False
    docstring_lines = None

    def flush_outline(sc, steps, rows):
        """シナリオアウトラインを例の各行で展開して feature に追加する。"""
        if not rows:
            return
        for i, row in enumerate(rows, 1):
            new_sc = Scenario(f"{sc.name} (例{i})", list(sc.tags))
            for st in steps:
                text = _substitute(st.text, row)
                ns = Step(st.keyword, text)
                if st.table is not None:
                    ns.table = [{k: _substitute(v, row) for k, v in r.items()} for r in st.table]
                if st.text_block is not None:
                    ns.text_block = _substitute(st.text_block, row)
                new_sc.steps.append(ns)
            feature.scenarios.append(new_sc)

    outline_ctx = None  # (Scenario, steps)

    for raw in lines:
        line = raw.rstrip("\n")
        stripped = line.strip()

        # ドキュメント文字列の内外
        if in_docstring:
            if stripped == '"""' or stripped == "```":
                in_docstring = False
                if target_steps:
                    target_steps[-1].text_block = "\n".join(docstring_lines)
                docstring_lines = None
            else:
                # 開始 \"\"\" のインデントを基準に字下げを除去する
                docstring_lines.append(line[docstring_indent:] if line[:docstring_indent].isspace()
                                       or line[:docstring_indent] == "" else line.lstrip())
            continue

        if not stripped:
            continue
        if stripped.startswith("#"):        # コメント / # language: ja
            continue

        if stripped == '"""' or stripped == "```":
            in_docstring = True
            docstring_lines = []
            docstring_indent = len(line) - len(line.lstrip())
            continue

        # タグ行
        if stripped.startswith("@"):
            pending_tags.extend(stripped.split())
            continue

        # テーブル行
        if stripped.startswith("|"):
            cells = _split_row(stripped)
            if in_examples:
                if example_header is None:
                    example_header = cells
                    example_rows = []
                else:
                    example_rows.append(dict(zip(example_header, cells)))
            else:
                if target_steps:
                    row = dict(zip(target_steps[-1]._headers, cells)) if getattr(target_steps[-1], "_headers", None) else None
                    st = target_steps[-1]
                    if st.table is None:
                        st.table = []
                        st._headers = cells      # 1行目をヘッダにする
                    else:
                        st.table.append(dict(zip(st._headers, cells)))
            continue

        # セクションキーワード（"キーワード: 名前"）
        head, sep, rest = stripped.partition(":")
        head = head.strip()
        rest = rest.strip()
        if sep and head in FEATURE_KW:
            feature = Feature(rest, pending_tags); pending_tags = []
            target_steps = None; in_examples = False
            continue
        if sep and head in BACKGROUND_KW:
            _finish_examples(outline_ctx, flush_outline, example_rows)
            outline_ctx = None; in_examples = False; example_header = None; example_rows = None
            feature.background = []
            target_steps = feature.background
            continue
        if sep and head in OUTLINE_KW:
            _finish_examples(outline_ctx, flush_outline, example_rows)
            sc = Scenario(rest, pending_tags + feature.tags); pending_tags = []
            outline_ctx = (sc, [])
            target_steps = outline_ctx[1]
            in_examples = False; example_header = None; example_rows = None
            continue
        if sep and head in SCENARIO_KW:
            _finish_examples(outline_ctx, flush_outline, example_rows)
            outline_ctx = None; in_examples = False; example_header = None; example_rows = None
            sc = Scenario(rest, pending_tags + feature.tags); pending_tags = []
            feature.scenarios.append(sc)
            target_steps = sc.steps
            continue
        if sep and head in EXAMPLES_KW:
            in_examples = True; example_header = None; example_rows = []
            # 展開は次セクション/EOFで行うため rows を outline_ctx に紐付ける
            if outline_ctx:
                outline_ctx = (outline_ctx[0], outline_ctx[1])
            continue

        # ステップ行
        kw = _match_step_keyword(stripped)
        if kw is not None:
            kind, text = kw
            if target_steps is None:
                raise SyntaxError(f"{path}: シナリオ外にステップがあります: {stripped}")
            target_steps.append(Step(kind, text))
            continue

        # ここまでで該当なし: ステップ開始前なら「説明行(free text)」として無視する。
        # 既にステップが始まっているブロックでの未知行はエラー(キーワード誤記の検出)。
        if target_steps is None or len(target_steps) == 0:
            continue
        raise SyntaxError(f"{path}: 解釈できない行: {stripped}")

    # ファイル終端: 未展開のアウトラインを処理
    _finish_examples(outline_ctx, flush_outline, example_rows)

    if feature is None:
        raise SyntaxError(f"{path}: 機能(Feature) が見つかりません")
    return feature


def _finish_examples(outline_ctx, flush_outline, example_rows):
    if outline_ctx and example_rows:
        sc, steps = outline_ctx
        flush_outline(sc, steps, example_rows)


def _match_step_keyword(stripped):
    for kw in _STEP_KW_SORTED:
        if stripped.startswith(kw):
            rest = stripped[len(kw):]
            # 英字キーワードは単語境界(空白)を要求。日本語は続けて可。
            if kw[0].isascii() and kw[0].isalpha():
                if not rest[:1].isspace():
                    continue
            text = rest.strip()
            if text:
                return STEP_KW[kw], text
    return None


def _substitute(text, row):
    if text is None:
        return None
    for k, v in row.items():
        text = text.replace(f"<{k}>", v)
    return text


# ---- 実行 ------------------------------------------------------------------

class Result:
    def __init__(self):
        self.passed = 0
        self.failed = 0
        self.failures = []          # (feature, scenario, step, error)
        self.undefined = set()      # step text


def _find_step(text):
    for regex, func in _STEPS:
        m = regex.fullmatch(text)
        if m:
            return func, m
    return None, None


def _run_scenario(feature, scenario, result, verbose):
    ctx = Context()
    steps = list(feature.background) + list(scenario.steps)
    failed = False
    for st in steps:
        if failed:
            break
        func, m = _find_step(st.text)
        if func is None:
            result.undefined.add(st.text)
            result.failed += 1
            result.failures.append((feature.name, scenario.name, st.text, "未定義ステップ"))
            failed = True
            break
        ctx.table = st.table
        ctx.text = st.text_block
        try:
            named = m.groupdict()
            if named:
                func(ctx, **named)
            else:
                func(ctx, *m.groups())
        except Exception as e:  # noqa: BLE001 - テスト失敗として集約する
            result.failed += 1
            tb = traceback.format_exc()
            result.failures.append((feature.name, scenario.name, st.text, f"{type(e).__name__}: {e}\n{tb}"))
            failed = True
            break
    if not failed:
        result.passed += 1
        if verbose:
            print(f"  ✓ {scenario.name}")
    elif verbose:
        print(f"  ✗ {scenario.name}")


def _scenario_selected(feature, scenario, includes, excludes):
    tags = set(scenario.tags)
    if excludes and (tags & excludes):
        return False
    if includes and not (tags & includes):
        return False
    return True


def run(feature_paths, includes=None, excludes=None, verbose=True):
    includes = set(includes or [])
    excludes = set(excludes or [])
    result = Result()
    for path in feature_paths:
        feature = parse_feature(path)
        if verbose:
            print(f"機能: {feature.name}  [{path}]")
        for sc in feature.scenarios:
            if not _scenario_selected(feature, sc, includes, excludes):
                continue
            _run_scenario(feature, sc, result, verbose)
    return result
