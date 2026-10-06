#!/bin/bash
# check-rsc-compliance.sh - 检查 React Server Components 规范

set -e

ERROR_COUNT=0

echo "=== React Server Components 规范检查 ==="
echo ""

# 1. 检查客户端组件调用服务器端函数
echo "1️⃣  检查客户端组件中的 auth() 调用..."
while IFS= read -r file; do
  if grep -q "from.*@/lib/auth" "$file"; then
    echo "  ❌ $file: 客户端组件不能调用 auth()"
    ((ERROR_COUNT++))
  fi
done < <(grep -r '"use client"' src/app --include="*.tsx" -l 2>/dev/null || true)

# 2. 检查客户端组件调用 redirect()
echo "2️⃣  检查客户端组件中的 redirect() 调用..."
while IFS= read -r file; do
  if grep -q "redirect(" "$file" && grep -q "from.*next/navigation" "$file"; then
    echo "  ❌ $file: 客户端组件不能调用 redirect()"
    ((ERROR_COUNT++))
  fi
done < <(grep -r '"use client"' src/app --include="*.tsx" -l 2>/dev/null || true)

# 3. 检查客户端组件导出 metadata
echo "3️⃣  检查客户端组件导出 metadata..."
while IFS= read -r file; do
  if grep -q "export.*metadata" "$file"; then
    echo "  ❌ $file: 客户端组件不能导出 metadata"
    ((ERROR_COUNT++))
  fi
done < <(grep -r '"use client"' src/app --include="*.tsx" -l 2>/dev/null || true)

# 4. 检查客户端组件使用 async
echo "4️⃣  检查客户端组件使用 async..."
while IFS= read -r file; do
  # 检查 "use client" 后是否有 async function
  if awk '/"use client"/{found=1} found && /export default async function/{print; exit 1}' "$file" 2>/dev/null; then
    : # awk exit 1 表示找到了，这里不做任何操作
  else
    if awk '/"use client"/{found=1} found && /export default async function/{exit 1}' "$file" 2>/dev/null; then
      : # 没找到，继续
    else
      echo "  ❌ $file: 客户端组件不能是 async function"
      ((ERROR_COUNT++))
    fi
  fi
done < <(grep -r '"use client"' src/app --include="*.tsx" -l 2>/dev/null || true)

# 5. 检查服务器组件使用 Hooks（警告级别）
echo "5️⃣  检查服务器组件使用 Hooks..."
while IFS= read -r file; do
  if ! grep -q '"use client"' "$file"; then
    if grep -qE "useState|useEffect|useContext|useReducer|useCallback|useMemo|useRef" "$file"; then
      # 排除 import 语句
      if grep -v "^import" "$file" | grep -qE "useState|useEffect|useContext|useReducer|useCallback|useMemo|useRef"; then
        echo "  ⚠️  $file: 服务器组件使用 React Hooks（可能需要添加 'use client'）"
      fi
    fi
  fi
done < <(find src/app -name "page.tsx" -o -name "layout.tsx" 2>/dev/null || true)

echo ""
if [ $ERROR_COUNT -eq 0 ]; then
  echo "✅ RSC 规范检查通过！"
  exit 0
else
  echo "❌ 发现 $ERROR_COUNT 个 RSC 规范错误！"
  echo ""
  echo "📚 参考文档: docs/RSC_TROUBLESHOOTING.md"
  echo ""
  exit 1
fi
