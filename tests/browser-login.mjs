// 浏览器登录那条路的验证：authorize 立刻返回 + callback 从剪贴板接住凭证。
// 外加「四条登录方法的顺序」—— 国际站邮箱优先那条规矩也钉在这里。
//
//   node tests/browser-login.mjs
//
// 不碰网络也能验：把一份**假凭证**放进剪贴板，看 callback 能不能认出来、
// 以及认出来之后是「验不过」而不是「读不到」。
//
// 想验真链路就把 MAGICREW_INTL_JWT / MAGICREW_INTL_ORG 设上，脚本会放真值。

import { execFile as execFileCb } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, statSync, readFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { MagicrewIntlAuthPlugin } from "../index.mjs"
import { seedProfileFromSystem, READ_CREDS } from "../src/browser-login.mjs"

const execFile = promisify(execFileCb)

function setClipboard(text) {
  return execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", "$input | Set-Clipboard -Value $_"], {
    input: text,
    windowsHide: true,
    // ⚠ 超时不是锦上添花：这个环境里 `Set-Clipboard` 有时**既不返回也不报错**
    //   （被沙箱拦住，实测把整份测试挂在 ② 段十来分钟）。没超时的话，
    //   「跑一遍全部测试」这条判据会因为一个与登录逻辑无关的降级通道挂死。
    timeout: 15_000,
    killSignal: "SIGKILL",
  })
}

const tempDiscovery = join(homedir(), ".config", "magpie", "tempmail.json")
const hasTempMail = (() => {
  try {
    const st = statSync(tempDiscovery)
    if (Date.now() - st.mtimeMs > 15_000) return false
    const d = JSON.parse(readFileSync(tempDiscovery, "utf8"))
    return Boolean(d?.port && d?.token)
  } catch {
    return false
  }
})()
const jwt = process.env.MAGICREW_INTL_JWT || ""
const org = process.env.MAGICREW_INTL_ORG || ""

const ctx = await MagicrewIntlAuthPlugin({ client: null, directory: "." })
const methods = ctx.auth.methods

// 「浏览器登录」是唯一不带 prompts 的（点了直接开窗口/开页面）
const browserMethod = methods.find((m) => /浏览器登录/.test(m.label))

console.log("═══ ① authorize 立刻返回、无输入 ═══")
console.log("  label    :", browserMethod?.label)
console.log("  prompts  :", browserMethod?.prompts ? `${browserMethod.prompts.length} 个` : "无（点了直接开页面）")
if (!browserMethod) {
  console.log("  ✗ 找不到不带输入的方法（浏览器登录）")
  process.exit(1)
}

// ⚠ 这条 `authorize()` 会真的去拉浏览器；本机没浏览器时它降级到「系统浏览器 + 粘 Console」，
//   两条路都算过。所以阈值不能按「几十毫秒」卡 —— 它允许花几百毫秒去起一个进程，
//   但**不许**卡在等用户（那才是 authorize 的语义红线）。等用户的事都在 callback 里。
const t0 = Date.now()
const started = await browserMethod.authorize()
const dt = Date.now() - t0
console.log("  url      :", started.url)
console.log("  opened   :", started.opened, "| method:", started.method)
console.log("  authorize 耗时:", dt, "ms  →", dt < 5000 ? "✓ 没阻塞（等用户的事不在这一步）" : "⚠ 可能偏慢")
if (dt >= 5000) process.exitCode = 1

console.log("\n═══ ② callback 从剪贴板认凭证 ═══")
try {
  if (!jwt || !org) {
    // 假凭证：认得出形状，但换不出 key —— 应该报「验证不过」，不是「读不到」
    await setClipboard(JSON.stringify({ jwt: "<JWT>", org: "fakeorg12345" }))
    console.log("  （没给真凭据，放了一份假的下剪贴板）")
  } else {
    await setClipboard(JSON.stringify({ jwt, org }))
    console.log("  （放了真凭据进剪贴板）")
  }

  const r = await Promise.race([started.callback(), new Promise((r) => setTimeout(() => r(null), 30_000))])
  if (!r) {
    console.log("  ✗ 30 秒没返回 —— 剪贴板没读到？")
    process.exitCode = 1
  } else if (r.type === "success") {
    console.log("  ✓ 登录成功  accountId:", r.accountId, "| org:", r.org)
  } else {
    console.log("  error:", r.error)
    const readIt = !/没在剪贴板里读到/.test(String(r.error))
    console.log(readIt ? "  ✓ 读到了（只是这份凭据本身无效，符合预期）" : "  ✗ 压根没读到剪贴板")
    if (!readIt) process.exitCode = 1
  }
} catch (e) {
  // 有些环境里 Set-Clipboard 起不来（被沙箱杀掉，退出码 143）。这一段验的是
  // 「剪贴板这条降级通道」，与登录逻辑无关，起不来就跳过，别让整份测试崩。
  console.log("  ⊘ 跳过：剪贴板/命令执行不可用 ——", String(e?.message ?? e).split("\n")[0].slice(0, 120))
}

