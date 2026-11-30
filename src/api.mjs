// Magicrew / 超级麦吉 Super Magic 的 HTTP 层
//
// 一个产品两个站，后端不同、模型也不同：
//
//   国内  超级麦吉 Super Magic   www.letsmagic.cn   i-magic-service.letsmagic.cn
//   国际  MagiCrew              www.magicrew.ai    待定（客户端是同一个包，API host 还没摸到）
//
// 每个站点两个 base：
//   业务 API   <host>/api/v1/...      要网页 JWT
//   模型网关   <host>/v1/...          OpenAI 兼容，要 mgw_ api_key
//
// 三层凭证，有效期完全不同：
//   ① 网页登录 JWT   30 天
//   ② mgw_ api_key   2 小时
//   ③ refresh_token  7 天（PUT 一次轮换一次，一次性）
//
// ⇒ 插件只需要 ① 在登录时拿一次，之后 30 天全靠 ③ 自动滚。

// User-Agent —— 两站 WAF 的共同可通行值。
//
// 国内 i-magic-service.letsmagic.cn（火山 WAF）对 `magpie-magicrew-auth`、
// `Bun/1.4.4`、浏览器 UA 都回空 403；国际 magic-service.magicrew.ai（阿里云 ESA）
// 对浏览器 / Bun UA 回 405 HTML。`curl/8.0` 是当时逐组实测下来两站都稳的组合。
//
// ⚠ **UA 只解决了一半，别再把它当整修**（2026-11-03 晚真机）：
//   同一时刻、同一份 headers，只有 TLS 实现不同的两条请求拿到了相反的答案 ——
//   系统 curl.exe（**Schannel**，Windows 原生栈）连打 8 次全 200；
//   Bun 的 fetch（BoringSSL）/ Node 的 fetch（OpenSSL）连打 6 次全 403 空 body。
//   换 UA、换 Origin、换方法、换路径（连 `GET /`）全都还是 403 ⇒ WAF 现在按
//   **ClientHello 指纹**放行，只认 Windows 原生栈。
//   ⇒ 真正的通道兜底在 src/schannel.mjs（被拦时用 curl.exe 重发），
//     本文件所有请求都走 `request()` 那个唯一出口，不要直接调 fetch。
//
// 值本身挪到了 src/ua.mjs（schannel.mjs 的 DNS 预热也要用，放这里会成环）；
// 这里 import 进来再转出，历史导入路径（loader / headless / 首任务 / 组织探测）
// 与模块内自己的用法都不变。全插件**只有那一条**常量，别另写字面量。
export { UA }

// 发请求的**唯一出口**。别在别处直接 fetch：那一路会悄悄绕开 Schannel 兜底
// （0.3.72 的 UA 就在 loader 里漏过一次）。见 src/schannel.mjs 头。
import { fetchWithFallback as request } from "./schannel.mjs"
// 出站 UA 的唯一常量（值 + 实测记录见 src/ua.mjs）。
import { UA } from "./ua.mjs"

// 一个包 = 两个 provider。
//
// 每个站点的 `id` 就是它在 magpie 里的**供应商 id** —— 不是内部代号。
// 所以两个站会各自占一行（供应商列表、用量概览、模型目录全分开），
// 和 @magpie-community/opencode-workbuddy-auth 承载 WorkBuddy / WorkBuddy AI、
// opencode-qoder-auth 承载 Qoder / Qoder CN / QwenWork 是同一个做法：
//   export const MagicrewAuthPlugin     = makePlugin(SITES.cn)
//   export const MagicrewIntlAuthPlugin = makePlugin(SITES.intl)
//
// ⚠ `cn` 的 id 必须保持 `magicrew` —— 已装的用户靠这个 id 认领登录态。
export const SITES = {
  cn: {
    id: "magicrew",
    label: "国内 · 超级麦吉 Super Magic",
    web: "https://www.letsmagic.cn",
    // ⚠ 2026-11-04 18:20 起改用 `openapi.letsmagic.cn`。
    //
    // 原来这里写 `i-magic-service.letsmagic.cn`，那天下午火山 WAF 把它整域名拉黑：
    // 同一台机器、同一时刻、同一份 headers，`i-magic-service` 回 403 空 body +
    // `X-TT-System-Error: 3`，而 `openapi` 回 200 —— 两个域名解析到**同一组 IP**
    // （180.184.69.224 / 2406:d440:107:2f00:6ae:bb55:ee89:70b2），所以不是 IP 或
    // TLS 栈的事，是 WAF 按 **Host 头**挑域名拦。逐条实测：
    //   curl --resolve openapi.letsmagic.cn:443:180.184.69.224 -H "Host: i-magic-service.letsmagic.cn"
    //     → 403（空 body）        ← 同一个 IP、同一个 SNI，只换 Host
    //   curl --resolve …同上… -H "Host: openapi.letsmagic.cn"
    //     → 200 "hello, magic-service!"   ← ★ 唯一变量是 Host
    //
    // `openapi` 与 `i-magic-service` 是**同一个 Go 服务**，接口逐字符同构（都验过）：
    //   GET /                          → 200 hello, magic-service!
    //   GET /api/v1/quota/points/total → {"code":2179,"message":"auth_token 不存在"}
    //   GET /api/v1/flows/models       → {"code":2179,"message":"auth_token 不存在"}
    //   GET /v1/models                 → {"code":403,"message":"token无效"}
    //   POST /v1/chat/completions      → {"code":403,"message":"token无效"}
    // 而且它**连 Origin 都不挑**（带官网 origin 200、带 openapi 自身 origin 也 200），
    // 所以 originFor() 不用跟着改。
    //
    // 判据（随时可复验，一次请求）：
    //   curl -s -o /dev/null -w "%{http_code}" https://openapi.letsmagic.cn/
    // 出 200 = 这条路还活着；出 403 空 body = WAF 也把它拉黑了，要另找入口。
    // 回退值 `https://i-magic-service.letsmagic.cn` 记在这里，别删 —— WAF 策略会回滚。
    host: "https://openapi.letsmagic.cn",
  },
  intl: {
    id: "magicrew-intl",
    label: "国际 · MagiCrew",
    web: "https://www.magicrew.ai",
    // 实测（2026-10-27）：来源是 www.magicrew.ai 的运行时配置注入页
    //   GET https://www.magicrew.ai/workspace  →  HTML 里内嵌 window 配置
    //   "MAGIC_SERVICE_BASE_URL":"https://magic-service.magicrew.ai"
    //   "MAGIC_APP_ENV":"international-prod"
    //
    // ⚠ api.magicrew.ai 不是这套 API —— 它是 MAGIC_GATEWAY_ADDRESS（teamshare 网关），
    //   对 /v1/models、/api/v1/* 一律回 "not match rule path"。
    //
    // 该网关与国内 i-magic-service.letsmagic.cn 逐字符同构（同一个 Go 服务）：
    //   GET /                     → hello, magic-service!
    //   GET /v1/models            → {"code":403,"message":"token无效"}
    //   GET /api/v1/flows/models  → {"code":2179,"message":"auth_token 不存在"}
    host: "https://magic-service.magicrew.ai",
    // 国际站 /v1/chat/completions **强制**要求 organization-code：
    //   不带 → HTTP 500 "Internal Server Error."（22 字节裸文本，不是 JSON）
    //   带上 → 200 正常 chat.completion
    // 国内站 /v1/* 不需要（README 里那套一直是两条 base 分开用的）。
    needsOrgOnGateway: true,
  },
}

