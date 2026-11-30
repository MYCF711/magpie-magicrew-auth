// creds-race：CDP 窗口 与 本机浏览器 的凭据竞速。纯离线：全部假值、不打网络、不开浏览器。
//
// 要钉住的行为（每条都对应一次真机踩坑）：
//   ① CDP 先给出可用凭据 → source:"cdp"
//   ② 本机先给出可用凭据 → source:"local"，CDP 的迟到结果不许翻盘
//   ③ 本机给出不可用凭据（org 在 known 列表 / 没有 jwt）→ 不采纳，继续等 CDP
//   ④ readLocal 连续抛错 → 不影响 CDP 成功
//   ⑤ 两路都超时 → null，且在 timeout + 2*interval 内收尾（定时器必须清干净）
//   ⑥ 静态断言：methods.mjs 的浏览器登录分支走 waitForCredsFromEither，不再只有一条 waitForCreds

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { waitForCredsFromEither } from "../src/creds-race.mjs"

let checks = 0
const ok = (cond, msg) => {
  assert.ok(cond, msg)
  checks++
}

const FAKE_CDP = { jwt: "eyJ.fake.cdp", org: "orgcdp10001" }
const FAKE_LOCAL = { jwt: "eyJ.fake.local", org: "orglocal20002", browser: "Edge", profile: "Default" }
const KNOWN = ["orgknown9999"]

/** 与 oauth 分支里那个守卫同义：JWT 得像样、有组织码、且不是已经加过的号 */
const acceptable = (creds) =>
  Boolean(creds?.jwt?.startsWith("eyJ") && creds.org && !KNOWN.includes(creds.org))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ─── ① CDP 先给出可用凭据 ───────────────────────────────────────────
{
  const r = await waitForCredsFromEither({
    waitCdp: async () => FAKE_CDP,
    readLocal: () => null,
    isAcceptable: acceptable,
    intervalMs: 20,
    timeoutMs: 2000,
  })
  ok(r?.source === "cdp", `① 应取 CDP，实际 ${r?.source}`)
  ok(r.creds === FAKE_CDP, "① 应原样透传 CDP 凭据")
}

// ─── ② 本机先给出可用凭据，CDP 迟到不许翻盘 ─────────────────────────
{
  let releaseCdp
  const cdp = new Promise((resolve) => {
    releaseCdp = resolve
  })
  const logs = []
  let acceptCalls = 0
  const t0 = Date.now()
  const r = await waitForCredsFromEither({
    waitCdp: () => cdp,
    readLocal: () => FAKE_LOCAL,
    isAcceptable: (creds) => {
      acceptCalls++
      return acceptable(creds)
    },
    intervalMs: 20,
    timeoutMs: 2000,
    log: (m) => logs.push(m),
  })
  const took = Date.now() - t0
  ok(r?.source === "local", `② 应取本机，实际 ${r?.source}`)
  ok(r.creds === FAKE_LOCAL, "② 应原样透传本机凭据")
  ok(took < 200, `② 本机第一次就命中，不该等 CDP（实际 ${took}ms）`)

  // 迟到结果：只允许被丢弃 —— 连 isAcceptable 都不该再被调用（否则等于二次采纳）
  const callsBefore = acceptCalls
  releaseCdp(FAKE_CDP)
  await sleep(30)
  ok(acceptCalls === callsBefore, "② CDP 迟到结果不该再参与判定")
  ok(!logs.some((m) => /本机读取失败/.test(m)), "② 本机那一路不该报错")
}

// ─── ③ 本机不可用（无 jwt / org 已加过）→ 继续等 CDP ────────────────
{
  const seq = [{ org: "x" }, { jwt: "eyJ.fake", org: KNOWN[0] }, null]
  let i = 0
  const r = await waitForCredsFromEither({
    waitCdp: async () => {
      await sleep(70)
      return FAKE_CDP
    },
    readLocal: () => seq[i++ % seq.length],
    isAcceptable: acceptable,
    intervalMs: 15,
    timeoutMs: 2000,
  })
  ok(r?.source === "cdp", `③ 本机不可用时应由 CDP 兜底，实际 ${r?.source}`)
  ok(r.creds === FAKE_CDP, "③ CDP 凭据应原样返回")
  ok(i >= 2, `③ 本机应被读过多轮，实际 ${i} 次`)
}

// ─── ③b 本机给的是已加过的号（org 在 known 列表）→ 不采纳 ─────────
{
  const r = await waitForCredsFromEither({
    waitCdp: async () => {
      await sleep(40)
      return FAKE_CDP
    },
    readLocal: () => ({ jwt: "eyJ.fake.known", org: KNOWN[0] }),
    isAcceptable: acceptable,
    intervalMs: 10,
    timeoutMs: 2000,
  })
  ok(r?.source === "cdp", "③b 已加过的号不许被「接」一次")
}

