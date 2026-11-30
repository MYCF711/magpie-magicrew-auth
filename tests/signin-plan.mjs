// 套餐 / 权限错误不应把已登录的账号判成登录失败。
// 纯离线：不读真实凭据、不打网络。
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { isPlanRestriction, verifySignIn } from "../src/api.mjs"

let checks = 0
function ok(cond, msg) {
  assert.ok(cond, msg)
  checks++
}

// ① isPlanRestriction：套餐 / 权限文案 → true
const planErrors = [
  new Error("当前套餐不支持使用，请升级套餐"),
  Object.assign(new Error("订阅已过期"), { code: 1001 }),
  { message: "not subscribed" },
  { message: "quota exceeded" },
  { message: "permission denied" },
]
for (const e of planErrors) ok(isPlanRestriction(e), `应判套餐限制: ${e.message}`)

// 凭证类错误优先；edge / 普通网络错误都不算套餐
const notPlan = [
  Object.assign(new Error("token无效"), { code: 401 }),
  Object.assign(new Error("token无效"), { code: 403 }),
  Object.assign(new Error("当前套餐不支持使用，请升级套餐"), { edge: true }),
  new Error("fetch failed"),
  new Error("socket hang up"),
  { code: 401 },
  { code: 403 },
]
for (const e of notPlan) ok(!isPlanRestriction(e), `不应判套餐限制: ${e.message ?? e.code}`)

// ② verifySignIn：套餐错误 → 不抛，ok:true / quota:false
{
  const planErr = Object.assign(new Error("当前套餐不支持使用，请升级套餐"), { code: 1001 })
  let called = 0
  const r = await verifySignIn("jwt", "org", "https://example.test", {
    fetchPointsFn: async () => {
      called++
      throw planErr
    },
  })
  ok(called === 1, "verifySignIn 应调用一次 fetchPointsFn")
  ok(r.ok === true && r.quota === false, "套餐错误应返回 ok:true / quota:false")
  ok(r.error === planErr, "应透传原始错误")
}

// ③ 凭证错误 → 原样抛出
{
  const authErr = Object.assign(new Error("token无效"), { code: 401 })
  await assert.rejects(
    () =>
      verifySignIn("jwt", "org", "https://example.test", {
        fetchPointsFn: async () => {
          throw authErr
        },
      }),
    (e) => e === authErr,
  )
  checks++
}

// ④ 正常返回 → ok:true / quota:true，points 透传
{
  const points = { total: 12, totalKnown: true, totalRaw: 12, expiring: [], nextGrant: null }
  const r = await verifySignIn("jwt", "org", "https://example.test", {
    fetchPointsFn: async () => points,
  })
  ok(r.ok === true && r.quota === true, "正常返回应 ok:true / quota:true")
  ok(r.points === points, "points 应原样透传")
}

// ⑤ 静态断言：methods.mjs 不再直接 await fetchPoints，五处都走 verifySignIn
const methods = readFileSync(new URL("../src/hooks/methods.mjs", import.meta.url), "utf8")
ok(!/await\s+fetchPoints\s*\(/.test(methods), "methods.mjs 不应再直接 await fetchPoints")
ok(
  (methods.match(/verifySignIn\s*\(/g) || []).length >= 5,
  "completeSignIn 两处 + 三条登录分支都应走 verifySignIn",
)
const api = readFileSync(new URL("../src/api.mjs", import.meta.url), "utf8")
ok(/fetchPointsFn\s*=\s*fetchPoints/.test(api), "verifySignIn 应支持注入 fetchPointsFn")

console.log(`signin-plan: ${checks} 条断言全过`)
