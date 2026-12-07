#!/usr/bin/env bash
# 案件フォルダ内の md から「未確定/要確認」マーカーを集約し、
# 追加質問の抜けを検出する。open-questions.md の更新漏れチェックに使う。
# 使い方: scripts/collect-questions.sh projects/<案件名>
set -euo pipefail

TARGET="${1:-.}"
if [[ ! -d "$TARGET" ]]; then
  echo "ディレクトリが見つかりません: $TARGET" >&2
  exit 1
fi

echo "=== 【要確認】/【仮】 の検出: $TARGET ==="
# open-questions.md 自身は集約先なので除外
if grep -rnE '【要確認】|【仮】' "$TARGET" --include='*.md' \
     | grep -v 'open-questions.md'; then
  echo ""
  echo "→ 上記を open-questions.md の未回答一覧へ反映してください。"
else
  echo "未確定マーカーは見つかりませんでした。"
fi
