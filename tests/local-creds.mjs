// 本机浏览器 LevelDB 凭据解析回归 —— 全部假数据，不读用户浏览器、不打网络。
//
//   node tests/local-creds.mjs
//
// 覆盖 2026-12-01 修掉的真实布局：
//   · UTF-8 明文记录（activity 那种）
//   · `"key":"au` 与 `"value":"eyJ…"` 之间夹随机二进制
//   · `MAGIC:user:organizations` 是 UTF-16LE
//   · origin 前缀 `magicrew.ai\x00\x01` 与 `_https://www.magicrew.ai\x00\x01` 混用
//   · 混入 example.com 时不得串号
//   · 同站两把凭据取 iat 较新的；过期 jwt 跳过
//   · 真实 Edge 的 JWT 带 `=` 填充；org 记录也可能排在 auth 之前（跨文件压缩）

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const fake = mkdtempSync(join(tmpdir(), "magicrew-creds-test-"))
process.env.USERPROFILE = fake
process.env.HOME = fake
process.env.LOCALAPPDATA = fake // Windows 的 roots() 先用它

let failed = 0
const ok = (cond, label, extra = "") => {
  console.log(cond ? `  ✓ ${label}` : `  ✗ ${label}${extra ? ` — ${extra}` : ""}`)
  if (!cond) failed++
}

const { readLocalCreds, cleanText, credsNear } = await import("../src/local-browser.mjs")

const B = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(String(v), "latin1"))
const cat = (...parts) => Buffer.concat(parts.map(B))

/** 纯假 jwt：形状合法，仅用于解析 iat/exp，不会被验证 */
const SIG = "ZmFrZXNpZ25hdHVyZQ" // 18 字符，满足第三段 >= 8
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url")
const mkJwt = (iat, exp) => `eyJhbGciOiJIUzI1NiJ9.${b64({ iat, exp })}.${SIG}`

/** 真实 Edge 的形状：标准 base64，段末可能带 `=` 填充 */
const mkJwtPadded = (iat, exp) => {
  const payload = Buffer.from(JSON.stringify({ iat, exp })).toString("base64")
  return `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9==.${payload}.${SIG}`
}

/** 两种真实的 origin 前缀 */
const originBare = (host) => `${host}\x00\x01`
const originUrl = (host) => `_https://${host}\x00\x01`

console.log("═══ ⓪ cleanText：UTF-16LE 还原 / 二进制转空格 ═══")
{
  ok(cleanText("abc\x00def").includes("abc") && cleanText("abc\x00def").includes("def"), "ASCII 保留")
  ok(!cleanText("a\x00\x01b\xff\xfe").includes("\x00"), "NUL / 非可打印字节被替换")
  const utf16 = Buffer.from("organizationCode2", "utf16le")
  ok(cleanText(utf16) === "organizationCode2", "UTF-16LE 区段还原成可读文本", JSON.stringify(cleanText(utf16)))
}

console.log("\n═══ ① UTF-8 明文布局（activity 那种）═══")
{
  const jwt = mkJwt(1793000000, 1795600000)
  const text = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jwt}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgplain0001"}',
    "\x01",
  )
  const got = credsNear(text, "www.magicrew.ai")
  ok(got.length === 1, "解析出 1 条", `got ${got.length}`)
  ok(got[0]?.jwt === jwt, "jwt 正确")
  ok(got[0]?.org === "orgplain0001", "org 正确")
}

console.log("\n═══ ② 二进制夹层：\"key\":\"au…\"value\":\"eyJ… ═══")
{
  const jwt = mkJwt(1793000100, 1795600000)
  const text = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    Buffer.from([0xde, 0xad, 0x00, 0xbe, 0xef, 0x81]),
    '{"key":"au',
    Buffer.from([0x00, 0xff, 0x10, 0x7f, 0x01]),
    `","value":"${jwt}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgbin00002"}',
    "\x01",
  )
  const cleaned = cleanText(text)
  ok(cleaned.includes("MAGIC:user:authorization"), "清洗后保留锚点")
  ok(!cleaned.includes("\x00"), "清洗后没有 NUL")
  const got = credsNear(text, "www.magicrew.ai")
  ok(got.length === 1 && got[0].jwt === jwt, "二进制夹层仍能拿到 jwt")
  ok(got[0]?.org === "orgbin00002", "org 仍能配对")
}

console.log("\n═══ ③ UTF-16LE 存储的 organizations ═══")
{
  const jwt = mkJwt(1793000200, 1795600000)
  const utf16 = Buffer.from('{"key":"organizationCode2","value":"orgutf16ok9"}', "utf16le")
  const text = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jwt}"}`,
    "\x01",
    "MAGIC:user:organizations\x01",
    utf16,
    "\x01",
  )
  const cleaned = cleanText(text)
  ok(cleaned.includes("organizationCode2"), "cleanText 还原 UTF-16LE 键")
  ok(cleaned.includes("orgutf16ok9"), "cleanText 还原 UTF-16LE 值")
  const got = credsNear(text, "www.magicrew.ai")
  ok(got.length === 1 && got[0].org === "orgutf16ok9", "UTF-16LE org 可配对")
}

console.log("\n═══ ④ 两种 origin 前缀都能命中 ═══")
{
  const j1 = mkJwt(1793000300, 1795600000)
  const j2 = mkJwt(1793000400, 1795600000)
  const bareText = cat(
    originBare("magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${j1}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgbare00001"}',
    "\x01",
  )
  const urlText = cat(
    originUrl("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${j2}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgurl000002"}',
    "\x01",
  )
  const a = credsNear(bareText, "www.magicrew.ai")
  const b = credsNear(urlText, "www.magicrew.ai")
  ok(a.length === 1 && a[0].jwt === j1, "无协议 origin 命中")
  ok(b.length === 1 && b[0].jwt === j2, "_https:// origin 命中")
}