export function site(id) {
  return SITES[id] ?? SITES.cn
}

class MagicrewError extends Error {
  constructor(message, { status, code, site: s, edge = false } = {}) {
    super(message)
    this.name = "MagicrewError"
    this.status = status
    this.code = code
    this.site = s
    // edge = 这次响应**根本不是上游业务服务答的**（WAF / CDN 拦下来的空 body 或 HTML 页）。
    // 它和「上游说这个凭证不认」是两件事，判登录失效时必须先把它排掉 —— 见 isAuthRejection。
    this.edge = !!edge
  }
}

/**
 * magic-service 的 Origin 不能从 API host 直接取：
 *   · 国内 WAF 拒 API 域名 Origin（空 403），要官网 www.letsmagic.cn；
 *   · 国际 ESA 连官网 / API 域名 Origin 都拒（405 HTML），必须整头省略。
 * 返回空串 = 调用方不要发送 Origin。
 */
export function originFor(host) {
  const s = Object.values(SITES).find((v) => v.host === host) ?? SITES.cn
  return s.id === SITES.intl.id ? "" : s.web
}

function headersFor(token, org, host) {
  const h = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "user-agent": UA,
    accept: "application/json",
  }
  const origin = originFor(host)
  if (origin) h.origin = origin
  if (org) h["organization-code"] = org
  return h
}

/**
 * 哄不进 JSON 的响应体 → 一句人能看的话。
 *
 * 上游被边缘 / WAF 拦下时回的是**一整页 HTML**（阿里云 ESA 的 405 错误页约 2.5 KB）。
 * 原来把这页原样塞进 `message`，用户看到的就是额度卡片上那句
 * `暂时无法获取额度：<!doctype html><html lang="zh-cn">…`：200 字全被吞掉，
 * 还看不出是「被拦了」还是「接口答错了」。这里只留「哪来的、几号」。
 *
 * 正常接口的纯文本错误（`Allow: POST, PUT` 这种）照旧原样透出前 200 字。
 */
function upstreamText(text, status) {
  const t = String(text ?? "").trim()
  if (!t) return ""
  if (t.startsWith("<")) {
    const title = (t.match(/<title[^>]*>([^<]{0,80})<\/title>/i)?.[1] || "").trim()
    const shown = title && title !== String(status) ? `（${title}）` : ""
    return `上游返回 HTML 错误页${shown}，不是接口响应（HTTP ${status}）`
  }
  return t.slice(0, 200)
}

async function read(res) {
  const text = await res.text()
  // 边缘层拦下来的响应一定**没有 JSON 业务体**：要么空 body（火山 WAF 的空 403），
  // 要么一整页 HTML（阿里云 ESA 的 405 页）。上游那个 Go 服务回错误永远是
  // `{"code":…,"message":…}`。这条差别是「登录失效」判据的地基 —— 见 isAuthRejection。
  const trimmed = String(text ?? "").trim()
  const edge = !trimmed || trimmed.startsWith("<")
  let body
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { message: upstreamText(text, res.status) }
  }
  if (!res.ok) {
    throw new MagicrewError(body?.message || `HTTP ${res.status}`, { status: res.status, code: body?.code, edge })
  }
  // magic 的业务错误码：1000 = ok，其它都是错
  if (typeof body?.code === "number" && body.code !== 1000) {
    throw new MagicrewError(body.message || `code ${body.code}`, { status: res.status, code: body.code })
  }
  return body
}

