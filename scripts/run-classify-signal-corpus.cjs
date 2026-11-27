const path = require("node:path");

// The production runner image intentionally does not include tsconfig.json.
// Pin the compiler settings here so the same entrypoint works from a checkout
// and from inside the deployed image.
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: {
    module: "CommonJS",
    moduleResolution: "node",
    target: "ES2017",
    esModuleInterop: true,
  },
});

require("tsconfig-paths").register({
  baseUrl: path.resolve(__dirname, ".."),
  paths: {
    "@/*": ["src/*"],
  },
});

require("./classify-signal-corpus.ts");