console.log("\n═══ ④b 真实 Edge 形状：JWT 带 `=` 填充 ═══")
{
  const jwt = mkJwtPadded(1793000450, 1795600000)
  ok(jwt.includes("=="), "fixture 确实带填充")
  const text = cat(
    originBare("magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jwt}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgpadded001"}',
    "\x01",
  )
  const got = credsNear(text, "www.magicrew.ai")
  ok(got.length === 1 && got[0].jwt === jwt, "带 = 填充的 jwt 仍能完整匹配")
  ok(got[0]?.org === "orgpadded001", "org 正确")
}

console.log("\n═══ ⑤ 混入另一个站点时不得串号 ═══")
{
  const jm = mkJwt(1793000500, 1795600000)
  const je = mkJwt(1793000600, 1795600000)
  const text = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jm}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgmagic0001"}',
    "\x01",
    originBare("example.com"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${je}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgexample01"}',
    "\x01",
  )
  const got = credsNear(text, "www.magicrew.ai")
  ok(got.length === 1 && got[0].jwt === jm && got[0].org === "orgmagic0001", "只拿 magicrew 自己的 jwt+org")
  ok(credsNear(text, "example.com").length === 0, "非 magicrew/letsmagic 站点不返回")

  // magicrew 记录缺 org 时，不能借后面 example.com 的 org
  const text2 = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jm}"}`,
    "\x01",
    originBare("example.com"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${je}"}`,
    "\x01",
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgexample01"}',
    "\x01",
  )
  ok(credsNear(text2, "www.magicrew.ai").length === 0, "缺 org 时不借异站 org")
}

console.log("\n═══ ⑤b org 记录排在 auth 之前（跨文件压缩）═══")
{
  const jm = mkJwt(1793000650, 1795600000)
  // 同站 org 在前、auth 在后：向后窗口找不到 org，只能靠同站回退
  const sameSite = cat(
    originBare("www.magicrew.ai"),
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgbefore001"}',
    "\x01",
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jm}"}`,
    "\x01",
  )
  const got = credsNear(sameSite, "www.magicrew.ai")
  ok(got.length === 1 && got[0].org === "orgbefore001", "同站前置 org 可回退配对")

  // 异站 org 在前、magicrew auth 在后：绝不能借用
  const otherSite = cat(
    originBare("example.com"),
    "MAGIC:user:organizationCode2\x01",
    '{"key":"organizationCode2","value":"orgexample02"}',
    "\x01",
    originBare("www.magicrew.ai"),
    "MAGIC:user:authorization\x01",
    `{"key":"authorization","value":"${jm}"}`,
    "\x01",
  )
  ok(credsNear(otherSite, "www.magicrew.ai").length === 0, "异站前置 org 仍不借用")
}

console.log("\n═══ ⑥ 同一站点两把凭据取 iat 较新的；过期跳过 ═══")
{
  const expired = mkJwt(1700000000, 1700003600)
  const older = mkJwt(1793000700, 1795600000)
  const newer = mkJwt(1793500000, 1796100000)

  const edgeRoot =
    process.platform === "win32"
      ? join(fake, "Microsoft", "Edge", "User Data")
      : process.platform === "darwin"
        ? join(fake, "Library", "Application Support", "Microsoft Edge")
        : join(fake, ".config", "microsoft-edge")
  const dir = join(edgeRoot, "Default", "Local Storage", "leveldb")
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "000003.log"),
    cat(
      originUrl("www.magicrew.ai"),
      "MAGIC:user:authorization\x01",
      `{"key":"authorization","value":"${expired}"}`,
      "\x01",
      "MAGIC:user:organizationCode2\x01",
      '{"key":"organizationCode2","value":"orgexpired01"}',
      "\x01",
      originUrl("www.magicrew.ai"),
      "MAGIC:user:authorization\x01",
      `{"key":"authorization","value":"${older}"}`,
      "\x01",
      "MAGIC:user:organizationCode2\x01",
      '{"key":"organizationCode2","value":"orgolder0001"}',
      "\x01",
      originUrl("www.magicrew.ai"),
      "MAGIC:user:authorization\x01",
      `{"key":"authorization","value":"${newer}"}`,
      "\x01",
      "MAGIC:user:organizationCode2\x01",
      '{"key":"organizationCode2","value":"orgnewer0002"}',
      "\x01",
    ),
  )

  const now = 1794000000 * 1000
  const got = readLocalCreds("www.magicrew.ai", { now })
  ok(got?.jwt === newer, "取 iat 较新的那把", got ? `iat=${got.iat}` : "null")
  ok(got?.org === "orgnewer0002", "org 跟随较新凭据")
  ok(got?.browser === "Edge" && got?.profile === "Default", "browser/profile 正确")
  ok(readLocalCreds("www.letsmagic.cn", { now }) === null, "另一个站点不借用 magicrew 凭据")

  const allExpiredNow = 1800000000 * 1000
  ok(readLocalCreds("www.magicrew.ai", { now: allExpiredNow }) === null, "全部过期 → null")
}

rmSync(fake, { recursive: true, force: true })
console.log(failed ? `\n✗ ${failed} 项失败` : "\n✓ 全部通过")
if (failed) process.exitCode = 1