/**
 * 这个错误算不算「上游真的不认这份凭证」—— 只有为真才允许叫用户重新登录。
 *
 * 为什么必须收窄（2026-11-03 真机事故）：
 *   火山 WAF / 阿里云 ESA 把插件整段拦下时回的是**空 body 的 403** /
 *   一整页 HTML 的 405。旧判据是消息里出现 `403` 就算登录失效
 *   （`hooks/refresh.mjs` 与 `hooks/models.mjs` 各一处），于是：
 *   被边缘层拦 → 抛 `signIn:"expired"` → magpie 往 `logins.json` 该账号写
 *   `lapsed` → 界面上齐刷刷「已退出登录 · 需要重新登录」。
 *   那几个号的 JWT 实测还有二十多天、余额只是 -5：点了重新登录也什么都变不了。
 *
 * 判据分两层：
 *   ① `err.edge`（空 body / HTML）→ 一定是网络层，直接排除，**不赖账号**；
 *   ② 只看上游**自己的话**：业务码 401/403，或明确指向凭证的文案。
 *
 * ⚠ 千万别再退回「消息里含 403 就算」。`HTTP 403` 这两个字符什么都说明不了 ——
 *   它既可能是 token 无效，也可能是 WAF 把这个 IP 拦了。
 */
export function isAuthRejection(err) {
  if (!err) return false
  if (err.edge) return false
  const code = Number(err?.code ?? NaN)
  if (code === 401 || code === 403) return true
  const msg = String(err?.message ?? err)
  return /token\s*无效|invalid[\s_-]*(refresh[\s_-]*)?token|auth_token\s*不存在|unauthorized|未登录|请先登录|登录已失效|用户不存在|登录失败|凭证.{0,6}(失效|过期|无效)/i.test(msg)
}

// 套餐 / 权限类业务错误：上游明确说「这个账号不能这么用」，不是「凭证无效」。
// 登录校验（fetchPoints）撞上它时不能把用户踢回登录页 —— 凭据本身是好的。
// 已知业务码先留空：目前见过的套餐错误都是文案，码值没有稳定样本，宁可不猜。
const PLAN_RESTRICTION_CODES = new Set()

/**
 * 这个错误是不是「套餐 / 权限限制」。
 *
 * 和 `isAuthRejection` 互斥：凭证类错误优先，绝不把 401/403 归成套餐问题。
 * `edge`（WAF / CDN 的空 body 或 HTML）同样不算 —— 那是网络层，不是账号状态。
 */
export function isPlanRestriction(err) {
  if (!err || err.edge) return false
  if (isAuthRejection(err)) return false
  const code = Number(err?.code ?? NaN)
  if (PLAN_RESTRICTION_CODES.has(code)) return true
  const msg = String(err?.message ?? err)
  return /套餐|订阅|plan|subscri|升级|upgrade|配额|quota|额度|未开通|not\s*subscribed|权限|无权|permission/i.test(msg)
}

/**
 * 这个错误是不是「上游临时不可用」—— 网关超时 / 5xx / 网络抖动。
 *
 * 2026-12-01 真机：本机带着 `HTTPS_PROXY=http://127.0.0.1:<port>`（本机代理），
 * 登录校验那次积分请求只给了 2 秒，代理来不及回答就回 **HTTP 504**。
 * 旧代码把它当「登录态失效」并 `noteOrg()`，用户看到的却是
 * 「本机 Edge 里的登录态已失效（HTTP 504）」—— 凭据其实一直是好的。
 *
 * 判据顺序：
 *   ① `isAuthRejection` 为真 → **false**（上游明确说凭证不认，优先按凭证算）；
 *   ② `err.edge`（空 body / HTML）→ true（网络层，本来就不赖账号）；
 *   ③ `status >= 500` → true；
 *   ④ 文案命中超时 / 连接失败 / 5xx → true。
 * 其余一律 false：**不认识的错误不许猜成临时故障**。
 */
export function isTransientFailure(err) {
  if (!err) return false
  if (isAuthRejection(err)) return false
  if (err.edge) return true
  const status = Number(err?.status)
  if (Number.isFinite(status) && status >= 500) return true
  const msg = String(err?.message ?? err)
  return /HTTP\s*5\d\d|timeout|timed?\s*out|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|502|503|504/i.test(msg)
}

/**
 * 只对「临时故障」重试的薄壳。
 *
 *   · `isTransientFailure(e)` 为假 → 立刻抛出，一次都不多试（401 / 套餐都不重试）；
 *   · 临时故障 → 按 `delays` 退避重试，`attempts` 用尽仍失败则抛最后一个错；
 *   · 成功就返回最后一次结果。
 *
 * `sleep` 只给测试注入用（默认真等）。默认 3 次 / 400ms + 1200ms：
 * 登录是用户点出来的同步动作，等 1.6 秒比直接报「失效」划算得多。
 */
export async function retryTransient(fn, { attempts = 3, delays = [400, 1200], sleep } = {}) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const total = Math.max(1, Math.trunc(Number(attempts) || 1))
  let lastErr
  for (let i = 0; i < total; i++) {
    try {
      return await fn(i)
    } catch (e) {
      lastErr = e
      if (!isTransientFailure(e) || i === total - 1) throw e
      const ms = Number(delays[Math.min(i, delays.length - 1)] ?? 0)
      if (ms > 0) await wait(ms)
    }
  }
  // 循环不会走到这里（最后一次失败已 throw），留着满足「返回最后一次结果」的语义
  throw lastErr
}

