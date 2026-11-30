// 临时故障（504 / 5xx / 网络抖动）不许被说成「登录态失效」。
//
//   node tests/transient.mjs        （失败 exit 1）
//
// 2026-12-01 真机：本机带 HTTPS_PROXY=http://127.0.0.1:<port>（本机代理），登录校验读积分只给 2 秒，
// 代理回 HTTP 504；旧代码在 ⓿ 分支把任何异常都当「本机 Edge 登录态已失效」，
// 还顺手 noteOrg() 把有效 org 记成「加过」。这里锁住三件事：
//
//   ① isTransientFailure 的判据边界（凭证类优先，不认识的错误不猜）；
//   ② retryTransient 只重试临时故障；
//   ③ ⓿ 分支的 noteOrg 只出现在 isAuthRejection 分支里，且登录校验给了 12 秒。

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { isTransientFailure, retryTransient, verifySignIn } from "../src/api.mjs"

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

/** 造一个带附加字段的错误（status / edge / code）。 */
const err = (message, props = {}) => Object.assign(new Error(message), props)
const HTTP_504 = () => err("HTTP 504", { status: 504 })
const AUTH_401 = () => err("token无效", { status: 401, code: 401 })

// ══ 一、isTransientFailure ══════════════════════════════════════════════

console.log("isTransientFailure：只有临时故障算")

await check("{status:504} → true", () => {
  assert.equal(isTransientFailure(HTTP_504()), true)
})
await check("{status:503} → true", () => {
  assert.equal(isTransientFailure(err("HTTP 503", { status: 503 })), true)
})
await check("{edge:true} → true（边缘层空 body / HTML）", () => {
  assert.equal(isTransientFailure(err("HTTP 403", { status: 403, edge: true })), true)
})
await check("{status:401} → false", () => {
  assert.equal(isTransientFailure(err("unauthorized", { status: 401 })), false)
})
await check("token 无效文案 → false", () => {
  assert.equal(isTransientFailure(new Error("token无效")), false)
})
await check('普通 Error("boom") → false', () => {
  assert.equal(isTransientFailure(new Error("boom")), false)
})
await check("凭证类优先：status 500 但上游说 token 无效 → false", () => {
  assert.equal(isTransientFailure(err("token无效", { status: 500, code: 401 })), false)
})
await check("null / undefined → false", () => {
  assert.equal(isTransientFailure(null), false)
  assert.equal(isTransientFailure(undefined), false)
})

// ══ 二、retryTransient ══════════════════════════════════════════════════

console.log("retryTransient：只重试临时故障")

await check("前两次 504、第三次成功 → 返回成功且调用 3 次", async () => {
  let calls = 0
  const slept = []
  const r = await retryTransient(
    async () => {
      calls++
      if (calls < 3) throw HTTP_504()
      return "ok"
    },
    { sleep: async (ms) => { slept.push(ms) } },
  )
  assert.equal(r, "ok")
  assert.equal(calls, 3)
  assert.deepEqual(slept, [400, 1200], "默认退避应为 400ms + 1200ms")
})

await check("连续 3 次 504 → 抛错且调用 3 次", async () => {
  let calls = 0
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          calls++
          throw HTTP_504()
        },
        { sleep: async () => {} },
      ),
    /HTTP 504/,
  )
  assert.equal(calls, 3)
})

await check("401 → 只调用 1 次立即抛（且不 sleep）", async () => {
  let calls = 0
  const authErr = AUTH_401()
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          calls++
          throw authErr
        },
        { sleep: async () => { throw new Error("401 不该重试 / 不该 sleep") } },
      ),
    (e) => e === authErr,
  )
  assert.equal(calls, 1)
})

await check("自定义 attempts / delays 生效", async () => {
  let calls = 0
  const slept = []
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          calls++
          throw HTTP_504()
        },
        { attempts: 2, delays: [10], sleep: async (ms) => { slept.push(ms) } },
      ),
    /HTTP 504/,
  )
  assert.equal(calls, 2)
  assert.deepEqual(slept, [10])
})

// ══ 三、登录校验的超时透传 ══════════════════════════════════════════════

console.log("verifySignIn：把 options 透传给 fetchPoints")

await check("verifySignIn(..., { fetchPointsFn, maxTimeSec: 12 }) → 假函数收到 { maxTimeSec: 12 }", async () => {
  const seen = []
  const points = { total: 1, totalKnown: true, totalRaw: 1, expiring: [], nextGrant: null }
  const r = await verifySignIn("jwt", "org", "https://example.test", {
    fetchPointsFn: async (token, org, host, opts) => {
      seen.push({ token, org, host, opts })
      return points
    },
    maxTimeSec: 12,
  })
  assert.equal(r.ok, true)
  assert.equal(r.quota, true)
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].opts, { maxTimeSec: 12 })
})

