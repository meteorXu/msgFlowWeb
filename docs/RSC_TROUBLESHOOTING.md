# React Server Components 错误诊断与修复指南

## 错误: "An error occurred in the Server Components render"

### 常见原因与修复方案

#### 1. 客户端组件调用服务器端函数 ❌

**错误代码:**
```tsx
"use client";
import { auth } from "@/lib/auth";

export default async function Page() {
  const session = await auth(); // ❌ 错误
  return <div>...</div>;
}
```

**修复方案:**
```tsx
// 方案 A: 拆分为两个文件
// app/page.tsx (服务器组件)
import { auth } from "@/lib/auth";
import PageClient from "./page-client";

export default async function Page() {
  const session = await auth(); // ✅ 正确
  return <PageClient session={session} />;
}

// app/page-client.tsx (客户端组件)
"use client";
export default function PageClient({ session }) {
  // 客户端逻辑
}
```

#### 2. 服务器组件使用 Hooks ❌

**错误代码:**
```tsx
// 没有 "use client" 标记
import { useState } from "react";

export default function Page() {
  const [count, setCount] = useState(0); // ❌ 错误
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
```

**修复方案:**
```tsx
"use client"; // ✅ 添加客户端标记

import { useState } from "react";

export default function Page() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
```

#### 3. 混用 metadata 和客户端代码 ❌

**错误代码:**
```tsx
"use client";

export const metadata = { // ❌ 客户端组件不能导出 metadata
  title: "My Page"
};

export default function Page() {
  return <div>...</div>;
}
```

**修复方案:**
```tsx
// 移除 "use client"，保持服务器组件
export const metadata = { // ✅ 正确
  title: "My Page"
};

export default function Page() {
  return <PageClient />;
}
```

#### 4. Layout 中的客户端组件混用问题

**问题场景:**
Root Layout 是服务器组件（导出 `metadata`），但导入了使用客户端 API 的组件。

**正确做法:**
```tsx
// app/layout.tsx (服务器组件)
import type { Metadata } from "next";
import ClientSideWrapper from "./client-wrapper"; // 客户端组件

export const metadata: Metadata = { // ✅ 服务器组件可以导出 metadata
  title: "App"
};

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        <ClientSideWrapper /> {/* ✅ 服务器组件可以导入客户端组件 */}
        {children}
      </body>
    </html>
  );
}

// app/client-wrapper.tsx (客户端组件)
"use client";
export default function ClientSideWrapper() {
  // 使用 useEffect, useState 等
}
```

---

## 诊断流程

### 步骤 1: 检查文件顶部

```bash
# 查找所有使用 "use client" 的文件
grep -r "use client" src/app --include="*.tsx"
```

### 步骤 2: 检查服务器端函数调用

```bash
# 查找在客户端组件中调用 auth()
grep -r "use client" src/app --include="*.tsx" -A 50 | grep "auth()"

# 查找在客户端组件中调用 redirect()
grep -r "use client" src/app --include="*.tsx" -A 50 | grep "redirect("
```

### 步骤 3: 检查 metadata 导出

```bash
# 查找同时有 "use client" 和 metadata 的文件
for file in $(grep -r "use client" src/app --include="*.tsx" -l); do
  if grep -q "export.*metadata" "$file"; then
    echo "❌ 冲突: $file"
  fi
done
```

### 步骤 4: 检查异步组件

```bash
# 客户端组件不能是 async
grep -r "use client" src/app --include="*.tsx" -A 5 | grep "export default async"
```

---

## 通用修复模式

### 模式 1: 服务器数据 → 客户端渲染

```tsx
// app/page.tsx (服务器组件 - 获取数据)
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import PageClient from "./page-client";

export default async function Page() {
  const session = await auth();
  const data = await prisma.user.findMany();
  
  return <PageClient session={session} data={data} />;
}

// app/page-client.tsx (客户端组件 - 交互逻辑)
"use client";
import { useState, useEffect } from "react";

export default function PageClient({ session, data }) {
  const [count, setCount] = useState(0);
  
  useEffect(() => {
    // 客户端逻辑
  }, []);
  
  return <div>...</div>;
}
```

### 模式 2: 完全客户端页面（无服务器数据）

```tsx
// app/page.tsx (纯客户端)
"use client";

import { useState, useEffect } from "react";

export default function Page() {
  const [data, setData] = useState(null);
  
  useEffect(() => {
    // 通过 API 获取数据
    fetch("/api/data").then(r => r.json()).then(setData);
  }, []);
  
  return <div>...</div>;
}
```

