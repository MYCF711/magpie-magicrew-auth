// accept-creds：登录态采信规则 —— 已知 org 也必须结合「当前会话」判断。
//
//   node tests/accept-creds.mjs
//
// 覆盖 2026-12-01 的真机事故：org 记在 magicrew-orgs-*.json 里，但当前没有任何
// 会话 —— 旧守卫只看名单，把「同一个号重新登录」也拒了，界面永远停在
// 「请在浏览器中完成 麦吉 MagiCrew 登录」。纯离线：全部假值，不读真实凭据。

import assert from "node:assert/strict"
import { acceptCreds } from "../src/hooks/methods.mjs"

let failed = 0
const ok = (cond, label, extra = "") => {
  console.log(cond ? `  ✓ ${label}` : `  ✗ ${label}${extra ? ` — ${extra}` : ""}`)
  if (!cond) failed++
}

const c = { id: "magicrew-intl" }
const JWT = "eyJhbGciOiJIUzI1NiJ9.fake.signature"
const KNOWN = "knownorg0001"
const OTHER = "aaaaaaaaaaaa"

/** 注入函数必须收到站点闭包，而不是站点 id */
const withState = (orgs, session) => ({
  readKnownOrgsFn: (site) => {
    assert.equal(site, c, "readKnownOrgsFn 应收到站点闭包")
    return orgs
  },
  readSessionFn: (site) => {
    assert.equal(site, c, "readSessionFn 应收到站点闭包")
    return session
  },
})

console.log("═══ ①-④ 已知 org × 当前会话 ═══")

// ① org 不在 known → 接受（新号），且不需要读会话
{
  let sessionReads = 0
  const accept = acceptCreds(c, { jwt: JWT, org: "org-new" }, {
    readKnownOrgsFn: () => [KNOWN, OTHER],
    readSessionFn: () => {
      sessionReads++
      return { org: "org-new" }
    },
  })
  ok(accept === true, "① org 不在 known → 接受")
  ok(sessionReads === 0, "① 未知 org 不必读会话")
}

// ② known + 无会话 → 接受（本次修复的核心）
ok(
  acceptCreds(c, { jwt: JWT, org: KNOWN }, withState([KNOWN], null)) === true,
  "② known + 无会话 → 接受（核心修复）",
)

// ③ known + 会话同 org → 拒绝（别让自动接上顶掉已有账号）
ok(
  acceptCreds(c, { jwt: JWT, org: KNOWN }, withState([KNOWN], { jwt: "eyJ.old", org: KNOWN })) === false,
  "③ known + 会话是同一个 org → 拒绝",
)

// ④ known + 会话是别的 org → 接受（当前账号已经不是它）
ok(
  acceptCreds(c, { jwt: JWT, org: KNOWN }, withState([KNOWN], { jwt: "eyJ.other", org: OTHER })) === true,
  "④ known + 会话是别的 org → 接受",
)

console.log("═══ ⑤ 读会话失败 ═══")
{
  const logs = []
  const orig = console.error
  console.error = (...args) => logs.push(args.join(" "))
  let threw = false
  let accept = null
  try {
    accept = acceptCreds(c, { jwt: JWT, org: KNOWN }, {
      readKnownOrgsFn: () => [KNOWN],
      readSessionFn: () => {
        throw new Error("session json corrupt")
      },
    })
  } catch {
    threw = true
  } finally {
    console.error = orig
  }
  ok(threw === false, "⑤ readSession 抛错不向上冒泡")
  ok(accept === true, "⑤ 读失败按「无会话」接受")
  ok(logs.some((l) => l.includes("读取当前会话失败")), "⑤ 读失败要记一条日志")
}

console.log("═══ ⑥ 凭据形状不完整 → 拒绝 ═══")
const bad = [
  [null, "null"],
  [undefined, "undefined"],
  [{}, "没有 jwt / org"],
  [{ org: KNOWN }, "没有 jwt"],
  [{ jwt: "abc", org: KNOWN }, "jwt 不以 eyJ 开头"],
  [{ jwt: JWT }, "没有 org"],
  [{ jwt: JWT, org: "" }, "org 为空串"],
]
for (const [creds, label] of bad) {
  ok(acceptCreds(c, creds, withState([], null)) === false, `⑥ ${label} → 拒绝`)
}

console.log("")
if (failed) {
  console.log(`✗ ${failed} 项失败`)
  process.exit(1)
}
console.log("✓ 全部通过")
