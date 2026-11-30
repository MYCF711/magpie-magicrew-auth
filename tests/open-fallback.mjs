// ⓿「本机已有登录态」分支失败时必须真的开窗，不能只返回 opened:true。
//
//   node tests/open-fallback.mjs        （失败 exit 1）
//
// 2026-12-01 真机：点「浏览器登录」后 Edge 窗口根本没出现，直接报
// 「登录未完成 / 上游临时不可用（HTTP 405 HTML）」。根因是 ⓿ 预读命中后
// authorize 返回 opened:true（语义是「插件已开窗」），但这条分支从未开窗；
// 校验被 WAF 打回 405 时，用户既没窗口也没登录态。
//
// 本测试全部用注入假实现：不开浏览器、不打网络、不碰真实凭据。

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { makeMethods } from "../src/hooks/methods.mjs"

let pass = 0
let fail = 0
async function check(name, fn) {
  try {
    await fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    fail++
    console.log(`  ✗ ${name}`)
    console.log(`      ${String(e?.message ?? e).split("\n")[0]}`)
  }
}

const c = {
  id: "magicrew-intl",
  SHORT: "麦吉 MagiCrew",
  web: "https://www.magicrew.ai",
  host: "https://magic-service.magicrew.ai",
}

const LOCAL = { jwt: "eyJ.fake.local", org: "orglocal0001", browser: "Edge" }
const WINDOW = { jwt: "eyJ.fake.window", org: "orgwindow0002", name: "Tester" }

/** 造一份只走内存的登录方法；所有副作用都计数。 */
function harness({ verifyImpl, waitImpl, launchImpl, local = LOCAL, accept = true }) {
  const calls = { launch: [], write: [], noteOrg: 0, noteLoginFailure: 0, after: 0, kickoff: 0, verify: 0 }
  const deps = {
    inviteToUse: () => null,
    inviteNote: () => "",
    readLocalCreds: () => local,
    acceptCreds: () => accept,
    retryTransient: (fn) => fn(),
    verifySignIn: async (...args) => {
      calls.verify++
      return verifyImpl(...args)
    },
    issueGatewayKey: async () => ({ apiKey: "mgw_fake", refreshToken: "rt_fake" }),
    writeSession: (...args) => calls.write.push(args),
    noteOrg: () => calls.noteOrg++,
    readKnownOrgs: () => [],
    afterSignIn: async () => {
      calls.after++
    },
    kickoffOnboarding: () => {
      calls.kickoff++
    },
    fetchWho: async () => ({ name: "Tester" }),
    noteLoginFailure: () => calls.noteLoginFailure++,
    waitForCredsFromEither: waitImpl,
    launchLoginBrowser: launchImpl,
    closeLoginBrowser: async () => {},
  }
  const methods = makeMethods(c, deps)
  const method = methods.find((m) => m.type === "oauth" && m.label.includes("浏览器登录"))
  assert.ok(method, "找不到浏览器登录方法")
  return { method, calls }
}

const http405 = () => Object.assign(new Error("上游返回 HTML 错误页，不是接口响应（HTTP 405）"), { status: 405, edge: true })
const auth401 = () => Object.assign(new Error("token无效"), { status: 401, code: 401 })
const verifyOk = () => ({ ok: true, quota: true, points: {} })

// ══ ① 405 → 掉进回落开窗，URL 正确，拿到凭据后 success + writeSession 一次 ══

console.log("⓿ 非凭证失败 → 真正开窗")

await check("405 触发 launchLoginBrowser，且传入官方登录页 URL", async () => {
  const launched = []
  let n = 0
  const h = harness({
    verifyImpl: () => {
      n++
      if (n === 1) throw http405()
      return verifyOk()
    },
    launchImpl: async (url) => {
      launched.push(url)
      return { name: "FakeEdge" }
    },
    waitImpl: async () => ({ source: "cdp", creds: WINDOW }),
  })

  const auth = await h.method.authorize({})
  assert.equal(auth.opened, true, "⓿ 命中时应快速返回 opened:true")
  const r = await auth.callback()

  assert.equal(r.type, "success")
  assert.deepEqual(launched, ["https://www.magicrew.ai/login"], "应打开官网登录页")
  assert.equal(h.calls.write.length, 1, "writeSession 只能调用一次")
  assert.equal(h.calls.noteOrg, 1, "成功后 noteOrg 一次")
  assert.equal(h.calls.verify, 2, "第一次本机校验 405，回落窗口后再验一次")
})

await check("回落拿到凭据 → 返回 success，且凭据来自窗口", async () => {
  let n = 0
  const h = harness({
    verifyImpl: () => {
      n++
      if (n === 1) throw http405()
      return verifyOk()
    },
    launchImpl: async () => ({ name: "FakeEdge" }),
    waitImpl: async ({ isAcceptable }) => {
      assert.equal(isAcceptable(WINDOW), true)
      return { source: "cdp", creds: WINDOW }
    },
  })
  const auth = await h.method.authorize({})
  const r = await auth.callback()
  assert.equal(r.type, "success")
  assert.equal(r.uid, WINDOW.org)
  assert.equal(r.accountId, WINDOW.name)
})