console.log("\n═══ ③ 五条方法的顺序 ═══")
for (const [i, x] of methods.entries()) {
  console.log(`  ${i + 1}. ${x.label}${x.prompts ? `（${x.prompts.length} 输入）` : "（无输入）"}`)
}

const labels = methods.map((x) => x.label)
const fail = (msg) => {
  console.log("  ✗ " + msg)
  process.exitCode = 1
}

const expected = 4
if (methods.length !== expected) fail(`应该有 ${expected} 条登录方法，实际 ${methods.length} 条`)
// 站点 id → 谁排前面。国际站用户大多是邮箱注册的，所以邮箱在前。
if (!/邮箱验证码$/.test(labels[0] ?? "")) fail(`国际站第一条应该是「邮箱验证码」，实际是 ${labels[0]}`)
if (!/手机号验证码/.test(labels[1] ?? "")) fail(`国际站第二条应该是「手机号验证码」，实际是 ${labels[1]}`)
if (!/浏览器登录/.test(labels[2] ?? "")) fail(`第三条应该是「浏览器登录」，实际是 ${labels[2]}`)
if (!/登录态/.test(labels[3] ?? "")) fail(`第四条应该是「登录态（JWT + 组织码）」，实际是 ${labels[3]}`)
// 0.3.64：邀请码设置搬去了供应商编辑器里的开关（magpie 的 auth.options），
// 登录方式列表不再有那条「邀请码」—— 它原来是三模式的入口。
if (labels.some((x) => /邀请码/.test(x))) fail(`不该再有「邀请码」登录方式，实际有：${labels.join(" / ")}`)
if (labels[0] === labels[1]) fail("前两条方法的标题不能一样（magpie 列表里会分不出来）")

if (!process.exitCode) console.log("  ✓ 顺序正确：邮箱 → 手机号 → 浏览器 → 登录态（邀请码已改成设置开关）")

