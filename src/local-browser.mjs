// 从**本机浏览器的 localStorage** 里读 magicrew 登录态 —— 不开窗口、不让用户粘任何东西。
//
// ═══ 为什么需要这条路 ═══════════════════════════════════════════════
//
// magicrew 没有 OAuth 回调通道（见 docs/internals.md 第九节），所以「用户在网页上
// 登录成功」这件事，插件原本只能靠「自己起的那个浏览器」知道。于是有一个反复被报的
// 现象：**用户在自己浏览器里登好了，插件里却没有多出账号** —— 因为那是另一个浏览器。
//
// 但凭据其实就躺在本地：Chromium 系（Edge / Chrome / Brave）把 localStorage 明文写在
//
//     <User Data>/<Default|Profile N>/Local Storage/leveldb/*.log|*.ldb
//
// 里。直接读文件就行，不用 CDP、不用开窗口。
//
// ═══ 读法（2026-12-01 修正）═══════════════════════════════════════
//
// 真实 Edge 的 LevelDB 记录**不是干净 JSON**，旧实现按连续 JSON 匹配会全部落空：
//
//   - origin 前缀有两种写法：`magicrew.ai\x00\x01`（不带协议）与
//     `_https://www.magicrew.ai\x00\x01` 混用；
//   - `"key":"authorization"` 与 `"value":"eyJ…"` 之间常夹着二进制字节；
//   - `MAGIC:user:organizations` 整段是 UTF-16LE（字节间夹 `\x00`）。
//
// 所以改成**先清洗再扫描**：
//   1. cleanText() 把 UTF-16LE 区段还原成可读字符，非可打印字节换成空格；
//   2. 以 `MAGIC:user:authorization` 为锚点按记录配对 —— 向前 256 字符找本站
//      origin（必须含 magicrew / letsmagic），向后 4000 字符内按
//      organizationCode2 → organizationCode → teamshareOrganizationCode 找 org；
//   3. 在下一份 `MAGIC:user:authorization` 或另一个站点 origin 处截断窗口，
//      防止把别的站点的 org 配到这份 jwt 上。
//
// ⚠ 2026-12-01 真机补充：
//   - 真实 JWT 是**带 `=` 填充的标准 base64**（`eyJ…==.eyJ…==.sig`），
//     正则必须允许填充，否则 `=` 会把匹配截断；
//   - LevelDB 压缩后 auth 与 org 可能落在不同文件，拼接顺序里 org 甚至会在
//     auth 前面。向后窗口找不到时，回退到「带同站 origin 的最近 org 记录」；
//     每条 org 都校验自己的 origin，仍然不会跨站。
//
// ⚠ 只读。不写文件、不改浏览器数据、不碰 cookie。

import { homedir } from "node:os"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

/** 锚点之后找 org 的最远距离；记录之间通常只有几百字节，4000 留足余量 */
const WINDOW = 4000

/** 锚点之前找 origin 的距离 */
const BACK = 256

/** 真实记录里的授权标记（UTF-8 / UTF-16LE 清洗后都会变成这串） */
const AUTH_MARK = "MAGIC:user:authorization"

/** 旧布局 / 测试 fixture 里的连续 JSON 标记，作为兜底 */
const AUTH_JSON_MARK = '"key":"authorization"'