// ── ① 登录 ───────────────────────────────────────────────────────────

/**
 * 手机号 + 密码登录。
 *
 * 实测（2026-10-27 国内站）：type 只认 "phone_password"；"phone_code" 直接 500。
 * 账号不存在时返回 {"code":33002,"message":"账号不存在"}。
 *
 * 国际站登录页有 Google / Password / Email / Private Service 四种，password 这条大概率同构。
 */
export async function login({
  phone,
  password,
  stateCode = "+86",
  organizationCode = "",
  host = SITES.cn.host,
  inviteCode = "",
}) {
  const res = await request(`${host}/api/v1/sessions`, {
    method: "POST",
    headers: headersFor("", organizationCode, host),
    body: JSON.stringify({
      type: "phone_password",
      phone: String(phone || "").replace(/[^\d]/g, ""),
      password: password || "",
      state_code: stateCode || "+86",
      organization_code: organizationCode || "",
      email: "",
      redirect: "",
      // 注册邀请码。
      //
      // 字段名来自上游前端 dtyq/magic 的 `types/login.ts`（`invite_code?: string`），
      // 消费时机写在 `LoginService.ts` 的注释里：
      //   // PS: 改到在无组织下创建组织的时候再消费邀请码
      //   // values.invite_code = consumeInvitationCookie()
      // ⇒ 不是登录那一下生效，是「该账号还没有组织、这次登录顺手建个人组织」时生效。
      //   已经是老账号、组织早就有了，传了也不会再记账。
      //
      // 不传就是空串，服务端忽略（登录本身不受影响）。
      invite_code: inviteCode || "",
    }),
  })
  const body = await read(res)
  const d = body?.data ?? body

  // 字段名官方文档没有；三种写法都兜住，别赌一个
  const token = d?.token || d?.access_token || d?.accessToken || d?.jwt || ""
  if (!token) throw new MagicrewError("登录成功但没拿到 token", { code: body?.code })

  return {
    token,
    organizationCode: d?.organization_code || d?.organizationCode || organizationCode || "",
    raw: d,
  }
}

// ── ② 模型网关的 key ─────────────────────────────────────────────────

/** 用登录 JWT 签发一把 mgw_ key（2 小时）。 */
export async function issueGatewayKey(token, org, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/model-gateway/tokens`, {
    method: "POST",
    headers: headersFor(token, org, host),
    body: "{}",
  })
  const body = await read(res)
  const d = body?.data ?? {}
  if (!d.api_key) throw new MagicrewError("签发密钥失败：没有 api_key")
  return {
    apiKey: d.api_key,
    refreshToken: d.refresh_token,
    apiKeyExpiresAt: d.api_key_expires_at,
    refreshTokenExpiresAt: d.refresh_token_expires_at,
  }
}

/**
 * 用 refresh_token 换新的 api_key。
 * 不需要登录态；refresh_token 会**轮换**（一次性的），必须串行调用。
 */
export async function refreshGatewayKey(refreshToken, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/model-gateway/tokens`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      "user-agent": UA,
      accept: "application/json",
      ...(originFor(host) ? { origin: originFor(host) } : {}),
    },
    body: JSON.stringify({ refresh_token: refreshToken }),
  },
  // ⚠ 这条**不能** skipCurl：续期是真正需要打通上游的（curl 是能出 200 的那条）。
  //    但也**必须有上限** —— 实测冷 DNS + 浏览器兜底能跑到 17.8 秒，
  //    而 magpie 调 auth.refresh 时是同步等着的。8 秒封顶（续期是后台重试的，
  //    这次失败 magpie 一分钟后再来，比让它一直挂着强）。
  { maxTimeSec: 8 })
  const body = await read(res)
  const d = body?.data ?? {}
  if (!d.api_key) throw new MagicrewError("续期失败：没有 api_key")
  return {
    apiKey: d.api_key,
    refreshToken: d.refresh_token,
    apiKeyExpiresAt: d.api_key_expires_at,
    refreshTokenExpiresAt: d.refresh_token_expires_at,
  }
}

// ── ③ 模型 ───────────────────────────────────────────────────────────

/**
 * 账号**当前能选**的语言模型。
 *
 * 注意别用 /v1/models —— 国内站它返回 44 个，含 VIP 锁定、生图、embedding，
 * 塞进 magpie 会让用户选到根本调不动的模型。可选模型只有这里这 27 个。
 *
 * 实测返回字段：value / label / icon / tags / configs / vision
 */
export async function fetchModels(token, org, host = SITES.cn.host) {
  // ⚠ skipBrowser：magpie 给 provider.models 的预算是 0–2 秒，
  //   浏览器通道冷启动 10 秒必超时（2026-11-04 实测 `didn't finish in 0s`）。
  //   这条有 snapshot 兜底，宁可返回被拦的原响应快失败。
  // connectTimeoutSec 3 秒：DNS 冷解析要 7–10 秒，不给上限就会吃满 13 秒，
  // 而挂载这条的 magpie 钩子只有 0–2 秒预算。
  const res = await request(`${host}/api/v1/flows/models`, { headers: headersFor(token, org, host) }, { skipBrowser: true, skipCurl: true, maxTimeSec: 2 })
  const body = await read(res)
  const list = body?.data?.models ?? []
  return list.map((m) => ({
    id: m.value,
    name: (m.label || m.value).trim(),
    vision: !!m.vision,
  }))
}

