import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import yaml from "js-yaml";

/**
 * 部署流程的回归测试。
 *
 * 这不是样式检查 —— 每一条都对应一个真实踩过的坑：
 *
 *   1. `docker compose run` 会接管 stdin，把通过 `ssh 'bash -s' < 脚本`
 *      送过去的脚本剩下部分当输入吃掉，bash 读到 EOF，脚本提前结束。
 *      `up -d` 从没执行，容器还是旧的，而部署报告成功。连踩三次。
 *   2. 服务器端的 `docker compose build app` 忘了删，线上构建和 CI 构建
 *      同时跑，线上那个把 1.9GB 内存的机器压到冻结。
 *   3. 验收在容器 healthy 之前就检查，会把成功的部署判成失败。
 *   4. StrictHostKeyChecking=no 让 SSH 通道不验证主机。
 */

const workflowPath = path.join(process.cwd(), ".github", "workflows", "deploy.yml");
const workflow = yaml.load(readFileSync(workflowPath, "utf8")) as {
  jobs: Record<string, { steps: Array<{ name?: string; uses?: string; run?: string; with?: Record<string, string> }> }>;
};

const deploySteps = workflow.jobs.deploy?.steps ?? [];
const deployScript = deploySteps.find((s) => s.name === "Deploy Web from staged checkout")?.run ?? "";
const verifyScript = deploySteps.find((s) => s.name === "Verify Web")?.run ?? "";
const allScripts = deploySteps.map((s) => s.run ?? "").join("\n");

test("the deploy script exists", () => {
  assert.ok(deployScript.length > 0, "找不到部署脚本");
});

test("every compose command reads stdin from /dev/null", () => {
  // compose 会接管 stdin；不显式断开，它会吃掉脚本的后半段。
  const composeLines = deployScript
    .split("\n")
    .filter((line) => line.includes("${COMPOSE[@]}") && !line.trimStart().startsWith("#"));

  assert.ok(composeLines.length > 0, "没有找到 compose 调用");
  for (const line of composeLines) {
    assert.ok(
      line.includes("< /dev/null"),
      `compose 命令没有断开 stdin，会吃掉脚本后续内容: ${line.trim()}`,
    );
  }
});

test("the image is never built on the production host", () => {
  // 这台机器只有 1.9GB 内存 / 2 核，在线上 next build 会把全站拖死。
  assert.ok(
    !/"\$\{COMPOSE\[@\]\}"[^"]*build app/.test(deployScript),
    "部署脚本里还有服务器端构建",
  );
  assert.ok(
    deployScript.includes("docker image inspect msgflowweb:latest"),
    "缺少镜像存在性检查",
  );
});

test("the container is force-recreated", () => {
  // compose 不会因为镜像 tag 指向了新的 image ID 就重建容器。
  assert.ok(
    deployScript.includes("--force-recreate"),
    "缺少 --force-recreate，容器会继续跑旧镜像",
  );
});

test("the deploy waits for the container to be healthy", () => {
  assert.ok(
    /healthy\*/.test(deployScript),
    "部署没有等容器 healthy —— healthcheck 的 start_period 是 30 秒",
  );
});

test("the verify step compares the running image with the shipped one", () => {
  assert.ok(
    verifyScript.includes("running_image") && verifyScript.includes("loaded_image"),
    "验收没有核对运行中的镜像是不是刚传上来的那个",
  );
});

test("the host key is always verified", () => {
  assert.ok(
    !allScripts.includes("StrictHostKeyChecking=no"),
    "有地方还在用 StrictHostKeyChecking=no",
  );
  assert.ok(
    allScripts.includes("StrictHostKeyChecking=yes"),
    "没有开启主机密钥校验",
  );
});

test("the password never reaches the process argument list", () => {
  // sshpass -p 会把密码暴露在 argv 里，任何同机器的进程都能读到。
  assert.ok(!allScripts.includes("sshpass -p"), "还有 sshpass -p 的用法");
  for (const step of deploySteps) {
    if ((step.run ?? "").includes("sshpass -e")) {
      assert.ok(
        step.with === undefined && true,
        "占位",
      );
      assert.ok(
        (step as { env?: Record<string, string> }).env?.SSHPASS !== undefined,
        `步骤 ${step.name} 用了 sshpass -e 但没有提供 SSHPASS 环境变量`,
      );
    }
  }
});