/** 各平台的浏览器 User Data 根目录；不存在就跳过 */
function roots() {
  const h = homedir()
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(h, "AppData", "Local")
    const roaming = process.env.APPDATA || join(h, "AppData", "Roaming")
    return [
      // ── 国际主流 ──
      ["Edge", join(local, "Microsoft", "Edge", "User Data")],
      ["Chrome", join(local, "Google", "Chrome", "User Data")],
      ["Brave", join(local, "BraveSoftware", "Brave-Browser", "User Data")],
      ["Chromium", join(local, "Chromium", "User Data")],
      ["Vivaldi", join(local, "Vivaldi", "User Data")],
      // ── 国产 Chromium 系 ──
      // ⚠ 2026-10-28 实测：用户日常用的是 360 极速浏览器 X（360ChromeX），
      //   它的 localStorage 里确实有 www.letsmagic.cn 的记录。
      //   不加这一行，「本机浏览器已登录就直接认」这条首选路径对它永远不生效 ——
      //   用户明明在网页上登着，插件却还要他再登一次。
      ["360极速浏览器X", join(local, "360ChromeX", "Chrome", "User Data")],
      ["360浏览器", join(local, "360Chrome", "Chrome", "User Data")],
      ["360安全浏览器", join(roaming, "secoresdk", "360se6", "User Data")],
      ["QQ浏览器", join(local, "Tencent", "QQBrowser", "User Data")],
      ["搜狗浏览器", join(local, "SogouExplorer", "User Data")],
      ["2345浏览器", join(local, "2345Explorer", "User Data")],
      ["猎豹浏览器", join(local, "liebao", "User Data")],
      ["UC浏览器", join(local, "UCBrowser", "User Data")],
      ["夸克浏览器", join(local, "Quark", "User Data")],
    ]
  }
  if (process.platform === "darwin") {
    return [
      ["Chrome", join(h, "Library/Application Support/Google/Chrome")],
      ["Edge", join(h, "Library/Application Support/Microsoft Edge")],
      ["Brave", join(h, "Library/Application Support/BraveSoftware/Brave-Browser")],
      ["Chromium", join(h, "Library/Application Support/Chromium")],
      ["Vivaldi", join(h, "Library/Application Support/Vivaldi")],
    ]
  }
  return [
    ["Chrome", join(h, ".config/google-chrome")],
    ["Chromium", join(h, ".config/chromium")],
    ["Edge", join(h, ".config/microsoft-edge")],
    ["Brave", join(h, ".config/BraveSoftware/Brave-Browser")],
    ["Vivaldi", join(h, ".config/vivaldi")],
  ]
}

function profilesOf(root) {
  try {
    return readdirSync(root).filter((n) => n === "Default" || /^Profile \d+$/.test(n))
  } catch {
    return []
  }
}

function leveldbText(root, profile) {
  const dir = join(root, profile, "Local Storage", "leveldb")
  let files
  try {
    files = readdirSync(dir)
  } catch {
    return ""
  }
  let text = ""
  for (const f of files) {
    try {
      text += readFileSync(join(dir, f)).toString("latin1")
    } catch {}
  }
  return text
}

/** jwt 里的 iat / exp；解不出来返回 0 */
function jwtTimes(jwt) {
  try {
    const body = JSON.parse(Buffer.from(String(jwt).split(".")[1] || "", "base64url").toString("utf8"))
    return { iat: Number(body.iat) || 0, exp: Number(body.exp) || 0 }
  } catch {
    return { iat: 0, exp: 0 }
  }
}

const isAsciiPrintable = (b) => b >= 0x20 && b <= 0x7e

/**
 * 把 LevelDB 原始字节清洗成可扫描文本。
 *
 * - 相邻的 `可打印字节 + \x00` 视为 UTF-16LE 区段（至少连续两对），还原成 ASCII；
 * - 其余非可打印字节（含 \x00 / \x01 记录分隔符）统一替换成空格；
 * - ASCII 原样保留。
 *
 * @param {Buffer|string} input latin1 字符串或原始字节
 * @returns {string}
 */
export function cleanText(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ""), "latin1")
  let out = ""
  let i = 0
  while (i < bytes.length) {
    // 先数一下从 i 开始有多少对「可打印低字节 + 0x00 高字节」。
    // 至少两对才当 UTF-16LE，避免把 ASCII 字符后面的 \x00 记录分隔符吃掉。
    let pairs = 0
    while (
      i + pairs * 2 + 1 < bytes.length &&
      bytes[i + pairs * 2 + 1] === 0 &&
      isAsciiPrintable(bytes[i + pairs * 2])
    ) {
      pairs++
    }
    if (pairs >= 2) {
      for (let k = 0; k < pairs; k++) out += String.fromCharCode(bytes[i + k * 2])
      i += pairs * 2
      continue
    }
    const b = bytes[i]
    out += isAsciiPrintable(b) ? String.fromCharCode(b) : " "
    i++
  }
  return out
}