await check("不给 maxTimeSec → 默认仍是 2 秒（usage 钩子不变慢）", async () => {
  const seen = []
  await verifySignIn("jwt", "org", "https://example.test", {
    fetchPointsFn: async (token, org, host, opts) => {
      seen.push(opts)
      return { total: 0, totalKnown: true, totalRaw: 0, expiring: [], nextGrant: null }
    },
  })
  assert.deepEqual(seen, [{ maxTimeSec: 2 }])
})

await check("verifySignIn(..., { allowFallback: true }) → 假函数收到 allowFallback", async () => {
  const seen = []
  await verifySignIn("jwt", "org", "https://example.test", {
    fetchPointsFn: async (token, org, host, opts) => {
      seen.push(opts)
      return { total: 0, totalKnown: true, totalRaw: 0, expiring: [], nextGrant: null }
    },
    maxTimeSec: 45,
    allowFallback: true,
  })
  assert.deepEqual(seen, [{ maxTimeSec: 45, allowFallback: true }])
})

// ══ 四、静态断言：⓿ 分支的 noteOrg 只在凭证分支里 ══════════════════════

console.log("methods.mjs 静态断言")

const methods = readFileSync(new URL("../src/hooks/methods.mjs", import.meta.url), "utf8")
const api = readFileSync(new URL("../src/api.mjs", import.meta.url), "utf8")

await check("api.mjs：fetchPoints 默认 2 秒且默认不开兜底，登录校验才放开", () => {
  assert.match(api, /export async function fetchPoints\([^)]*maxTimeSec\s*=\s*2,\s*allowFallback\s*=\s*false/)
  assert.match(api, /skipBrowser:\s*!allowFallback,\s*skipCurl:\s*!allowFallback,\s*maxTimeSec/)
})

await check("api.mjs：导出 isTransientFailure / retryTransient", () => {
  assert.match(api, /export function isTransientFailure\(/)
  assert.match(api, /export async function retryTransient\(/)
})

const start = methods.indexOf("// ⓿")
assert.ok(start > 0, "找不到 ⓿ 分支")
const end = methods.indexOf("// 浏览器登录是**可选能力**", start)
assert.ok(end > start, "⓿ 分支结束标记缺失")
const branch = methods.slice(start, end)

// 失败路径 = writeSession 之前（后面是成功收尾，noteOrg 本来就该有）
const writeAt = branch.indexOf("writeSession(c.id, local.jwt, local.org)")
assert.ok(writeAt > 0, "⓿ 分支里找不到成功收尾的 writeSession")
const failPath = branch.slice(0, writeAt)
const authAt = failPath.indexOf("isAuthRejection(")
const noteAt = failPath.indexOf("noteOrg(")
const lapseAt = failPath.indexOf("登录态已失效")

await check("⓿ 失败路径：noteOrg 只出现一次，且在 isAuthRejection 之后", () => {
  assert.ok(authAt > 0, "⓿ 分支没有 isAuthRejection 判断")
  assert.ok(noteAt > 0, "⓿ 分支没有 noteOrg")
  assert.equal((failPath.match(/noteOrg\s*\(/g) || []).length, 1, "noteOrg 只许出现在凭证失效分支")
  assert.ok(noteAt > authAt, `noteOrg 必须在 isAuthRejection 之后（auth@${authAt} note@${noteAt}）`)
})

await check("⓿ 失败路径：「登录态已失效」文案只在 isAuthRejection 分支里", () => {
  assert.ok(lapseAt > authAt, `「已失效」必须排在 isAuthRejection 之后（auth@${authAt} lapse@${lapseAt}）`)
})

await check("⓿ 分支用了 retryTransient / isTransientFailure", () => {
  assert.match(branch, /retryTransient\s*\(/)
  assert.match(branch, /isTransientFailure\s*\(/)
})

await check("登录校验都有足够预算，且只有 ⓿ 预读故意不开兜底", () => {
  const calls = (methods.match(/verifySignIn\s*\(/g) || []).length
  const fallback = (methods.match(/allowFallback:\s*true/g) || []).length
  const short = (methods.match(/maxTimeSec:\s*12\b/g) || []).length
  assert.ok(calls >= 5, `verifySignIn 调用数 ${calls}`)
  assert.equal(short, 1, `只有 ⓿ 预读保留 12 秒快速失败（好立刻拉窗）：short=${short}`)
  assert.equal(fallback, calls - short, `其余 ${calls - short} 条都要开浏览器兜底：fallback=${fallback}`)
  assert.equal((methods.match(/maxTimeSec:\s*(?:30|45)\b/g) || []).length, calls - short, "兜底路径预算应为 30 / 45 秒")
})

console.log(`\n${pass} 通过 · ${fail} 失败`)
process.exit(fail ? 1 : 0)