/** 网关上的全量模型 id（含生图/视频/embedding），用来做分类。 */
export async function fetchAllModels(apiKey, host = SITES.cn.host) {
  // 同上：这条也在 provider.models 的关键路径上，有 0–2 秒硬超时。
  const res = await request(`${host}/v1/models`, {
    headers: {
      authorization: `Bearer ${apiKey}`,
      "user-agent": UA,
      accept: "application/json",
      ...(originFor(host) ? { origin: originFor(host) } : {}),
    },
  }, { skipBrowser: true, skipCurl: true, maxTimeSec: 2 })
  const body = await read(res)
  return (body?.data ?? []).map((m) => m.id)
}

/**
 * 每个模型的计费类型与积分单价。
 *
 * billing_type: TextTokens / Tokens → 语言或向量
 *               Times / ImageCount / Seedream5ProImage → 生图
 * input_points / output_points 是**每百万 token 的积分**。
 */
export async function fetchModelPoints(token, org, modelIds, host = SITES.cn.host) {
  // 与 fetchModels 同一个钩子（provider.models）里串行调用，
  // 预算同样是 0–2 秒，所以同样要限时 + 跳过浏览器层。
  const res = await request(`${host}/api/v1/products/model-points`, {
    method: "POST",
    headers: headersFor(token, org, host),
    body: JSON.stringify({ model_ids: modelIds }),
  }, { skipBrowser: true, skipCurl: true, maxTimeSec: 2 })
  const body = await read(res)
  const out = {}
  for (const m of body?.data ?? []) {
    out[m.model_id] = {
      billingType: m.billing_type,
      inputPoints: m.input_points,
      outputPoints: m.output_points,
      kind: classify(m.billing_type, m.model_id),
    }
  }
  return out
}

const EMBEDDING_RE = /embedding|dmeta/i
const IMAGE_RE = /image|seedream|aes_general/i

function classify(billingType, modelId) {
  if (EMBEDDING_RE.test(modelId)) return "embedding"
  if (billingType === "Times" || billingType === "ImageCount" || /Image$/i.test(billingType || "")) return "image"
  if (IMAGE_RE.test(modelId)) return "image"
  if (billingType === "TextTokens" || billingType === "Tokens") return "language"
  return "other"
}

// ── ③b 新手任务（onboarding）──────────────────────────────────────────
//
// 这条是前端 chunk `onboarding-CZBI0pQt.js` 里挖出来的，只有一行：
//   GET  /api/v1/onboarding/tasks
//   PUT  /api/v1/onboarding/tasks/{code}/completion
//
// 8 项任务里 7 项可以纯 HTTP 完成（PUT 即到账），只有 `first_ai_work`
// 返回 9303「该新人引导任务不支持手动完成」—— 那项是真的要跑一次 AI 任务。

export async function fetchOnboardingTasks(token, org, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/onboarding/tasks`, { headers: headersFor(token, org, host) })
  const body = await read(res)
  return (body?.data?.tasks ?? []).map((t) => ({
    code: t.code,
    title: t.title,
    points: Number(t.points ?? 0),
    status: t.status,
    rewardStatus: t.reward_status,
    completedAt: t.completed_at,
  }))
}

/**
 * 标记一项任务完成。成功返回 { points }，失败抛出带 code 的错误。
 * 已知失败码：9303 = 该任务不支持手动完成。
 */
export async function completeOnboardingTask(token, org, code, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/onboarding/tasks/${encodeURIComponent(code)}/completion`, {
    method: "PUT",
    headers: headersFor(token, org, host),
    body: "{}",
  })
  const body = await read(res)
  return { points: Number(body?.data?.points ?? 0) }
}

// ── ③c 每日登录积分（每日签到）────────────────────────────────────────
//
// POST /api/v1/login-gift，**无请求体**。这条是 2026-10-27 从网页抓包里挖出来的：
//
//   POST /api/v1/login-gift
//   → {"code":1000,"data":{"granted":true,"point_amount":50,
//                          "expire_type":1,"message":"成功领取每日登录积分"}}
//
// 关键性质（同日实测，两个站点都验过）：
//
//   · 幂等：当天已领过 → granted:false, point_amount:0, "今日已领取登录积分"
//            HTTP 仍是 200，不是错误 —— 所以可以每天无脑调用
//   · 两站同构：国际站 +50/天，国内站 **+200/天**，路径、方法、返回结构完全一样
//   · 奖励进的是当天 23:59:59 过期的额度包（expire_type:1），不累积
//
// ⚠ 这条和「新手福利」（onboarding/tasks）是两套完全独立的机制。
//   国际站的 onboarding 接口 participant_type 恒为 null、tasks 恒为空数组，
//   靠它永远领不到每日登录积分 —— 早前版本就是这么漏的。

/**
 * 领取当日登录积分。已领取不是错误，靠 granted 字段区分。
 *
 * @returns {{granted:boolean, points:number, message:string}}
 */