/** host 归一化：去 www.、转小写 */
function normHost(host) {
  return String(host || "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
}

/** 两个 host 是否同一个站点（www 视为等价） */
function sameSite(a, b) {
  const na = normHost(a)
  const nb = normHost(b)
  return Boolean(na && nb && na === nb)
}

/**
 * LevelDB 记录前缀。清洗后 form 有两种：
 *   `magicrew.ai  `（\x00\x01 → 两个空格）
 *   `_https://www.magicrew.ai  `
 * 只认「host 后紧跟两个空格」的片段，避免把 JSON 值里的普通 URL 当记录边界。
 */
const ORIGIN_RE = /(?:^|[^A-Za-z0-9._-])([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?=\s{2})/g

function originsIn(text) {
  const out = []
  for (const m of text.matchAll(ORIGIN_RE)) {
    const host = m[1]
    out.push({ host, at: m.index + m[0].indexOf(host) })
  }
  out.sort((a, b) => a.at - b.at)
  return out
}

function positionsOf(text, token) {
  const out = []
  let at = -1
  while ((at = text.indexOf(token, at + 1)) !== -1) out.push(at)
  return out
}

function nearestOriginBefore(origins, at) {
  let lo = 0
  let hi = origins.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (origins[mid].at < at) {
      idx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  if (idx < 0) return null
  const o = origins[idx]
  return at - o.at <= BACK ? o : null
}

/** 有序数组里第一个 at > 给定位置的下标 */
function upperBound(list, at) {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** jwt 形状：三段，每段至少 8 个 base64 字符，允许 `=` 填充（真实 Edge 就是这种） */
const JWT_RE = /eyJ[A-Za-z0-9_+/-]{8,}={0,2}\.[A-Za-z0-9_+/-]{8,}={0,2}\.[A-Za-z0-9_+/-]{8,}={0,2}/

/** 旧 fixture 的短签名（例如 `.c2ln`）兜底；仍要求三段 */
const JWT_LOOSE_RE = /eyJ[A-Za-z0-9_+/-]{4,}={0,2}\.[A-Za-z0-9_+/-]{4,}={0,2}\.[A-Za-z0-9_+/-]{4,}={0,2}/

function firstJwt(win, allowLoose) {
  const m = JWT_RE.exec(win) || (allowLoose ? JWT_LOOSE_RE.exec(win) : null)
  return m ? m[0] : ""
}

function orgValueAfter(win, at) {
  const tail = win.slice(at, at + 512)
  const m = tail.match(/"value"\s*:\s*"([A-Za-z0-9_-]{2,128})"/)
  return m ? m[1] : ""
}

/** 按优先级找这份记录自己的组织码：organizationCode2 → organizationCode → teamshare */
function findOrg(win) {
  for (const m of win.matchAll(/organizationCode2/g)) {
    const v = orgValueAfter(win, m.index)
    if (v) return v
  }
  for (const m of win.matchAll(/MAGIC:user:organizationCode/g)) {
    const v = orgValueAfter(win, m.index)
    if (v) return v
  }
  for (const m of win.matchAll(/MAGIC:user:teamshareOrganizationCode/g)) {
    const v = orgValueAfter(win, m.index)
    if (v) return v
  }
  return ""
}

function windowEnd(text, at, boundaries, origins, bare, win) {
  let stop = Math.min(text.length, at + win)
  // boundaries 是数字数组（MAGIC / JSON 标记位置），用二分找第一份后面的记录
  let lo = 0
  let hi = boundaries.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (boundaries[mid] <= at) lo = mid + 1
    else hi = mid
  }
  if (lo < boundaries.length) stop = Math.min(stop, boundaries[lo])
  for (let i = upperBound(origins, at); i < origins.length; i++) {
    const o = origins[i]
    if (o.at >= stop) break
    if (!sameSite(o.host, bare)) {
      stop = o.at
      break
    }
  }
  return stop
}

/** 收集所有 org 记录及其自己的 origin（用于 auth/org 被压缩到不同文件时的同站回退） */
function collectOrgRecords(text, origins) {
  const out = []
  const kinds = [
    ["organizationCode2", 0],
    ["MAGIC:user:organizationCode", 1],
    ["MAGIC:user:teamshareOrganizationCode", 2],
  ]
  for (const [token, priority] of kinds) {
    for (const m of text.matchAll(new RegExp(token, "g"))) {
      const org = orgValueAfter(text, m.index)
      if (!org) continue
      const origin = nearestOriginBefore(origins, m.index)
      if (!origin) continue
      out.push({ at: m.index, org, priority, host: origin.host })
    }
  }
  return out
}

/** 向后窗口里没有 org 时，取最近一条「同站 origin」的 org 记录 */
function nearestSameSiteOrg(records, at, host) {
  let best = null
  for (const r of records) {
    if (!sameSite(r.host, host)) continue
    const d = Math.abs(r.at - at)
    if (!best || d < best.d || (d === best.d && r.priority < best.priority)) best = { ...r, d }
  }
  return best ? best.org : ""
}

/** 已清洗文本上的配对逻辑（readLocalCreds 只清洗一次，避免重复扫描） */
function credsNearClean(text, host, win = WINDOW) {
  const bare = normHost(host)
  if (!bare) return []

  const origins = originsIn(text)
  const magics = positionsOf(text, AUTH_MARK)
  const jsons = positionsOf(text, AUTH_JSON_MARK)
  const orgRecords = collectOrgRecords(text, origins)
  const out = []
  const seen = new Set()

  const take = (at, boundaries, allowLoose) => {
    const origin = nearestOriginBefore(origins, at)
    if (!origin) return
    // 只认 magicrew / letsmagic 的记录，别把别的站点的凭据带进来
    if (!/(magicrew|letsmagic)/i.test(origin.host)) return
    if (!sameSite(origin.host, bare)) return

    const stop = windowEnd(text, at, boundaries, origins, bare, win)
    const record = text.slice(at, stop)
    const jwt = firstJwt(record, allowLoose)
    if (!jwt) return
    const org = findOrg(record) || nearestSameSiteOrg(orgRecords, at, origin.host)
    if (!org) return

    const key = `${jwt}\x00${org}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ jwt, org })
  }

  // 真实布局：以 MAGIC 标记为锚点。JSON 标记只当兜底，且不参与 MAGIC 记录的截断
  //（同一条记录里 `"key":"authorization"` 出现在 jwt 之前，不能当边界）。
  for (const at of magics) take(at, magics, false)
  for (const at of jsons) take(at, jsons, true)
  return out
}

/**
 * 在原始 LevelDB 文本里找 host 的 jwt × org 组合。
 * 对外保留旧签名：字符串输入按 latin1 处理。
 */
export function credsNear(input, host, win = WINDOW) {
  return credsNearClean(cleanText(input), host, win)
}

/**
 * 读本机浏览器里属于这个站点的登录态。
 *
 * @param {string} hostname 例如 `www.letsmagic.cn`
 * @returns {{jwt:string, org:string, browser:string, profile:string, host:string, iat:number} | null}
 *          取 iat 最新、且未过期的那一把；读不到返回 null（调用方降级到窗口登录）。
 */
export function readLocalCreds(hostname, { now = Date.now() } = {}) {
  const bare = normHost(hostname)
  if (!bare) return null
  const hosts = [hostname, bare, `www.${bare}`].filter((v, i, a) => v && a.indexOf(v) === i)

  let best = null
  for (const [browser, root] of roots()) {
    for (const profile of profilesOf(root)) {
      const raw = leveldbText(root, profile)
      if (!raw) continue
      const text = cleanText(raw)
      for (const host of hosts) {
        for (const c of credsNearClean(text, host)) {
          const { iat, exp } = jwtTimes(c.jwt)
          if (!iat) continue
          if (exp && exp * 1000 < now) continue
          if (!best || iat > best.iat) best = { ...c, iat, browser, profile, host }
        }
      }
    }
  }
  return best
}

export const _internal = { roots, profilesOf, leveldbText, credsNear, credsNearClean, cleanText, jwtTimes, WINDOW }
