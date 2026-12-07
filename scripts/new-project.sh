#!/usr/bin/env bash
# 新規案件を templates/ から projects/<案件名>/ へ展開する。
# 使い方: scripts/new-project.sh <案件名>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="${1:-}"

if [[ -z "$NAME" ]]; then
  echo "使い方: scripts/new-project.sh <案件名>" >&2
  exit 1
fi

DEST="$ROOT/projects/$NAME"
if [[ -e "$DEST" ]]; then
  echo "既に存在します: $DEST" >&2
  exit 1
fi

mkdir -p "$DEST"
cp -R "$ROOT/templates/." "$DEST/"
mkdir -p "$DEST/src"

# Gherkin を実行するためのステップ定義ディレクトリ（案件が実装で埋める）
mkdir -p "$DEST/tests/steps"
cat > "$DEST/tests/steps/steps.py" <<'PY'
"""この案件の 02-behavior/*.feature を実行するステップ定義。
`bdd/run.py` から読み込まれる。案件の実装(API/DB等)へ橋渡しする。

  python3 bdd/run.py --features projects/<案件>/02-behavior --steps projects/<案件>/tests/steps
"""
from gherkin_runner import given, when, then  # noqa: F401

# 例:
# @given(r'ユーザー "(?P<email>[^"]+)" が登録されている')
# def _(ctx, email):
#     ...
PY

# 見積り用のタスク一覧ひな型を配置
cat > "$DEST/plan.json" <<'JSON'
[
  { "task_type": "requirement", "complexity": "M", "characteristics": ["intake"], "count": 1 }
]
JSON

echo "展開しました: projects/$NAME/"
echo "次の手順:"
echo "  1. projects/$NAME/00-intake/ から順に記入 (docs/workflow.md 参照)"
echo "  2. 02-behavior/*.feature を書き、tests/steps/steps.py にステップ定義を書く"
echo "     実行: python3 bdd/run.py --features projects/$NAME/02-behavior --steps projects/$NAME/tests/steps"
echo "  3. python3 estimation/estimate.py --batch projects/$NAME/plan.json"
echo "  4. 実績は python3 estimation/record.py --project $NAME ... で記録"