export async function claimLoginGift(token, org, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/login-gift`, {
    method: "POST",
    headers: headersFor(token, org, host),
    body: "",
  })
  const body = await read(res)
  const d = body?.data ?? {}
  return {
    granted: Boolean(d.granted),
    points: Number(d.point_amount ?? 0),
    message: String(d.message ?? ""),
  }
}

// ── ④ 积分与任务 ─────────────────────────────────────────────────────

/**
 * 把一个积分字段读成数字；读不到返回 `null`。
 *
 * 为什么不能直接 `Number(x)`（2026-10-30 实测，见 CHANGELOG 0.3.65）：
 *
 *   · 上游正常给 number：`total_points: -31`（欠费也是 number，不是文案）；
 *   · 但同一套 Go 服务在别的积分接口里会带单位/千分位，前端拿去做文案的字段
 *     还会出现 `"1,234 积分"` —— 这种 `Number()` 直接 NaN；
 *   · 负号可能是 Unicode（`"−32"`，U+2212），`Number()` 也 NaN；
 *   · 组织钱包还没初始化时字段是 `null` 或整条缺失。
 *
 * ⚠ **`null` 不能退化成 0**：0 是「已消耗完」，读不到是「不知道」。混成一个字
 * 就是给用户报假额度（卡片显示「已耗尽」，而其实什么都没读到）。
 */
export function parsePointsValue(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  if (typeof v === "bigint") return Number(v)
  if (v === null || v === undefined || typeof v === "boolean") return null

  // 去空白 + 千分位 + 统一负号（U+2212 −、en dash –、em dash —、全角 －）
  let s = String(v).trim()
  if (!s) return null
  s = s.replace(/[−–—－]/g, "-").replace(/[,，\s\u00a0\u2009\u3000]/g, "")

  // 会计写法 (31) / （31）= 负数
  let sign = 1
  const paren = /^[（(]([^）)]*)[)）]$/.exec(s)
  if (paren) {
    sign = -1
    s = paren[1]
  }

  // 只读开头的数字，后面跟的单位（"积分" / "分" / "points" / "¥"）一律不管
  const m = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)/.exec(s.replace(/^[¥$￥]/, ""))
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? sign * n : null
}

/**
 * 积分余额。
 *
 * expiring_quota_details 每一段是一个会过期的额度包，列表顺序 = 先过期的先扣。
 *
 * @returns {{total:number, totalKnown:boolean, totalRaw:unknown, expiring:Array, nextGrant:unknown}}
 *   `total` 读不到时退化成 0，只是为了老调用方（签到前后对比）不用改判空；
 *   判断「到底读没读到」看 `totalKnown`，`totalRaw` 留着排错。
 */
export async function fetchPoints(token, org, host = SITES.cn.host, { maxTimeSec = 2, allowFallback = false } = {}) {
  // usage 钩子（额度卡片）也是 magpie 同步等待的，同样限时。
  // 默认 2 秒不动；**登录校验**那条路经代理很容易超时，由 verifySignIn 传更大的预算。
  //
  // `allowFallback` 只给登录校验用（2026-12-01 实测）：
  //   国际站 ESA 会按出口特征把人机判定成「非浏览器」并回 405 HTML，
  //   惩罚态时连系统 curl 一起拦。插件自带的第三层通道（真 Chromium）能 200 穿过去，
  //   实测冷启动 13.4 秒。额度卡片这类 0–2 秒预算的钩子**不许**打开它，否则会拖死 magpie。
  const res = await request(
    `${host}/api/v1/quota/points/total`,
    { headers: headersFor(token, org, host) },
    { skipBrowser: !allowFallback, skipCurl: !allowFallback, maxTimeSec },
  )
  const body = await read(res)
  const d = body?.data ?? {}
  const total = parsePointsValue(d.total_points)
  return {
    total: total ?? 0,
    totalKnown: total !== null,
    totalRaw: d.total_points,
    expiring: (Array.isArray(d.expiring_quota_details) ? d.expiring_quota_details : []).map((q) => ({
      points: parsePointsValue(q?.remaining_points) ?? 0,
      expiresAt: q?.expires_at,
    })),
    nextGrant: d.next_cycle_grant ?? null,
  }
}

/**
 * 登录校验：先读积分，读不到时区分「凭证坏了」和「套餐不让读」。
 *
 * 套餐 / 权限错误 → `{ ok: true, quota: false }`，登录继续（额度暂时不可读）；
 * 其余错误（401/403、组织不存在、网络失败）原样抛出，仍判登录失败。
 * `fetchPointsFn` 只给测试注入用。
 * `maxTimeSec` 透传给 fetchPoints：usage 钩子用默认 2 秒，
 * 登录校验传 12 秒（2026-12-01：本机走本地代理时，2 秒必超时 → 504）。
 */
export async function verifySignIn(jwt, org, host, { fetchPointsFn = fetchPoints, maxTimeSec = 2, allowFallback = false } = {}) {
  try {
    // 只有开了兜底才把 key 传下去：默认路径的 opts 形状保持不变（测试锁着）
    const points = await fetchPointsFn(jwt, org, host, allowFallback ? { maxTimeSec, allowFallback: true } : { maxTimeSec })
    return { ok: true, quota: true, points }
  } catch (e) {
    if (isPlanRestriction(e)) return { ok: true, quota: false, error: e }
    throw e
  }
}

/** 积分流水（倒序）。签到和任务做完后可以用来确认到账。 */
export async function fetchPointRecords(token, org, { page = 1, pageSize = 20, host = SITES.cn.host } = {}) {
  // ⚠ 是 POST 不是 GET（GET 回 405 Allow: POST）
  const res = await request(`${host}/api/v1/quota/points/records/queries`, {
    method: "POST",
    headers: headersFor(token, org, host),
    body: JSON.stringify({ page: String(page), page_size: String(pageSize) }),
  })
  const body = await read(res)
  return body?.data?.list ?? body?.data ?? []
}

// ── ④b 自己的邀请码 ──────────────────────────────────────────────────
//
// 「Free Points Program」那套分享激励。页面上看到的现成链接长这样：
//
//   https://www.magicrew.ai/?invitation=IV75F0ZKVKXG
//   https://www.letsmagic.cn/?invitation=<code>
//
// 奖励口径两站不同（来自上游前端 constants，2026-10-27 读的）：
//
//            每次注册   每次订阅   邀请注册封顶   总额封顶
//   国内      1,000      3,000       60,000      300,000
//   国际        200        500       10,000       30,000
//
// 接口（2026-10-27 实测，从客户端 Cache/Cache_Data/data_1 里读出来的）：
//
//   GET /api/v1/invitations/info                  → { invite_code, invite_count, invited_users }
//   GET /api/v1/invitations/activity              → 活动配置
//   GET /api/v1/invitations/rewards/total-points  → 已赚积分
//
// ⚠ 早前这里写着「这三个接口只认客户端那把 JWT（438 字符），网页版那把 354 字符的
//   调过去回 2155 用户不存在」—— **2026-10-27 复核，这条已经不成立**：
//   四个账号（两站各两个）全是 354 字符的网页 JWT、cus.device_id 全为空，
//   `/api/v1/invitations/info` 全部返回 200 并正常给出 invite_code。
//   上游放宽了这个限制。所以「用我自己的邀请码」不再受 JWT 来源限制，
//   只要手里有登录态就能换成自己的码。
export const INVITE_CODE_PATH = "/api/v1/invitations/info"

/** 拿不到就抛错 —— 调用方要的是「真实结果」，不是静默降级 */
export async function fetchOwnInviteCode(token, org, host = SITES.cn.host) {
  const res = await request(`${host}${INVITE_CODE_PATH}`, { headers: headersFor(token, org, host) })
  const body = await read(res)
  const d = body?.data ?? {}
  const code = d.invite_code || d.inviteCode || d.code || d.invitation_code || ""
  if (!code) throw new MagicrewError("接口通了但返回里没有 invite_code")
  return {
    code,
    count: Number(d.invite_count ?? 0),
    invited: Array.isArray(d.invited_users) ? d.invited_users.length : 0,
  }
}

// ── ④b-1 邀请名额口径 + 这个账号还能邀几个 ──────────────────────────
//
// 上游**不给上限**（2026-10-29 实测）：`/api/v1/invitations/info` 只有
// `invite_count` 和 `invited_users`，`/api/v1/invitations/rewards/total-points`
// 只有已赚积分。探过 17 条候选路径（`/limit`、`/config`、`/activity/2`、
// `/statistics` …）全 404；`/api/v1/invitations/activity` 只回
// `{"current_activity":2}`，活动配置不下发。
//
// ⇒ 名额只能按官方奖励口径换算，也就是下面这张表（与文档 ④b 的注释同源）：
//
//            每次注册   邀请注册封顶   ⇒ 名额
//   国内      1,000       60,000        60 次
//   国际        200       10,000        50 次
//
// 2026-10-29 用户在国际站界面上复核：邀请一个人 +200、被邀请 +200、
// 邀请获得积分上限 +10,000 ⇒ 与表一致。
//
// ⚠ 活动号会变（`current_activity` 已经到 2），所以这张表允许被
//   `~/.cache/magpie/magicrew-invite-quota-config-<site>.json` 覆盖
//   （`{ perInvite, capPoints }`），见 src/invite-quota.mjs 的 quotaConfig。
export const INVITE_QUOTA = {
  magicrew: { perInvite: 1000, capPoints: 60_000 },
  "magicrew-intl": { perInvite: 200, capPoints: 10_000 },
}

/** 已赚邀请积分 —— 只用来判「封顶」和展示，取不到按 0（不能因为它坏掉整条链路） */
export const INVITE_EARNED_PATH = "/api/v1/invitations/rewards/total-points"

/**
 * 一次拿齐「我的邀请码 + 已邀请人数 + 已赚积分」。
 *
 * 两个请求并行；`total-points` 失败不抛错（历史上只回 info 的账号也见过）。
 *
 * ⚠ 必须带超时：这个函数会被「登录成功后」和「签到」两条路径 await，
 *   而自动换上级时还要连问最多 15 个候选。没有超时的话，上游一慢就把
 *   登录/签到拖成几分钟（默认 fetch 不超时）。10 秒是这里的安全线：
 *   一个「还能拉几个人」的展示不值 10 秒以上。
 *
 * @returns {Promise<{code:string, count:number, invited:Array<{id,usedAt}>, earned:number}>}
 */
const INVITE_TIMEOUT_MS = 10_000

export async function fetchInviteStatus(token, org, host = SITES.cn.host) {
  const h = headersFor(token, org, host)
  const signal = AbortSignal.timeout(INVITE_TIMEOUT_MS)
  const [infoRes, earnedRes] = await Promise.all([
    request(`${host}${INVITE_CODE_PATH}`, { headers: h, signal }),
    request(`${host}${INVITE_EARNED_PATH}`, { headers: h, signal }).catch(() => null),
  ])
  const body = await read(infoRes)
  const d = body?.data ?? {}
  const code = d.invite_code || d.inviteCode || d.code || d.invitation_code || ""
  if (!code) throw new MagicrewError("接口通了但返回里没有 invite_code")

  let earned = 0
  if (earnedRes?.ok) {
    try {
      const eb = await earnedRes.json()
      earned = Number(eb?.data?.total_earned_points ?? 0) || 0
    } catch {}
  }
  const users = Array.isArray(d.invited_users) ? d.invited_users : []
  return {
    code,
    count: Number(d.invite_count ?? users.length ?? 0) || 0,
    invited: users.map((u) => ({
      id: String(u?.invited_user_id ?? ""),
      usedAt: String(u?.used_at ?? ""),
    })),
    earned,
  }
}

// ── ④b-2 邀请奖励明细 ────────────────────────────────────────────────
//
//   GET /api/v1/invitations/rewards  → { page, total, list:[…] }
//
// 每条 = 一笔「因为邀请而该发给我的奖励」：
//
//   { reward_points: 1000, description: "注册奖励", status: "COMPLETED",
//     status_description: "已完成", scheduled_at: "…", invited_user_id: "usi_…" }
//
// 发放条件（前端 locale 原文，2026-10-27 核对）：
//
//   「被邀请人完成首个任务或对话后，即可获得 {{points}} 积分奖励。」
//   「邀请的用户开通付费套餐，在其套餐每个月度周期结束后，发放奖励积分」
//
// ⚠ 这就是「小号注册了、邀请人却没到账」的答案：**光注册不发**。
//   被邀请人得真的在**产品里**跑完一次任务/对话 —— 走 socket 的那条路。
//   通过 magpie / OpenAI 兼容网关调模型**不算**：实测同一个号用 magpie
//   调了好几轮、真扣了积分，`first_ai_work` 仍然是 PENDING（见 CHANGELOG 0.3.9）。
export async function fetchInviteRewards(token, org, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/invitations/rewards`, {
    headers: headersFor(token, org, host),
  })
  const body = await read(res)
  const d = body?.data ?? {}
  const list = Array.isArray(d.list) ? d.list : []
  return {
    total: Number(d.total ?? list.length),
    earned: list
      .filter((r) => String(r.status).toUpperCase() === "COMPLETED")
      .reduce((s, r) => s + Number(r.reward_points ?? 0), 0),
    list: list.map((r) => ({
      points: Number(r.reward_points ?? 0),
      description: String(r.description ?? ""),
      status: String(r.status ?? ""),
      statusText: String(r.status_description ?? ""),
      scheduledAt: r.scheduled_at ?? null,
      invitedUserId: String(r.invited_user_id ?? ""),
    })),
  }
}