console.log("\n═══ ④ 拉起参数：反自动化特征必须关掉 ═══")
// 为什么盯这三条（2026-12-01 实测）：
//   ① 只带 --remote-debugging-port 时 navigator.webdriver === true，
//      Google 登录页直接判「此浏览器或应用可能不安全」，连账号选择都不给；
//   ② 端口写死会在多开 / 被占用时互相打架，必须是 0（交给系统挑）；
//   ③ profile 必须指到本次的一次性目录，否则会读进上一个账号的 localStorage
//      （「加第二个账号时窗口一闪就关」那个 bug 的来源）。
// 这里不调 launchOne（未导出，真调起来会弹窗），改为静态读源码里那一段 spawn 参数。
const srcFile = fileURLToPath(new URL("../src/browser-login.mjs", import.meta.url))
const srcText = readFileSync(srcFile, "utf8")
const blockStart = srcText.indexOf("async function launchOne(")
const blockEnd = srcText.indexOf("export async function waitForCreds(")
const launchBlock =
  blockStart >= 0 && blockEnd > blockStart
    ? srcText
        .slice(blockStart, blockEnd)
        // 去掉整行注释：注释里聊到过这些开关，不能算「参数里有」
        .split(/\r?\n/u)
        .filter((line) => !/^\s*\/\//u.test(line))
        .join("\n")
    : ""

if (!launchBlock) fail("src/browser-login.mjs 里找不到 launchOne() 的 spawn 参数段（源码结构变了？）")

// 源码里参数既有双引号也有反引号（`--user-data-dir=${dir}` 是模板字符串），两种都认
const quoted = (flag) => new RegExp('["\'`]' + flag + '["\'`]', "u")
const launchArgs = [
  { flag: "--disable-blink-features=AutomationControlled", re: quoted("--disable-blink-features=AutomationControlled") },
  { flag: "--remote-debugging-port=0", re: quoted("--remote-debugging-port=0") },
  { flag: "--user-data-dir=${dir}", re: quoted('--user-data-dir=\\$\\{dir\\}') },
]
for (const { flag, re } of launchArgs) {
  const ok = re.test(launchBlock)
  console.log(`  ${ok ? "✓" : "✗"} ${flag}`)
  if (!ok) fail(`拉起参数里缺 ${flag}（在 launchOne 的 spawn 数组里找不到）`)
}

// profile 目录只能指向本次的 dir 变量；写死路径会串号
if (/--user-data-dir=(?!\$\{dir\})/u.test(launchBlock)) {
  fail("--user-data-dir 被写成了固定路径（应始终指向本次的一次性 profile 目录 dir）")
} else {
  console.log("  ✓ --user-data-dir 没有写死路径")
}

// 先复制登录态、再 spawn：顺序反了新 profile 里就没有 cookie，Google 照样拦
const seedCallAt = launchBlock.indexOf("seedProfileFromSystem(")
const spawnAt = launchBlock.indexOf("spawn(")
if (seedCallAt >= 0 && spawnAt >= 0 && seedCallAt < spawnAt) {
  console.log("  ✓ seedProfileFromSystem() 在 spawn 之前调用")
} else {
  fail("launchOne 里 seedProfileFromSystem() 必须在 spawn 之前（否则新 profile 拿不到登录态）")
}

console.log("\n═══ ⑤ seedProfileFromSystem：源目录缺失时不动手 ═══")
// 只用临时目录，绝不让它指向真实的 Edge / Chrome profile：
// 把 LOCALAPPDATA 临时指到临时目录，函数算出来的 root 自然就不存在。
const seedTmp = mkdtempSync(join(tmpdir(), "magicrew-seed-"))
const savedLocalAppData = process.env.LOCALAPPDATA
const check = (ok, okMsg, badMsg) => {
  console.log(`  ${ok ? "✓" : "✗"} ${ok ? okMsg : badMsg}`)
  if (!ok) fail(badMsg)
}
try {
  process.env.LOCALAPPDATA = seedTmp
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"

  // ① 源根目录根本不存在
  const targetA = join(seedTmp, "profile-a")
  mkdirSync(targetA, { recursive: true })
  const a = seedProfileFromSystem(targetA, edge)
  check(a?.seeded === false, "源根目录缺失 → seeded:false", `源根目录缺失应返回 seeded:false，实际 ${JSON.stringify(a?.seeded)}`)
  check(
    Array.isArray(a?.copied) && a.copied.length === 0,
    "源根目录缺失 → copied 为空",
    `源根目录缺失应返回 copied:[]，实际 ${JSON.stringify(a?.copied)}`,
  )
  check(
    a?.reason === "no-system-profile",
    '源根目录缺失 → reason:"no-system-profile"',
    `源根目录缺失应带 reason:"no-system-profile"，实际 ${JSON.stringify(a?.reason)}`,
  )
  check(
    readdirSync(targetA).length === 0,
    "源根目录缺失 → 目标 profile 目录没被写入任何文件",
    `源根目录缺失却往目标目录写了：${readdirSync(targetA).join(", ")}`,
  )

  // ② 源根目录在、但 Local State / Cookies 都不在
  mkdirSync(join(seedTmp, "Microsoft", "Edge", "User Data", "Default", "Network"), { recursive: true })
  const targetB = join(seedTmp, "profile-b")
  mkdirSync(targetB, { recursive: true })
  const b = seedProfileFromSystem(targetB, edge)
  check(b?.seeded === false, "源目录在但文件缺失 → seeded:false", `源目录在但文件缺失应返回 seeded:false，实际 ${JSON.stringify(b?.seeded)}`)
  check(
    Array.isArray(b?.copied) && b.copied.length === 0,
    "源目录在但文件缺失 → copied 为空",
    `源目录在但文件缺失应返回 copied:[]，实际 ${JSON.stringify(b?.copied)}`,
  )

  // ③ 对照：放假的字节进去，必须真的复制 —— 否则上面两条「false」是假绿
  const fakeLocalState = '{"os_crypt":{"encrypted_key":"FAKE-NOT-A-REAL-KEY"}}'
  const fakeCookies = "FAKE-COOKIES-NOT-A-REAL-SQLITE"
  const root = join(seedTmp, "Microsoft", "Edge", "User Data")
  writeFileSync(join(root, "Local State"), fakeLocalState, "utf8")
  writeFileSync(join(root, "Default", "Network", "Cookies"), fakeCookies, "utf8")
  const targetC = join(seedTmp, "profile-c")
  const c = seedProfileFromSystem(targetC, edge)
  check(c?.seeded === true, "对照：源文件在 → seeded:true", `对照：源文件在应返回 seeded:true，实际 ${JSON.stringify(c?.seeded)}`)
  check(
    Array.isArray(c?.copied) && c.copied.includes("Local State"),
    "对照：copied 里记下了 Local State",
    `对照：copied 应包含 "Local State"，实际 ${JSON.stringify(c?.copied)}`,
  )
  check(
    existsSync(join(targetC, "Local State")) && readFileSync(join(targetC, "Local State"), "utf8") === fakeLocalState,
    "对照：目标目录里的 Local State 与假样本逐字节一致",
    "对照：目标目录里的 Local State 缺失或内容不一致",
  )
} finally {
  if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA
  else process.env.LOCALAPPDATA = savedLocalAppData
  try {
    rmSync(seedTmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {}
}

console.log("\n═══ ⑥ READ_CREDS：组织码 / jwt 键名解析 ═══")
// 真求值，不 grep 源码：把 IIFE 字符串放进 new Function，在假 localStorage 上跑。
// 假值只验形状，不含任何真实凭据。
const fakeStore = (entries) => {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key(i) {
      return i >= 0 && i < map.size ? [...map.keys()][i] : null
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(String(k), String(v))
    },
    removeItem(k) {
      map.delete(k)
    },
    clear() {
      map.clear()
    },
  }
}
const runCreds = (entries) => {
  globalThis.localStorage = fakeStore(entries)
  try {
    return new Function("localStorage", "return (" + READ_CREDS + ")")(globalThis.localStorage)
  } finally {
    delete globalThis.localStorage
  }
}
const EY = "eyJfYWtlX2Zha2Vfand0LnBheWxvYWQuc2ln"
const wrapped = (v) => JSON.stringify({ value: v })
const credsCheck = (label, entries, expect) => {
  const raw = runCreds(entries)
  let got = null
  try {
    got = raw ? JSON.parse(raw) : null
  } catch {}
  const ok = expect(got, raw)
  console.log(`  ${ok ? "✓" : "✗"} ${label} → ${raw === "" ? '""' : `org=${got?.org}`}`)
  if (!ok) fail(`${label}：断言不通过，实际 ${raw === "" ? "空串" : raw}`)
}

credsCheck(
  "MAGIC:user:organizationCode2（国际站现键）",
  { "MAGIC:user:authorization": EY, "MAGIC:user:organizationCode2": "org-intl" },
  (o) => o?.jwt === EY && o?.org === "org-intl",
)
credsCheck(
  "MAGIC:user:organizationCode（旧键兼容）",
  { "MAGIC:user:authorization": EY, "MAGIC:user:organizationCode": "org-legacy" },
  (o) => o?.org === "org-legacy",
)
credsCheck(
  "MAGIC:user:teamshareOrganizationCode",
  { "MAGIC:user:authorization": EY, "MAGIC:user:teamshareOrganizationCode": "org-team" },
  (o) => o?.org === "org-team",
)
credsCheck(
  "未知键名 MAGIC:user:orgCodeV9 → 通用兜底",
  { "MAGIC:user:authorization": EY, "MAGIC:user:orgCodeV9": "org-unknown" },
  (o) => o?.org === "org-unknown",
)
credsCheck(
  "authorization 改名 authToken → jwt 通用兜底",
  { "MAGIC:user:authToken": EY, "MAGIC:user:organizationCode2": "org-token-key" },
  (o) => o?.jwt === EY && o?.org === "org-token-key",
)
credsCheck(
  "MAGIC:user:organizations 数组兜底",
  { "MAGIC:user:authorization": EY, "MAGIC:user:organizations": JSON.stringify([{ organizationCode: "org-array" }]) },
  (o) => o?.org === "org-array",
)
credsCheck(
  "值被 JSON {value} 包装仍能解开",
  { "MAGIC:user:authorization": wrapped(EY), "MAGIC:user:organizationCode2": wrapped("org-wrapped") },
  (o) => o?.jwt === EY && o?.org === "org-wrapped",
)
credsCheck("负例：什么键都没有 → 空串", {}, (_o, raw) => raw === "")
credsCheck(
  "负例：jwt 不以 eyJ 开头 → 空串",
  { "MAGIC:user:authorization": "not-a-jwt", "MAGIC:user:organizationCode2": "org-x" },
  (_o, raw) => raw === "",
)
credsCheck(
  "负例：jwt 兜底也不把普通 token 当凭据",
  { "MAGIC:user:authToken": "plain-token", "MAGIC:user:organizationCode2": "org-x" },
  (_o, raw) => raw === "",
)

// ⚠ 这一份**会真的拉起浏览器**（见 ①），留着的句柄让 node 的事件循环不空 ——
// 光设 process.exitCode 不会结束进程。实测：结论早就打完，进程还挂着，
// 3 分半都退不出来，在「跑一遍全部测试」这条判据上表现为卡死。
// 打完结论就显式退出。
process.exit(process.exitCode ?? 0)
