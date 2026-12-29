// CLI 引导：ts-node（transpile-only）+ `@/*` 路径别名 + 环境变量。
// 用法：
//   node -r ./scripts/register-ts-cli.cjs scripts/backfill-paper-signal-candidates.ts --from=2026-12-15 --to=2026-12-29
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: {
    module: "CommonJS",
    moduleResolution: "node",
  },
});

require("tsconfig-paths").register({
  baseUrl: __dirname + "/..",
  paths: {
    "@/*": ["src/*"],
  },
});

// 与 next dev 一致的优先级：.env.local 覆盖 .env。
const path = require("node:path");
const dotenv = require("dotenv");
dotenv.config({ path: path.join(__dirname, "..", ".env.local") });
dotenv.config({ path: path.join(__dirname, "..", ".env") });