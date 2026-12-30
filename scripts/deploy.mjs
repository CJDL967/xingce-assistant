import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const versionFiles = [
  ["index.html", /<meta name="app-version" content="v(\d+)">/],
  ["sw.js", /const version = "v(\d+)";/],
];
const siteFiles = ["index.html", "sw.js", "app.js", "styles.css", "manifest.webmanifest", "assets/glisse-runtime.js"];
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const github = path => JSON.parse(execFileSync("gh", ["api", path], { cwd: root, encoding: "utf8" }));
const file = path => new URL(path, new URL("../", import.meta.url));

function run(command, args) {
  execFileSync(command, args, { cwd: root, stdio: "inherit" });
}

function releaseVersion(read) {
  const versions = versionFiles.map(([path, pattern]) => Number(pattern.exec(read(path))?.[1]));
  if (!Number.isSafeInteger(versions[0]) || versions[0] < 1 || versions[0] !== versions[1]) {
    throw new Error("index.html 与 sw.js 的版本号必须一致，格式为 v 加正整数。");
  }
  return versions[0];
}

async function fetchFile(url, path) {
  const response = await fetch(new URL(path, url), { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`线上 ${path} 返回 HTTP ${response.status}。`);
  return Buffer.from(await response.arrayBuffer());
}

async function verifyPages(repo, url, commit, version) {
  const expected = siteFiles.map(path => execFileSync("git", ["show", `${commit}:${path}`], { cwd: root }));
  const deadline = Date.now() + 300000;
  console.log(`等待 GitHub Pages 构建 v${version} 并刷新线上资源…`);
  while (Date.now() < deadline) {
    const build = github(`repos/${repo}/pages/builds/latest`);
    if (build.commit === commit && build.status === "errored") {
      throw new Error(build.error?.message || "GitHub Pages 构建失败，请查看仓库的 Actions。");
    }
    if (build.commit === commit && build.status === "built") {
      const live = await Promise.allSettled(siteFiles.map(path => fetchFile(url, path)));
      if (live.every((result, index) => result.status === "fulfilled" && result.value.equals(expected[index]))) {
        console.log(`v${version} 已发布并通过线上资源核对\n${url}`);
        return;
      }
    }
    await wait(5000);
  }
  throw new Error("等待 Pages 上线超时。可重跑同一命令继续核对，已经推送的版本号会保留。");
}

async function deploy(dryRun) {
  const branch = git("branch", "--show-current");
  const origin = git("remote", "get-url", "origin");
  const pushOrigin = git("remote", "get-url", "--push", "origin");
  const githubRepo = url => /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1];
  const repo = githubRepo(origin);
  if (!repo || githubRepo(pushOrigin)?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error("origin 的读取地址和推送地址必须指向同一个 GitHub 仓库。");
  }
  const pages = github(`repos/${repo}/pages`);
  if (!branch || pages.build_type !== "legacy" || pages.source?.branch !== branch ||
      pages.source.path !== "/" || !pages.html_url) {
    throw new Error("请在 GitHub Pages 启用从分支根目录发布，并切换到该发布分支。");
  }
  if (git("diff", "--name-only") || git("ls-files", "--others", "--exclude-standard") || git("ls-files", "-u")) {
    throw new Error("有未暂存、新增或冲突的文件。请先检查并暂存本次要发布的文件，或提交这些改动。");
  }

  const ref = `refs/heads/${branch}`;
  const remoteHead = git("ls-remote", "--exit-code", "origin", ref).split("\t")[0];
  let head = git("rev-parse", "HEAD");
  if (spawnSync("git", ["merge-base", "--is-ancestor", remoteHead, head], { cwd: root }).status !== 0) {
    throw new Error("本地分支尚未包含远端发布分支的最新提交。请先拉取并整合远端改动。");
  }
  const staged = Boolean(git("diff", "--cached", "--name-only"));
  const pending = staged || head !== remoteHead;
  const remoteVersion = releaseVersion(path => git("show", `${remoteHead}:${path}`));
  const current = releaseVersion(path => readFileSync(file(path), "utf8"));
  if (current < remoteVersion) throw new Error(`本地 v${current} 低于远端 v${remoteVersion}，请检查版本号。`);
  const version = pending && current === remoteVersion ? current + 1 : current;

  console.log(`${dryRun ? "预演" : "发布"} ${repo} 的 ${branch} 分支 · v${version}`);
  run("git", ["diff", "--cached", "--check"]);
  run("npm", ["run", "check"]);
  run("npm", ["test"]);
  if (dryRun) {
    console.log("预演通过。未修改文件、创建提交或推送。");
    return;
  }
  if (version !== current) {
    for (const [path, pattern] of versionFiles) {
      const source = readFileSync(file(path), "utf8");
      writeFileSync(file(path), source.replace(pattern, match => match.replace(`v${current}`, `v${version}`)));
    }
    run("git", ["add", "--", ...versionFiles.map(([path]) => path)]);
  }
  if (staged || version !== current) {
    run("git", ["commit", "-m", `发布行测助手 v${version}`]);
    head = git("rev-parse", "HEAD");
  }
  if (head !== remoteHead) run("git", ["push", "origin", `HEAD:${ref}`]);
  await verifyPages(repo, pages.html_url, head, version);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log("npm run deploy              检查、提交并发布到 GitHub Pages\nnpm run deploy -- --dry-run  仅预演和测试");
} else {
  try {
    const dryRun = args.length === 1 && args[0] === "--dry-run";
    if (args.length && !dryRun) throw new Error("未知参数，请运行 npm run deploy -- --help。");
    await deploy(dryRun);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