// ── ④d 第一个工作区 ──────────────────────────────────────────────────
//
// 自动完成首任务要打开 `/<站点>/global/super/workspace/<id>`，这个 id 只有接口给。
// 每个账号注册时会自动建一个默认工作区，取第一个就够。
export async function fetchFirstWorkspaceId(token, org, host = SITES.cn.host) {
  const res = await request(
    `${host}/api/v1/super-agent/workspaces/queries?page=1&page_size=1&pin_priority=true`,
    { headers: headersFor(token, org, host) },
  )
  const body = await read(res)
  const d = body?.data ?? {}
  const list = d.list ?? d.items ?? []
  const w = list[0] ?? null
  return String(w?.id ?? w?.workspace_id ?? w?.workspaceId ?? "")
}

// ── ④e 某个项目下的话题 ──────────────────────────────────────────────
//
//   GET /api/v1/super-agent/projects/{id}/topics
//   → { total, list:[{ id, chat_topic_id, chat_conversation_id, topic_name, task_status, … }] }
//
// 判断「这个账号到底发没发过消息」看的是它，**不是「有没有项目」** ——
// 项目在打开工作台时就会自动建，「有项目、没话题」的新号很常见。
// 实测（2026-10-28）：国内站 magicrew / 国际站 magicrew-intl 两站同构，
// 同一个 workspace 下都返回 { code:1000, data:{ total, list } }。
export async function fetchProjectTopics(token, org, projectId, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/super-agent/projects/${projectId}/topics`, {
    headers: headersFor(token, org, host),
  })
  const body = await read(res)
  const d = body?.data ?? {}
  const list = Array.isArray(d.list) ? d.list : []
  return list.map((t) => ({
    id: String(t.id ?? ""),
    chatTopicId: String(t.chat_topic_id ?? ""),
    chatConversationId: String(t.chat_conversation_id ?? ""),
    name: String(t.topic_name ?? ""),
    status: String(t.task_status ?? ""),
  }))
}

// ── ④c 这个登录态是谁 ────────────────────────────────────────────────
//
// 卡片上原来显示组织码（orgcode67890 / orgcode12345），那是随机串，用户认不出是谁。
//
// 优先级：**手机号 → 邮箱 → 昵称 → 真名**。
//
// ⚠ 昵称排在后面是有原因的：那是用户自己填的，新账号可以不填、也可以随便填
//   （作者自己的账号填的是 "MYCF711"，跟他是谁毫无关系）。手机号是登录凭据本身，
//   改不了、也漏不掉。
//
// ⚠ 服务端把手机号打码了（实测 `138****8000`，中间四位星号），邮箱常常是 null。
//   打码归打码，它仍然是唯一稳定的账号标识 —— 至少能看出是哪个号。
//
// 接口来自客户端缓存里出现过的清单（docs/internals.md 第九节的办法找到的）。
export async function fetchWho(token, org, host = SITES.cn.host) {
  const res = await request(`${host}/api/v1/contact/accounts/me/users`, { headers: headersFor(token, org, host) })
  const body = await read(res)
  const u = body?.data?.items?.[0] ?? body?.data ?? {}
  const name = String(u.phone || u.email || u.nickname || u.real_name || "").trim()
  return {
    name,
    nickname: String(u.nickname || "").trim(),
    phone: String(u.phone || ""),
    email: String(u.email || ""),
  }
}

export { MagicrewError, headersFor as _headers }
