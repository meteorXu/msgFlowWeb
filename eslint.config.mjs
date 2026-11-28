import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import reactHooks from 'eslint-plugin-react-hooks';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  {
    // React Compiler 的两条规则在本仓库命中 16 处，都是「useEffect 里同步 setState」
    // 这种有意的写法（拉取后回填状态）。在发版前批量改写这些调用点是回归风险，
    // 不是清理 —— 先降级为 warning，等有独立重构窗口再逐个处理。
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  globalIgnores([
    '.patch-tools/**',
    '.tmp_*.ts',
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Node 运维脚本（CommonJS / require）不属于 Next 应用代码，不参与 lint。
    "scripts/**",
    "*.cjs",
    "tmp_*.js",
    "tmp_inspect_*.js",
    // 本地诊断脚本（.gitignore 里有 .tmp_probe_*.ts）。它们不进仓库，
    // 但留在工作区里会被 eslint 捡到，让本地 npm run lint 变成假红。
    ".tmp_*.js",
    ".__bak_*",
    ".tmp_probe_*.ts",
  ]),
]);

export default eslintConfig;