// ─── ④ readLocal 连续抛错 → CDP 仍然成功 ───────────────────────────
{
  let reads = 0
  const logs = []
  const r = await waitForCredsFromEither({
    waitCdp: async () => {
      await sleep(60)
      return FAKE_CDP
    },
    readLocal: () => {
      reads++
      throw new Error("leveldb locked")
    },
    isAcceptable: acceptable,
    intervalMs: 10,
    timeoutMs: 2000,
    log: (m) => logs.push(m),
  })
  ok(r?.source === "cdp", `④ 本机读挂了也得靠 CDP 成功，实际 ${r?.source}`)
  ok(reads >= 2, `④ 抛错后应继续下一轮，实际只读了 ${reads} 次`)
  ok(logs.some((m) => /本机读取失败/.test(m)), "④ 读取失败应留日志")
}

// ─── ④b waitCdp reject → 本机仍然能成功 ───────────────────────────
{
  const r = await waitForCredsFromEither({
    waitCdp: async () => {
      throw new Error("cdp port gone")
    },
    readLocal: () => FAKE_LOCAL,
    isAcceptable: acceptable,
    intervalMs: 10,
    timeoutMs: 2000,
  })
  ok(r?.source === "local", `④b CDP 挂了应回落到本机，实际 ${r?.source}`)
}

// ─── ⑤ 两路都超时 → null，且按时收尾 ───────────────────────────────
{
  const timeoutMs = 80
  const intervalMs = 40
  const t0 = Date.now()
  const r = await waitForCredsFromEither({
    waitCdp: () => new Promise(() => {}), // 永不解析
    readLocal: () => null,
    isAcceptable: acceptable,
    intervalMs,
    timeoutMs,
  })
  const took = Date.now() - t0
  ok(r === null, `⑤ 两路都没有应返回 null，实际 ${JSON.stringify(r)}`)
  ok(took < timeoutMs + 2 * intervalMs + 60, `⑤ 应在 timeout+2*interval 内收尾，实际 ${took}ms`)
  ok(took >= timeoutMs - 5, `⑤ 不该早于 timeout 收尾，实际 ${took}ms`)
}

// ─── ⑥ 静态断言：oauth 浏览器登录分支走竞速 ────────────────────────
{
  const methods = readFileSync(new URL("../src/hooks/methods.mjs", import.meta.url), "utf8")

  const bStart = methods.indexOf("${c.SHORT} 浏览器登录")
  const mStart = methods.indexOf("${c.SHORT} 登录态（JWT + 组织码）")
  ok(bStart > 0 && mStart > bStart, "⑥ 应能在 methods.mjs 里切出浏览器登录分支")
  const section = methods.slice(bStart, mStart)

  ok(/waitForCredsFromEither\s*\(/.test(section), "⑥ 浏览器登录分支必须用 waitForCredsFromEither")
  ok(/waitCdp\s*:\s*\(\)\s*=>\s*browser\.waitForCreds\s*\(/.test(section), "⑥ waitCdp 应沿用 browser.waitForCreds")
  ok(/readLocal\s*:\s*\(\)\s*=>\s*readLocalCreds\s*\(\s*hostFragment\s*\)/.test(section), "⑥ readLocal 应读本机浏览器")
  ok(/isAcceptable\s*:/.test(section), "⑥ 必须显式给出 isAcceptable 守卫")
  ok(/acceptCreds\s*\(\s*c\s*,\s*creds\s*\)/.test(section), "⑥ 守卫统一走 acceptCreds（已知 org 且会话相同才拒绝）")
  ok(/source\s*===\s*"local"/.test(section), "⑥ 命中本机要单独处理（关掉自开窗口）")
  ok(/closeSession\s*\(\s*session\s*\)/.test(section), "⑥ 命中本机后仍要关掉自己开的窗口")
  ok(!/await\s+browser\.waitForCreds\s*\(/.test(section), "⑥ 不许再出现「只有 waitForCreds 一条等待」的写法")

  // 兜底那条「登录态（JWT + 组织码）」不许被顺手改掉
  const manual = methods.slice(mStart)
  ok(!/waitForCredsFromEither\s*\(/.test(manual), "⑥ 登录态（JWT + 组织码）那条不该掺进竞速")
  ok(/\bprompts\s*:/.test(manual), "⑥ 登录态（JWT + 组织码）仍是手填表单")

  // ⓿ 那次「点登录时先读一次本机」的守卫要留着（在 authorize 体里，位于 label 之后）
  ok(
    /const\s+local\s*=\s*readLocalCreds\s*\(\s*hostFragment\s*\)/.test(section),
    "⓿ 的预读不许删掉",
  )
  ok(/opened\s*:\s*true,\s*\/\/\s*凭据来自本机浏览器/.test(section), "⓿ 命中本机时仍要 opened:true")
}

console.log(`creds-race: ${checks} 条断言全过`)