### 模式 3: 服务器组件 + 客户端岛屿

```tsx
// app/page.tsx (服务器组件 - 默认)
import ClientButton from "./client-button";

export default async function Page() {
  const data = await fetchData();
  
  return (
    <div>
      <h1>{data.title}</h1> {/* 服务器渲染 */}
      <ClientButton /> {/* 客户端岛屿 */}
    </div>
  );
}

// app/client-button.tsx (客户端岛屿)
"use client";
export default function ClientButton() {
  return <button onClick={() => alert("Clicked")}>Click</button>;
}
```

---

## 决策树：何时使用 "use client"

```
需要以下功能吗？
├─ React Hooks (useState, useEffect, useContext, etc.)
│  └─ ✅ 需要 "use client"
├─ 浏览器 API (window, document, localStorage)
│  └─ ✅ 需要 "use client"
├─ 事件处理器 (onClick, onChange, onSubmit)
│  └─ ✅ 需要 "use client"
├─ 动画库 (GSAP, Framer Motion, etc.)
│  └─ ✅ 需要 "use client"
├─ 第三方客户端库 (React Hook Form, etc.)
│  └─ ✅ 需要 "use client"
└─ 以下功能吗？
   ├─ 数据库查询 (Prisma)
   │  └─ ❌ 保持服务器组件
   ├─ 服务器端认证 (auth())
   │  └─ ❌ 保持服务器组件
   ├─ 服务器端重定向 (redirect())
   │  └─ ❌ 保持服务器组件
   ├─ 环境变量读取 (process.env.SECRET)
   │  └─ ❌ 保持服务器组件
   └─ 导出 metadata
      └─ ❌ 保持服务器组件
```

---

## 自动检查脚本

```bash
#!/bin/bash
# check-rsc-compliance.sh - 检查 RSC 规范

echo "=== RSC 规范检查 ==="
echo ""

# 1. 检查客户端组件调用服务器端函数
echo "1. 检查客户端组件中的 auth() 调用..."
for file in $(grep -r "use client" src/app --include="*.tsx" -l); do
  if grep -q "auth()" "$file"; then
    echo "  ❌ $file: 客户端组件调用 auth()"
  fi
done

# 2. 检查客户端组件导出 metadata
echo "2. 检查客户端组件导出 metadata..."
for file in $(grep -r "use client" src/app --include="*.tsx" -l); do
  if grep -q "export.*metadata" "$file"; then
    echo "  ❌ $file: 客户端组件导出 metadata"
  fi
done

# 3. 检查客户端组件使用 async
echo "3. 检查客户端组件使用 async..."
for file in $(grep -r "use client" src/app --include="*.tsx" -l); do
  if grep -A 5 "use client" "$file" | grep -q "export default async"; then
    echo "  ❌ $file: 客户端组件不能是 async"
  fi
done

# 4. 检查服务器组件使用 Hooks
echo "4. 检查服务器组件使用 Hooks..."
for file in $(find src/app -name "*.tsx" -type f); do
  if ! grep -q "use client" "$file" && grep -q "useState\|useEffect\|useContext" "$file"; then
    echo "  ⚠️  $file: 服务器组件使用 Hooks（可能需要添加 'use client'）"
  fi
done

echo ""
echo "=== 检查完成 ==="
```

---

## Pre-commit Hook

将此脚本添加到 `.husky/pre-commit`:

```bash
#!/bin/sh
. "$(dirname "$0")/_/husky.sh"

echo "🔍 检查 React Server Components 规范..."

# 运行 RSC 检查
bash scripts/check-rsc-compliance.sh

if [ $? -ne 0 ]; then
  echo ""
  echo "❌ RSC 规范检查失败！"
  echo "请修复上述问题后再提交。"
  echo "参考文档: docs/RSC_TROUBLESHOOTING.md"
  exit 1
fi

echo "✅ RSC 规范检查通过"
```

---

## 参考资源

- [Next.js Server Components](https://nextjs.org/docs/app/building-your-application/rendering/server-components)
- [Next.js Client Components](https://nextjs.org/docs/app/building-your-application/rendering/client-components)
- [React Server Components RFC](https://github.com/reactjs/rfcs/blob/main/text/0188-server-components.md)
- [When to use Server vs Client Components](https://nextjs.org/docs/app/building-your-application/rendering/composition-patterns)