// ══ ② 回落拿不到凭据 → failed，文案指向窗口/浏览器，不判失效 ═══════════

await check("回落窗口超时 → failed，文案含「窗口」或「浏览器」", async () => {
  let n = 0
  const h = harness({
    verifyImpl: () => {
      n++
      if (n === 1) throw http405()
      return verifyOk()
    },
    launchImpl: async () => ({ name: "FakeEdge" }),
    waitImpl: async () => null,
  })
  const auth = await h.method.authorize({})
  const r = await auth.callback()
  assert.equal(r.type, "failed")
  assert.match(r.error, /窗口|浏览器/)
  assert.doesNotMatch(r.error, /登录态已失效/)
  assert.equal(h.calls.write.length, 0)
  assert.equal(h.calls.noteOrg, 0, "没拿到凭据不许 noteOrg")
})

// ══ ③ 凭证类错误不回落，直接 failed + noteOrg ═════════════════════════

await check("401 token 无效 → 不调用 launch，直接 failed 且 noteOrg", async () => {
  let launched = 0
  const h = harness({
    verifyImpl: () => {
      throw auth401()
    },
    launchImpl: async () => {
      launched++
      return { name: "FakeEdge" }
    },
    waitImpl: async () => ({ source: "cdp", creds: WINDOW }),
  })
  const auth = await h.method.authorize({})
  const r = await auth.callback()
  assert.equal(r.type, "failed")
  assert.equal(launched, 0, "凭证类错误不许开窗")
  assert.equal(h.calls.noteOrg, 1, "凭证类错误要 noteOrg")
  assert.equal(h.calls.write.length, 0)
})

// ══ ④ 浏览器打不开 → failed 文案说明「打不开浏览器」，不判失效 ═════════

await check("launchLoginBrowser 抛错 → failed 文案含「打不开浏览器」", async () => {
  let n = 0
  const h = harness({
    verifyImpl: () => {
      n++
      if (n === 1) throw http405()
      return verifyOk()
    },
    launchImpl: async () => {
      throw new Error("找不到 Edge")
    },
    waitImpl: async () => ({ source: "cdp", creds: WINDOW }),
  })
  const auth = await h.method.authorize({})
  const r = await auth.callback()
  assert.equal(r.type, "failed")
  assert.match(r.error, /打不开浏览器/)
  assert.doesNotMatch(r.error, /登录态已失效/)
  assert.equal(h.calls.noteOrg, 0)
  assert.equal(h.calls.write.length, 0)
})

// ══ ⑤ 静态断言 ═════════════════════════════════════════════════════════

console.log("methods.mjs 静态断言")

const methods = readFileSync(new URL("../src/hooks/methods.mjs", import.meta.url), "utf8")
const start = methods.indexOf("// ⓿")
const end = methods.indexOf("// 浏览器登录是**可选能力**", start)
assert.ok(start > 0 && end > start, "找不到 ⓿ 分支边界")
const branch = methods.slice(start, end)

await check("⓿ 分支 catch 里存在 openAndWait 回落调用", () => {
  assert.match(branch, /return\s+await\s+openAndWait\s*\(\s*url\s*,\s*hostFragment\s*\)/)
})

await check("noteOrg 仍只在 isAuthRejection 分支里（⓿ 失败路径）", () => {
  const writeAt = branch.indexOf("writeSession(c.id, local.jwt, local.org)")
  assert.ok(writeAt > 0)
  const failPath = branch.slice(0, writeAt)
  const authAt = failPath.indexOf("isAuthRejection(")
  const noteAt = failPath.indexOf("noteOrg(")
  assert.ok(authAt > 0 && noteAt > authAt, `auth@${authAt} note@${noteAt}`)
  assert.equal((failPath.match(/noteOrg\s*\(/g) || []).length, 1)
})

await check("openAndWait 内同时有 launchLoginBrowser 与 waitForCredsFromEither", () => {
  const fnStart = methods.indexOf("async function openAndWait")
  assert.ok(fnStart > 0)
  const fn = methods.slice(fnStart, methods.indexOf("// ⓿", fnStart))
  assert.match(fn, /launchLoginBrowser/)
  assert.match(fn, /waitForCredsFromEither\s*\(/)
  assert.match(fn, /waitCdp\s*:\s*\(\)\s*=>\s*browser\.waitForCreds\s*\(/)
  assert.match(fn, /isAcceptable\s*:\s*\(creds\)\s*=>\s*acceptCreds\s*\(\s*c\s*,\s*creds\s*\)/)
})

await check("api.mjs 未被本次开窗修复改动（无 allowBrowserFallback）", () => {
  const api = readFileSync(new URL("../src/api.mjs", import.meta.url), "utf8")
  assert.doesNotMatch(api, /allowBrowserFallback/)
})

console.log(`\n${pass} 通过 · ${fail} 失败`)
process.exit(fail ? 1 : 0)
