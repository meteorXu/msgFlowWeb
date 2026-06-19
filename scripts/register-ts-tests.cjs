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
