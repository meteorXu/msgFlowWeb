#!/usr/bin/env bash
# ============================================================
# 发版前本地校验 —— 在 push 之前跑一遍。
#
#   bash scripts/verify-release.sh
#
# 覆盖 CI 的同一组门禁，外加一项 CI 做不到的检查：
# 「有没有文件忘了 git add」—— 漏提交的文件在 CI 里不会被检出，
# 但在本地会让 next build 失败，或让运行时缺模块。
# ============================================================
set -uo pipefail

cd "$(dirname "$0")/.."

FAIL=0
step() { printf "\n\033[1m=== %s ===\033[0m\n" "$1"; }
ok()   { printf "  \033[32mOK\033[0m  %s\n" "$1"; }
bad()  { printf "  \033[31mFAIL\033[0m  %s\n" "$1"; FAIL=1; }

step "TODO gate"
WORKSPACE_ROOT="$(cd .. && pwd)"
TODO_LEDGER="$WORKSPACE_ROOT/msgflowtrading/PROJECT_TODO.md"
TODO_VALIDATOR="$WORKSPACE_ROOT/msgflowtrading/scripts/verify_project_todo.py"
if [ -f "$TODO_LEDGER" ] && [ -f "$TODO_VALIDATOR" ] && python "$TODO_VALIDATOR" "$TODO_LEDGER" --max-age-days 7; then
  ok "TODO ledger passed"
else
  bad "TODO ledger missing, stale, or invalid"
fi

step "0/6 未跟踪文件（漏 git add 的文件）"
UNTRACKED="$(git ls-files --others --exclude-standard | grep -v '^\.tmp_' | grep -v '^tmp_' || true)"
if [ -n "$UNTRACKED" ]; then
  bad "有未跟踪文件（会被 CI 漏掉）:"
  echo "$UNTRACKED" | sed 's/^/        /'
  echo "        → git add 后重跑"
else
  ok "没有未跟踪文件"
fi

step "1/6 依赖声明完整性"
if grep -q '"tsconfig-paths"' package.json; then
  ok "tsconfig-paths 已声明"
else
  bad "package.json 缺少 tsconfig-paths（测试启动器依赖它）"
fi

step "2/6 类型检查"
if npx tsc --noEmit -p tsconfig.json; then ok "tsc 通过"; else bad "tsc 有错误"; fi

step "3/6 Lint"
if npm run lint; then ok "lint 无 error"; else bad "lint 有 error"; fi

step "4/6 业务测试"
if npm run test:business; then
  ok "业务测试通过"
else
  bad "业务测试失败（注意：缺 DATABASE_URL 时 DB 相关用例必然红，属预期）"
fi

step "5/6 生产构建"
if npm run build; then ok "next build 通过"; else bad "next build 失败"; fi

step "6/6 迁移与 schema 一致性"
if npx prisma validate >/dev/null 2>&1; then ok "prisma schema 合法"; else bad "prisma schema 校验失败"; fi
PENDING="$(find prisma/migrations -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
printf "        prisma/migrations 下有 %s 个迁移目录（每个都会被 migrate deploy 执行）\n" "$PENDING"

printf "\n"
if [ "$FAIL" -eq 0 ]; then
  printf "\033[32m全部通过，可以提交 / 推送。\033[0m\n"
else
  printf "\033[31m有未通过项，请先修好再提交。\033[0m\n"
fi
exit "$FAIL"
