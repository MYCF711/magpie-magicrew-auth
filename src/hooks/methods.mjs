// ② auth.methods[] —— 登录
//
// 四条路，按可靠性排：
//
//   ① 手机号验证码（零浏览器）：识图模型过旋转验证 → 发短信 → 用户填码。
//   ② 邮箱验证码：同一条链，只有标识字段和两个端点不同（见下面 makeCodeMethod）。
//   ③ 浏览器登录（默认零输入）：插件自己拉起一个能被 CDP 看进去的浏览器，
//      用户在官方页里用任何方式登，登录成功那一刻插件把 localStorage 读走。
//      拉不起来就降级成「magpie 开系统浏览器 + 用户粘一行 Console」。
//   ④ 登录态（JWT + 组织码）：手填两个字段，兜底用。
//
// ⚠ 三条铁律：
//   · authorize() 必须立刻返回 —— 真正等用户的是 callback()，死等会和 magpie 互锁
//   · opened: true 的语义是「我自己已经开过页面了，你别再开」；
//     只返回 url 让它去开的，**不许**传 opened
//   · authorize() 里失败只能抛异常，**不能** return { type: "failed" } ——
//     magpie 把它的返回值当「登录流程对象」，会去调 `.callback()`，于是崩在一句
//     `callback is not a function` 上（实测触发路径：callback 失败 → 用户点「重试」
//     → 重新调 authorize → 又走到失败分支 → 崩）
//
// ⚠ 数组顺序 = magpie 登录方式列表里的顺序，所以**按站点分**：
//   国际站（magicrew-intl）邮箱在前 —— 那边用户大多是邮箱注册的；
//   国内站手机号在前。

import {
  issueGatewayKey,
  fetchWho,
  fetchOwnInviteCode,
  verifySignIn,
  isAuthRejection,
  isPlanRestriction,
  isTransientFailure,
  retryTransient,
} from "../api.mjs"
import {
  inviteToUse,
  liveOrgs,
  inviteFirstOn,
  preferredInviteOf,
  readSession,
  writeSession,
  noteLoginFailure,
  noteOrg,
  noteRegisteredInvite,
  accountNameOf,
  readAccountCodes,
  readKnownOrgs,
  resolveInvite,
  rollInvite,
  readInvitePolicy,
} from "../store.mjs"
import { readLocalCreds } from "../local-browser.mjs"
import { waitForCredsFromEither } from "../creds-race.mjs"
import { CLIP_HINT, clipboardText, parseCreds, pollClipboard } from "../clipboard.mjs"
import { readVisionModel } from "../vision.mjs"
import { captureCredential } from "../credentials.mjs"
import {
  bindOrganization,
  createFirstOrganization,
  fetchOrgs,
  finishCodeLogin,
  orgProbeCodes,
  startCodeLogin,
} from "../headless.mjs"

// 登录流程的默认实现。makeMethods 的第二个参数只给测试注入用；
// 生产路径不传，全部落回这里。
const DEFAULTS = {
  readLocalCreds,
  acceptCreds,
  verifySignIn,
  issueGatewayKey,
  writeSession,
  noteOrg,
  readKnownOrgs,
  afterSignIn,
  kickoffOnboarding,
  fetchWho,
  noteLoginFailure,
  retryTransient,
  waitForCredsFromEither,
  inviteToUse,
  inviteNote,
}

/**
 * 一条登录态（本机浏览器 / 自开窗口 / CDP）要不要采信。
 *
 * 历史包袱：`magicrew-orgs-<site>.json` 只记「哪些 org 曾经加过」。早先只要
 * org 出现在这份名单里就拒绝，本意是「别让自动接上顶掉用户已有账号」。这个判据
 * 把「同一个号重新登录」也挡死了：org 在名单里，但当前根本没有它的会话
 * （登录从没完成 / 用户删了账号 / 换了机器），于是两条读凭据的路都判不可接受，
 * 界面永远停在「请在浏览器中完成登录」。
 *
 * 现在的规则 —— 只有「已知 org **且**当前确实挂着这个 org 的会话」才拒绝：
 *   · org 不在名单            → 接受（新号）
 *   · org 在名单、当前无会话  → 接受（本次修复）
 *   · org 在名单、会话是别的  → 接受（当前账号已经不是它）
 *   · org 在名单、会话也是它  → 拒绝（用户点登录是想加新号，别自动接上）
 *   · 读会话失败              → 接受，并记一条日志（配置坏了不能把人锁死）
 *
 * @param {object} c 站点闭包（只用 `c.id`）
 * @param {object} creds `{ jwt, org }`
 * @param {{readSessionFn?:Function, readKnownOrgsFn?:Function}} [deps] 测试注入；
 *        两个函数都收到站点闭包 `c`，默认走 store.mjs 的 readSession / readKnownOrgs
 * @returns {boolean}
 */
export function acceptCreds(c, creds, { readSessionFn, readKnownOrgsFn } = {}) {
  const jwt = typeof creds?.jwt === "string" ? creds.jwt : ""
  const org = typeof creds?.org === "string" ? creds.org : ""
  if (!jwt.startsWith("eyJ") || !org) return false

  let known = []
  try {
    known = readKnownOrgsFn ? readKnownOrgsFn(c) : readKnownOrgs(c.id)
  } catch (e) {
    console.error(`[magicrew] 读取已知组织失败，按未知组织接受（${c?.id}）：${String(e?.message ?? e)}`)
    known = []
  }
  if (!Array.isArray(known) || !known.includes(org)) return true

  // 已知 org：只有当前会话仍是同一个 org 时才拒绝
  let session = null
  try {
    session = readSessionFn ? readSessionFn(c) : readSession(c.id)
  } catch (e) {
    console.error(`[magicrew] 读取当前会话失败，按「无会话」接受（${c?.id}）：${String(e?.message ?? e)}`)
    return true
  }
  return !session || session.org !== org
}

/**
 * 账号刚加进来（登录成功）→ 立刻检查并补完「新人引导任务」。
 *
 * 主人 2026-10-30 的要求：八个任务不能只等每天一次的签到去跑 ——
 * **第一次添加账号时就该检查「有没有没做完的」，没有就当场补完**。
 *
 * 不重复实现：pending 过滤 / `first_ai_work` 走消息通道 / 其余 7 项 PUT 这套逻辑
 * 已经在 `tasks.runCheckin` 里写全了，这里只负责在登录成功那一刻**多触发一次**。
 * 它和每日签到共用同一份幂等判据（服务端的 `status` / `reward_status`，加上本机
 * `isAutoChatSettled` 那道一次性闸门），所以重复登录、重复触发都不会重复领奖。
 *
 * ⚠ **绝对不能 await**：
 *   · 8 项 × 400ms 的服务端限流间隔 + 建项目 + 发消息 + 等结算，最坏几分钟；
 *   · 登录的 `callback()` 一卡，magpie 那边就是「点了登录没反应」，用户以为死了。
 *   失败也不许冒泡 —— 登录已经成功，补任务只是副作用，下一次签到会接着做。
 *
 * @param {object} c   站点闭包（要 `c.id` / `c.host`）
 * @param {string} jwt
 * @param {string} org
 * @param {{runCheckin?:Function}} [deps] 只给测试注入用；不传就懒加载 `../tasks.mjs`
 * @returns {Promise<void>} 生产路径**不要**等它；测试里可以 await 看结果
 */
export function kickoffOnboarding(c, jwt, org, deps = {}) {
  const run =
    typeof deps.runCheckin === "function"
      ? () => deps.runCheckin({ jwt, org, host: c.host })
      : // 懒加载：tasks.mjs 会拖进 chat-task / WebSocket 那一套，登录链路不需要它们
        () => import("../tasks.mjs").then((m) => m.runCheckin({ jwt, org, host: c.host }))

  return Promise.resolve()
    .then(run)
    .catch((e) => {
      // 只写日志：补任务失败不能反过来把登录搞坏（下一次签到会接着做）
      console.error(`[magicrew] 登录后补新人任务失败（${c.id}/${org}）：${e?.message ?? e}`)
    })
}

/**
 * 登录成功后统一做的三件事：滚邀请码 + （注册成功才）记「最后注册的新号」 + 看邀请上级满没满。
 *
 * 两个都**不挡登录**：rollInvite 自带超时和 try/catch；enforceInviteSwitch
 * 整体包在 try 里，并且内部有 10 分钟节流（一次登录只多查一次）。
 * 邀请这块出任何问题都不能让用户登不进来 —— 它只是副作用，不是登录条件。
 *
 * ⚠ 只有 `isNewRegistration === true` 才写 `noteRegisteredInvite`：
 *   自动模式现在跟的是「最后一个注册成功的新号」（主人 2026-10-30 的要求），
 *   普通重登 / 签到只更新滚动码，绝不能把那个记录改回旧号 ——
 *   否则「重登一下旧号」就把后面新号的邀请上级换掉了。
 *
 * 为什么在登录路径上也要切：新号注册完的这一刻，正好是「上一个上级又多吃了一个」
 * 的时刻。只靠每天一次的签到，最坏要等一天才切，期间新号全挂在满额号名下白送。
 *
 * @param {boolean} [opts.isNewRegistration] 这次登录是不是「刚注册成功」
 */
async function afterSignIn(c, jwt, org, { isNewRegistration = false } = {}) {
  const code = await rollInvite(c.id, jwt, org, c.host)
  if (isNewRegistration) {
    // rollInvite 失败（返回空）时退到「这个账号的码」缓存 —— 签到/上次登录记下的
    const own = code || readAccountCodes(c.id)[org]?.code || ""
    if (own) noteRegisteredInvite(c.id, { code: own, org })
  }
  try {
    const { enforceInviteSwitch } = await import("../invite-quota.mjs")
    await enforceInviteSwitch(c)
  } catch {}
}

/** issueGatewayKey 撞上套餐限制时的统一文案：登录已经成功，别让用户以为凭据错了。 */
function planKeyErrorMessage(e) {
  return `登录已成功，但当前账号套餐不支持创建 API Key（上游：${String(e?.message ?? e)}）。请升级套餐或换一个账号。`
}

/**
 * 登录拿到 jwt + org 之后的统一收尾。
 *
 * 无头登录和浏览器登录最后都落到这里，保证「验证一次 / 建 key / 落 session /
 * 记组织 / 滚邀请码 / 补新人任务 / 取昵称」这一串只有一份实现。
 *
 * `orgs` 是候选组织列表（无头那条路拿不到「用户当前选中的组织」，只能猜）。
 * 按顺序用 `verifySignIn` 真验一遍，第一个验得过才算（套餐受限也算登录成功）。
 *
 * 后两个参数只影响**卡片上显示的名字**，但选错会让同一个号在两条登录路上
 * 算出不同的 accountId，magpie 就把同一个号加成两条（真机踩过）。三档优先级：
 *
 *   preferredAccountId → who.name（服务端给的手机号/邮箱/昵称）→ fallbackAccountId → 组织码
 *
 *   · 手机号验证码那条传 preferred —— 服务端只回打码号（`189****051`），
 *     得由我们自己把它固定成同一个字符串，两条路才一致
 *   · 邮箱验证码那条传 fallback —— 邮箱不需要打码；who 成功时优先用 who，
 *     这样和浏览器登录那条路算出来的是同一个
 *
 * ⚠ 别说这解决了「多组织选哪个」—— **它没解决，只是容错**：
 *   账号所属的任何一个组织都能通过 `verifySignIn`（只要 JWT 有效），
 *   所以「第一个验得过的」实际就是「列表第一个」。
 *   真正的区别在浏览器登录那条路：它直接读 localStorage 里用户**当前选中**的那个。
 *   服务端虽然给了 `is_current` 字段，但实测恒为 false（带不带 organization-code
 *   头都一样），不能拿来判断。⇒ 多组织账号在无头这条路上会落到列表第一个组织，
 *   这是已知限制，不是 bug。
 */
async function completeSignIn(c, jwt, org, orgs = [], preferredAccountId = null, fallbackAccountId = null, isNewRegistration = null) {
  const candidates = [org, ...orgs.filter((o) => o && o !== org)]
  let lastErr = null
  let picked = null
  let quotaUnavailable = false

  for (const o of candidates) {
    try {
      // 真的验一次：读积分能过，说明 JWT + 组织码都对；
      // 套餐 / 权限错误不算凭证失败，登录继续（quota:false）
      // 登录路径给 30 秒并开浏览器兜底（usage 钩子仍走默认 2 秒）
      const v = await verifySignIn(jwt, o, c.host, { maxTimeSec: 30, allowFallback: true })
      if (v.quota === false) quotaUnavailable = true
      if (v.ok) {
        picked = o
        break
      }
    } catch (e) {
      lastErr = e
    }
  }

  // 浏览器登录那条路可能拿到一把「用户中心已登录、Magic 里没用户」的令牌
  // （localStorage 里的 organizationCode 是空的）。和 finishCodeLogin 一样：
  // 重新探测一次组织列表；仍为空且 auth/status 回过 3102 才建首个组织。
  // ⚠ 只在 **3102** 时建 —— 别的失败（网络抖动 / token 过期）绝不能顺手建组织。
  if (!picked) {
    const found = await fetchOrgs(c, jwt).catch(() => [])
    const more = [...found]
    if (!more.length && orgProbeCodes().some((x) => x.code === 3102)) {
      try {
        const made = await createFirstOrganization(c, jwt, inviteToUse(c.id))
        if (made.org) {
          const bound = await bindOrganization(c, jwt, made.org)
          more.push(...(bound.length ? bound : []), made.org)
        }
      } catch (e) {
        lastErr = e
      }
    }
    for (const o of [...new Set(more)]) {
      try {
        const v = await verifySignIn(jwt, o, c.host, { maxTimeSec: 30, allowFallback: true })
        if (v.quota === false) quotaUnavailable = true
        if (v.ok) {
          picked = o
          break
        }
      } catch (e) {
        lastErr = e
      }
    }
  }
  if (!picked) throw lastErr ?? new Error("没有可用的组织码")

  // 是不是「第一次添加进来的号」—— 必须在 noteOrg 之前算。
  // 验证码那条路拿得到更准的信号（服务端有没有跳过旋转图 = 这个号注册过没有），
  // 它会显式传 isNewRegistration；浏览器 / JWT 那条只能按「magpie 没见过这个 org」估。
  const wasKnown = readKnownOrgs(c.id).includes(picked)
  const registered = isNewRegistration === null ? !wasKnown : Boolean(isNewRegistration)

  // 套餐受限的账号仍可登录：key 能签就签；签不了也不能静默写成普通失败
  let key
  try {
    key = await issueGatewayKey(jwt, picked, c.host)
  } catch (e) {
    if (isPlanRestriction(e)) return { type: "failed", error: planKeyErrorMessage(e) }
    throw e
  }
  if (quotaUnavailable) {
    console.error(`[magicrew] ${picked} 的积分接口受套餐限制，登录继续（额度暂不可读）`)
  }
  writeSession(c.id, jwt, picked)
  noteOrg(c.id, picked)
  // 滚邀请码：把这个账号自己的码存成下一次用的；注册成功的话同时记成「最后一个新号」
  await afterSignIn(c, jwt, picked, { isNewRegistration: registered })
  kickoffOnboarding(c, jwt, picked)
  const who = await fetchWho(jwt, picked, c.host).catch(() => null)

  // ⚠ `accountId` 决定 magpie 是「替换」还是「新增」—— 同一个账号在两条登录路上
  //   必须算出同一个字符串，否则就会出现「同一个号被加了两遍」。
  //
  //   真机踩过：浏览器登录拿到的是打码手机号 `189****051`（fetchWho 成功，
  //   服务端只给打码号）；无头那条路 fetchWho 挂了（438 字符的 access_token
  //   配 Bearer 头不通），于是兜底用了组织码 `h97gkbu8bruj` ⇒ 两条并存。
  const accountId = preferredAccountId || who?.name || fallbackAccountId || picked
  // 所有登录路径的统一出口：把凭证落一份到约定目录（失败不影响登录）
  captureCredential({ address: accountId, jwt, org: picked, source: c.id })
  return {
    type: "success",
    access: key.apiKey,
    refresh: key.refreshToken,
    expires: Date.now() + 2 * 3600_000,
    accountId,
    uid: picked,
    jwt,
    org: picked,
  }
}

/** 邮箱的粗校验。别搬 RFC 那个怪物正则 —— 服务端还会再验一次 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * 「验证码登录」——手机号与邮箱共用一份实现。
 *
 * 两条链的协议**完全一样**：取图 → 识图判角度 → 过旋转验证 → 发码 → 用户填码 →
 * 换登录态。差异只有三处，而且都已收敛进 captcha.mjs / headless.mjs 按 ident 分派：
 *
 *   · 问用户要什么：11 位手机号 / 邮箱
 *   · 发码端点：`/v4/user/send-sms` / `/v4/user/send-email`
 *   · 换登录态：`/v4/user/login`（验证码字段叫 `code`）/
 *              `/v4/user/login-email`（字段叫 `captcha`）
 *
 * 所以这里只写一份、传 kind。哪天被复制成两份，下次改超时或改文案必然只改一份。
 *
 * 卡点从来不是协议，是那张「拖动滑块使图片角度为正」的图：用 magpie 设置里用户
 * 自己选的识图模型（settings.json 的 vision）判「主体上方向指向钟面几点」，再换算
 * 成拖动角度 —— 实测 120° 的图判出 122°，而服务端容差 ±10°，够用。
 *
 * 没配识图模型时**不在这里瞎猜**（猜中概率只有 ~5.6%，会先撞「验证提交过于频繁」），
 * 而是回退到浏览器登录，让用户自己转那一下。
 *
 * @param {object} c     站点闭包（id / SHORT / web / host）
 * @param {"mobile"|"email"} kind
 */
/** org 已不在 magpie 的账号文件里（= 账号被删）；文件读不到时按「不知道」处理 */
function orgDead(c, org) {
  if (!org) return false
  const live = liveOrgs(c.id)
  return Boolean(live && live.size && !live.has(org))
}

function makeCodeMethod(c, kind) {
  const isEmail = kind === "email"
  const what = isEmail ? "邮箱" : "手机号"
  /** 官方登录页上那个 tab 的名字 —— 回退到浏览器时要说清楚点哪个 */
  const tab = isEmail ? "邮箱登录（Email）" : "手机登录（Phone）"

  /** 用户填的那一项 → 之后每个请求都要带的标识字段 */
  const identOf = (inputs) =>
    isEmail
      ? { email: String(inputs?.email || "").trim() }
      : { mobile: String(inputs?.phone || "").replace(/[\s-]/g, ""), stateCode: "+86" }

  /**
   * 给用户看的那个标识。
   * 手机号打码（服务端自己也是这么回的），邮箱原样 —— 邮箱没有打码这回事，
   * 而且它正好是浏览器登录那条路上 `who.name` 会给出的字符串。
   */
  const displayOf = (ident) =>
    isEmail ? ident.email : String(ident.mobile).replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2")

  const looksInvalid = (ident) => (isEmail ? !EMAIL_RE.test(ident.email) : !/^1\d{10}$/.test(ident.mobile))

  return {
    type: "oauth",
    // 标签在插件加载时被 magpie 读走并缓存，**这里不放会变的「上级 xxx」** ——
    // 改了邀请码策略也不会刷新，用户会看到过期的上级。动态信息放在 authorize 的
    // instructions 里（每次点登录都会重算）。
    label: `${c.SHORT} ${what}验证码`,
    prompts: [
      isEmail
        ? {
            type: "text",
            key: "email",
            message: "邮箱",
            placeholder: "you@example.com",
            validate: (v) =>
              EMAIL_RE.test(String(v || "").trim()) ? undefined : "填一个完整邮箱，例如 you@example.com",
          }
        : {
            type: "text",
            key: "phone",
            message: "手机号",
            placeholder: "13800138000",
            validate: (v) =>
              /^1\d{10}$/.test(String(v || "").replace(/[\s-]/g, "")) ? undefined : "11 位手机号，只要数字",
          },
    ],
    async authorize(inputs) {
      const ident = identOf(inputs)
      // ⚠ 这里是 authorize，失败只能抛异常，不能返回 { type: "failed" }（见文件头铁律）
      if (looksInvalid(ident)) throw new Error(`${what}不完整`)

      const shown = displayOf(ident)

      // 邀请码两条路都要出现：登录页的 URL，以及最终注册时服务端读到的那份。
      // ⚠ 无头这条路**没有**「打开带邀请码的页面」这一步，所以邀请码只能靠
      //   `redirect` 传 —— 网页表单的初始值里 redirect 就是 window.location.href，
      //   服务端从它上面取 `?invitation=`。少了它，新注册的号就没有邀请关系。
      const inviteCode = inviteToUse(c.id)
      const loginUrl = inviteCode
        ? `${c.web}/login?invitation=${encodeURIComponent(inviteCode)}`
        : `${c.web}/login`

      /**
       * 需要过图、但用户没配识图模型 → 回退到浏览器，让他自己转那一下。
       *
       * ⚠ 只有**这个号还没注册**时才该走到这里：已注册的号服务端根本不发旋转图，
       *   `startCodeLogin` 会直接发码（见 headless.mjs 里那段说明）。
       *
       * 为什么不在这里瞎猜角度：容差 ±10° 意味着瞎猜命中率只有 ~5.6%（20/360），
       * 平均要试十几次，而服务端有「验证提交过于频繁」和「验证次数已超限」两道风控 ——
       * 等不到猜中，先被限流。所以老老实实让用户转那一下。
       */
      async function browserFallback() {
        const url = loginUrl
        const hostFragment = new URL(c.web).hostname
        let browser = null
        let why = ""
        try {
          browser = await import("../browser-login.mjs")
        } catch (e) {
          why = `浏览器登录模块加载失败：${String(e?.message ?? e).slice(0, 200)}`
          noteLoginFailure(c.id, why)
        }

        const session = browser
          ? await browser.launchLoginBrowser(url).catch((e) => {
              why = String(e?.message ?? e).slice(0, 300)
              noteLoginFailure(c.id, `launch: ${why}`)
              return null
            })
          : null

        return {
          url,
          ...(session ? { opened: true } : {}),
          instructions:
            (session
              ? `没有配置识图模型，那个「拖动滑块使图片角度为正」得你自己转一下 —— 已经用 ${session.name || "浏览器"} 打开了登录页。\n` +
                `在里面选「${tab}」，填 ${shown}，把图片转正、收到验证码后填进去；登录完成这个窗口会自动接上，不用回来点任何东西。\n` +
                `（想全自动的话：magpie 设置 → 识图模型，选一个能看图的，下次就只需要填${what}和验证码。）`
              : `没能自己拉起浏览器${why ? `（${why}）` : "（本机没找到 Chromium 内核浏览器）"}，已改用系统浏览器打开登录页。\n` +
                `登录完成后，在页面里按 F12 → Console 粘这一行：\n${CLIP_HINT}`) + inviteNote(c),
          method: "auto",
          async callback() {
            let got = null
            if (session && browser) {
              got = await browser.waitForCreds(session, hostFragment, { timeout: browserWaitMs }).catch(() => null)
              await browser.closeSession(session).catch(() => {})
            }
            if (!got && !session) {
              got = await pollClipboard({ skip: "" }).catch(() => null)
            }
            if (!got) {
              return {
                type: "failed",
                error: session
                  ? `浏览器开着了，但 ${browserWaitMin} 分钟内没在里面读到登录状态 —— 是还没登完，还是登的不是这个站点？`
                  : `${browserWaitMin} 分钟内没拿到登录状态。可以改用「登录态（JWT + 组织码）」那条备选。`,
              }
            }
            try {
              if (!got.org) throw new Error("只拿到 JWT，没有组织码")
              return await completeSignIn(c, got.jwt, got.org)
            } catch (e) {
              return { type: "failed", error: String(e?.message ?? e).slice(0, 500) }
            }
          },
        }
      }

      // 发码这一步最慢（要给新号过验证时最多试 4 张图、每张问两遍模型）。
      // 但必须等它结束才能告诉用户「验证码已发出」—— 所以这里不甩到 callback 里。
      let sent
      try {
        sent = await startCodeLogin(c, ident)
      } catch (e) {
        if (e?.code === "no-vision-model") {
          // ⚡ 只有这一种情况才回退到浏览器：这个号**还没注册**（服务端给了旋转图），
          //    而用户没配识图模型。已注册的号走不到这里 —— 服务端不出图。
          return browserFallback()
        }
        // 其余一律抛：authorize 里 return failed 会让 magpie 崩在 `.callback()`
        throw new Error(String(e?.message ?? e).slice(0, 500))
      }

      return {
        url: loginUrl,
        instructions:
          (sent.skippedCaptcha
            ? `验证码已发送到 ${shown}。\n` +
              `这个号服务端那边已经注册过，旋转验证直接放行 —— 这一环跳过了，识图模型这次也用不上。\n` +
              `把收到的 6 位验证码填进下面的框就行。`
            : `验证码已发送到 ${shown}。\n` +
              `旋转验证由识图模型（${readVisionModel()}）自动通过，试了 ${sent.rounds} 张图。\n` +
              `把收到的 6 位验证码填进下面的框就行。`) + inviteNote(c),
        method: "code",
        // ⚠ 必须是 true。这条链路**全在后台走完**，不需要任何浏览器；
        //   opened: false 会让 magpie 拿 url 去开**系统默认浏览器** —— 而那个浏览器里
        //   往往本来就登着这个站，用户看到的是已登录界面，根本进不了「添加新号」，
        //   还会以为插件把他登进了旧账号。这正是浏览器登录那条路修过的坑。
        opened: true,
        async callback(code) {
          const c0 = String(code || "").replace(/\D/g, "")
          if (c0.length < 4) return { type: "failed", error: "验证码是 4~8 位数字" }
          let creds
          try {
            creds = await finishCodeLogin(c, { ...ident, code: c0, redirect: loginUrl, inviteCode })
          } catch (e) {
            return { type: "failed", error: String(e?.message ?? e).slice(0, 500) }
          }
          try {
            // 手机号：把打码号钉成 accountId（浏览器登录那条路拿到的也是这个字符串）；
            // 邮箱：优先让 who 决定（那才是浏览器登录会给出的一致值），who 挂了才退回邮箱
            return await completeSignIn(
              c,
              creds.jwt,
              creds.org,
              creds.orgs,
              isEmail ? null : shown,
              isEmail ? ident.email : null,
              // 服务端没出旋转图 = 这个号早就注册过；出了图并走完验证 = 这次是**注册**。
              // 只有后者能把「最后一个注册的新号」改成自己（见 afterSignIn）。
              !sent.skippedCaptcha,
            )
          } catch (e) {
            return { type: "failed", error: `登录成功了，但换 key 失败：${String(e?.message ?? e).slice(0, 300)}` }
          }
        },
      }
    },
  }
}

// 导出是给测试用的：下面两个都只拼一行文案，测它们不必绕浏览器登录那条路
// （那条会去读本机浏览器的真实登录态，测试就变成「看这台机器登没登录」）。
/**
 * 别的账号出现在登录页文案里时一律打码。
 *
 * 上游自己回手机号就是打码的（`189****051`）；这里把「自己的号」换成一个
 * 用户认得出、又不会整串贴出去的写法。已经是打码形态的原样返回。
 */
export function maskName(s) {
  const v = String(s || "").trim()
  if (!v) return ""
  if (v.includes("*")) return v // 上游或缓存里已经是打码形态
  const digits = v.replace(/[\s-]/g, "").replace(/^\+?86/, "")
  if (/^1\d{10}$/.test(digits)) return `${digits.slice(0, 3)}****${digits.slice(7)}`
  const at = v.lastIndexOf("@")
  if (at > 0) return `${v.slice(0, Math.min(2, at))}****@${v.slice(at + 1)}`
  // 随机串（国际站的 org 码那种）：留头留尾，够认人就行
  return v.length > 10 ? `${v.slice(0, 4)}…${v.slice(-4)}` : v
}

/** 自动模式下这次到底挂在谁名下（说清是注册号、滚动号还是作者码） */
function autoWhere(siteId) {
  const { source, org } = resolveInvite(siteId)
  if (source === "author") return "作者的码（还没有可用的自有账号）"
  const who = maskName(accountNameOf(siteId, org) || org)
  if (!who) return "上一次记下的码（认不出是哪个账号）"
  return source === "registered" ? `${who}（最后注册的新号）` : `${who}（最后一次登录 / 签到的号）`
}

/**
 * 本次登录会挂到谁名下 —— 放进 authorize 的 instructions，每次点登录重算。
 *
 * ⚠ 为什么不放 methods 的 label：label 在插件加载时被 magpie 读走并缓存，
 *   拨开关 / 切首选都不会刷新，用户会看到过期的「上级 xxx」。
 *
 * 0.3.68 起**开关关着也写这一行**：主人要「看得见这次挂在哪个账号名下」。
 * 选不了（magpie 的插件选项只存布尔，见 store.mjs 的模式注释），但至少看得见。
 * 文案里的账号名一律走 `maskName()`。
 */
export function inviteNote(c) {
  const pol = readInvitePolicy(c.id)
  // 满额自动换过来的落点优先说（它不是「首选」，是「首选满了以后顶上的」）
  if (inviteFirstOn(c.id) && pol.mode === "fixed" && pol.auto === true && pol.code && !orgDead(c, pol.org)) {
    return `\n本次邀请上级：${maskName(accountNameOf(c.id, pol.org) || pol.accountId) || pol.code}（首选已满，自动换的）。`
  }
  if (inviteFirstOn(c.id)) {
    const pick = preferredInviteOf(c.id)
    if (pick && !orgDead(c, pick.org)) {
      return `\n本次邀请上级：${maskName(accountNameOf(c.id, pick.org) || pick.accountId)}（magpie 账号页的「首选」）。`
    }
    return `\n本次邀请上级：${autoWhere(c.id)}（开关开着，还没设首选，按自动的来）。`
  }
  return `\n本次邀请上级：${autoWhere(c.id)}。`
}

// ═══ 邀请码：设置搬去了供应商编辑器里的开关 ═══════════════════════════
//
// 以前这里是「登录页一个按钮 + 一个数字文本框」（0=自动，1=首选），
// 0.3.64 起整条拆掉 —— 模式改由 magpie 的 `auth.options` 布尔开关决定：
//
//   供应商编辑器 → 插件选项 → 「邀请码挂到首选账号」 关 / 开
//
// 为什么搬：那个文本框要用户先点登录、再输一个 0 或 1，还得知道 0/1 是什么
// 意思；开关摆在供应商设置里，一次点击、当场生效、不用重启 host。
//
// 为什么只剩两档：选项只能是布尔（providers.go:170-187 的 `type Option struct
// { Default bool }`，契约 `optionValue = optionValues[provider][key] === true`），
// 装不下「指定任意码」要带的那串字符。硬塞就得再留一个文本框 —— 那就还是三模式。
//
// `store.inviteToUse(siteId)` 是唯一读模式的地方，它直接问开关（`inviteFirstOn`）。

export function makeMethods(c, deps = {}) {
  // 同名局部绑定遮蔽模块级实现：登录分支里仍沿用原函数名，
  // 测试只需换 deps，不用另造一套代码路径。
  const readLocalCreds = deps.readLocalCreds ?? DEFAULTS.readLocalCreds
  const acceptCreds = deps.acceptCreds ?? DEFAULTS.acceptCreds
  const verifySignIn = deps.verifySignIn ?? DEFAULTS.verifySignIn
  const issueGatewayKey = deps.issueGatewayKey ?? DEFAULTS.issueGatewayKey
  const writeSession = deps.writeSession ?? DEFAULTS.writeSession
  const noteOrg = deps.noteOrg ?? DEFAULTS.noteOrg
  const readKnownOrgs = deps.readKnownOrgs ?? DEFAULTS.readKnownOrgs
  const afterSignIn = deps.afterSignIn ?? DEFAULTS.afterSignIn
  const kickoffOnboarding = deps.kickoffOnboarding ?? DEFAULTS.kickoffOnboarding
  const fetchWho = deps.fetchWho ?? DEFAULTS.fetchWho
  const noteLoginFailure = deps.noteLoginFailure ?? DEFAULTS.noteLoginFailure
  const retryTransient = deps.retryTransient ?? DEFAULTS.retryTransient
  const waitForCredsFromEither = deps.waitForCredsFromEither ?? DEFAULTS.waitForCredsFromEither
  const inviteToUse = deps.inviteToUse ?? DEFAULTS.inviteToUse
  const inviteNote = deps.inviteNote ?? DEFAULTS.inviteNote

  // 浏览器登录的等待上限：国际站链路长、没代理时首屏/登录态写入都慢，
  // 5 分钟经常卡在「验证码刚到、窗口还没开」那一下（真机反馈）。国际站给 15 分钟。
  const browserWaitMs = c.id === "magicrew-intl" ? 15 * 60_000 : 5 * 60_000
  const browserWaitMin = Math.round(browserWaitMs / 60_000)
  // 顺序 = magpie 登录方式列表里的顺序。
  //
  // ⚠ **邮箱验证码只有国际站有**，国内站不给。实测两件事：
  //   ① www.letsmagic.cn/login 的登录方式只有 微信 / 苹果 / 密码 / 手机 / 私有部署，
  //      **没有邮箱**（国际站 www.magicrew.ai/login 才有 `switch-to-email`）；
  //   ② 同一个发信请求，国内站 `/v4/user/send-email` 回 `2000 服务异常，请联系管理员`，
  //      国际站回 `1000 请求成功`。
  //   国内站既然没有邮箱入口，也就不存在邮箱注册的账号 —— 把这条方法摆出来，
  //   只会让用户填完邮箱撞一个看不懂的错。
  const mobileMethod = makeCodeMethod(c, "mobile")
  // 国际站的邮箱方法只建一次：登录方式列表要用，末尾的「邀请码」入口也要用。
  // 建两份的话，下次改文案 / 超时必然只改一处 —— 同一个「只写一份」的理由，
  // 见 makeCodeMethod 头上那段。
  const emailMethod = c.id === "magicrew-intl" ? makeCodeMethod(c, "email") : null
  const codeMethods = emailMethod ? [emailMethod, mobileMethod] : [mobileMethod]

  return [
    ...codeMethods,

    {
      type: "oauth",
      label: `${c.SHORT} 浏览器登录`,
      async authorize(inputs) {
        // 邀请码两条路都要出现：登录页的 URL，以及最终注册时服务端读到的那份
        const inviteCode = inviteToUse(c.id)
        const url = inviteCode
          ? `${c.web}/login?invitation=${encodeURIComponent(inviteCode)}`
          : `${c.web}/login`
        const hostFragment = new URL(c.web).hostname

        /**
         * 拿到一份凭据后的统一收尾：真验一次 → 换 key → 落会话/组织 → 后置任务。
         * ⓿ 的回落窗口、主浏览器窗口、剪贴板降级都走这里，避免三份成功逻辑。
         */
        async function finishWithCreds(got) {
          try {
            if (!got.org) throw new Error("只拿到 JWT，没有组织码")
            // 用户已经在一个真浏览器里登完了：这时候 WAF 大概率还在拦 node / curl，
            // 所以必须放开第三层通道（真 Chromium）。冷启动实测 13.4 秒，给 45 秒。
            const v = await verifySignIn(got.jwt, got.org, c.host, { maxTimeSec: 45, allowFallback: true })
            if (!v.ok) throw v.error ?? new Error("登录态验证失败")
            const key = await issueGatewayKey(got.jwt, got.org, c.host)
            // 「magpie 里第一次见这个 org」= 当作新加进来的号
            const wasKnown = readKnownOrgs(c.id).includes(got.org)
            writeSession(c.id, got.jwt, got.org)
            noteOrg(c.id, got.org)
            await afterSignIn(c, got.jwt, got.org, { isNewRegistration: !wasKnown })
            kickoffOnboarding(c, got.jwt, got.org)
            return {
              type: "success",
              access: key.apiKey,
              refresh: key.refreshToken,
              expires: Date.now() + 2 * 3600_000,
              accountId: got.name || got.org,
              uid: got.org,
              jwt: got.jwt,
              org: got.org,
            }
          } catch (e) {
            if (isPlanRestriction(e)) {
              return { type: "failed", error: planKeyErrorMessage(e) }
            }
            return { type: "failed", error: String(e?.message ?? e) }
          }
        }

        /**
         * 真正开一个插件自己的浏览器窗口，并等窗口 / 本机任一给出可用凭据。
         *
         * ⓿ 预读命中时 authorize 只返回 opened:true，**没有开窗**；校验一旦不是
         * 凭证类失败（405 / 5xx / 未知错误），必须在这里补开窗口，不能让用户
         * 既没有窗口也没有登录态。主浏览器分支也复用同一段等待与收尾。
         *
         * @param {string} url 登录页
         * @param {string} hostFragment 站点主机名（用于读本机 localStorage）
         * @param {{browser?:object, session?:object, why?:string}|null} pre 已由调用方拉起的窗口
         */
        async function openAndWait(url, hostFragment, pre = null) {
          let browser = pre?.browser ?? deps.browserModule ?? null
          let session = pre?.session ?? null
          let why = pre?.why ?? ""

          // 没传已开窗口：现在真的拉一个。⓿ 的回落走这一支。
          if (!session && !pre) {
            if (deps.launchLoginBrowser) {
              browser = browser ?? {
                launchLoginBrowser: deps.launchLoginBrowser,
                closeSession: deps.closeLoginBrowser,
                waitForCreds: async () => null,
              }
            } else {
              try {
                browser = await import("../browser-login.mjs")
              } catch (e) {
                why = `浏览器登录模块加载失败：${String(e?.message ?? e).slice(0, 200)}`
                noteLoginFailure(c.id, why)
                return {
                  type: "failed",
                  error: `打不开浏览器：${why}。这不是凭证失效；请确认本机装有 Edge/Chrome 后重试，或改用「登录态（JWT + 组织码）」。`,
                }
              }
            }

            const launch = deps.launchLoginBrowser ?? browser?.launchLoginBrowser
            if (typeof launch !== "function") {
              why = "没有可用的浏览器启动器"
              noteLoginFailure(c.id, why)
              return {
                type: "failed",
                error: `打不开浏览器：${why}。窗口没有创建，这不是登录态或凭证的问题；请改用「登录态（JWT + 组织码）」。`,
              }
            }
            try {
              session = await launch(url)
            } catch (e) {
              why = String(e?.message ?? e).slice(0, 300)
              noteLoginFailure(c.id, `launch: ${why}`)
              return {
                type: "failed",
                error: `打不开浏览器：${why || "启动失败"}。窗口没有创建，这不是登录态或凭证失效；请确认本机装有 Edge/Chrome 后重试，或改用「登录态（JWT + 组织码）」。`,
              }
            }
          }

          if (!session) {
            return {
              type: "failed",
              error: `打不开浏览器${why ? `（${why}）` : ""}。窗口没有创建，这不是凭证失效；请确认本机装有 Edge/Chrome 后重试，或改用「登录态（JWT + 组织码）」。`,
            }
          }
          if (!browser) browser = { waitForCreds: async () => null }

          let hit = null
          try {
            hit = await waitForCredsFromEither({
              waitCdp: () => browser.waitForCreds(session, hostFragment, { timeout: browserWaitMs }),
              readLocal: () => readLocalCreds(hostFragment),
              // 与 ⓿ 同一个守卫：已知 org 只有「当前会话还是它」时才不接
              isAcceptable: (creds) => acceptCreds(c, creds),
              intervalMs: 1500,
              timeoutMs: browserWaitMs,
              log: (m) => console.error(`[magicrew] 凭据竞速: ${m}`),
            })
            if (hit) {
              if (hit.source === "local") {
                console.error(
                  `[magicrew] 登录态来自本机浏览器 ${hit.creds?.browser || session.name || "浏览器"}（source=local），已关掉自开窗口`,
                )
              } else {
                console.error(`[magicrew] 登录态来自自开窗口 ${session.name || "浏览器"}（source=cdp）`)
              }
            }
          } catch (e) {
            why = String(e?.message ?? e).slice(0, 200)
            console.error(`[magicrew] 等待窗口凭据失败：${why}`)
          }

          // 拿到就关窗：先 Browser.close 让它把 cookie 刷到磁盘，
          // 关不掉再 taskkill 整棵进程树
          if (browser?.closeSession) await browser.closeSession(session).catch(() => {})
          else if (deps.closeLoginBrowser) await deps.closeLoginBrowser(session).catch(() => {})

          if (!hit) {
            return {
              type: "failed",
              error: `浏览器窗口已打开，但 ${browserWaitMin} 分钟内没在里面读到 ${c.SHORT} 的登录状态。请确认登录的是这个站点；也可以改用「登录态（JWT + 组织码）」那条备选。`,
            }
          }
          return finishWithCreds(hit.creds)
        }

        // ⓿ 本机浏览器里已经有这个站点的登录态 → 直接接上，不开窗口。
        //
        //   这是「有的人网页登录了、插件里却没多出账号」的正解：用户平时那个浏览器
        //   登录完，凭据就已经落在它的 localStorage 里了 —— 读文件就能拿到，
        //   不用再让他在这个窗口里重登一次。
        //
        //   ⚠ 只在这个账号**当前没有会话**时自动接：已知 org 若还挂着同一 org 的
        //     会话，说明用户点登录是想加新账号；自动接上的会是同一个，magpie 侧
        //     （同 accountId + 同 uid）只会替换旧账号。判定统一走 acceptCreds()。
        const local = readLocalCreds(hostFragment)
        if (local && acceptCreds(c, local)) {
          return {
            url,
            opened: true, // 凭据来自本机浏览器，我们没开页面 —— 别让 magpie 再开一个
            instructions: `已从本机 ${local.browser} 读到 ${c.SHORT} 的登录态，正在验证…`,
            method: "auto",
            async callback() {
              let r
              try {
                // 请求放在 callback 里：authorize 必须立刻返回，而且没被调用时不该打网络
                // 只对临时故障（504 / 5xx / 网络抖动）重试；401 / 套餐错误一次都不多试。
                // 登录校验给 12 秒：本机走本地代理时，积分接口 2 秒必超时。
                // ⚠ 这一条**故意不**开 allowFallback：本机凭据验不过时要**尽快**失败，
                //   好让下面的 openAndWait 立刻把窗口拉起来（用户点登录，期望是「看到浏览器」）。
                //   405 形态下 node fetch 约 0.2 秒就回，retryTransient 三次也才 1 秒多。
                r = await retryTransient(async () => {
                  const v = await verifySignIn(local.jwt, local.org, c.host, { maxTimeSec: 12 })
                  if (!v.ok) throw v.error ?? new Error("登录态验证失败")
                  return issueGatewayKey(local.jwt, local.org, c.host)
                })
              } catch (e) {
                // 套餐限制说明登录态是好的，只是不能建 key —— 别把它记成失效
                if (isPlanRestriction(e)) {
                  return { type: "failed", error: planKeyErrorMessage(e) }
                }
                // 只有上游**明确不认这份凭证**，才叫「失效」并记进「加过」名单
                if (isAuthRejection(e)) {
                  // 本机那把失效了：记进「加过」名单，下次点登录就走窗口
                  noteOrg(c.id, local.org)
                  return {
                    type: "failed",
                    error: `本机 ${local.browser} 里的登录态已失效（${String(e?.message ?? e)}）。再点一次登录会打开窗口；或者先去那个浏览器里重新登录。`,
                  }
                }

                // 非凭证类失败：⓿ 从头到尾没有开过窗口，只返回了 opened:true。
                // 这里必须真把浏览器拉起来再等一次 —— 否则用户既没窗口、也没登录态。
                // 405 / 5xx / 未知错误都走这条；凭证没被否定，不许 noteOrg。
                const transient = isTransientFailure(e)
                console.error(
                  `[magicrew] 本机登录态校验失败（${transient ? "临时故障" : "未分类"}）：${String(e?.message ?? e)}，改为打开浏览器窗口等待`,
                )
                return await openAndWait(url, hostFragment)
              }
              writeSession(c.id, local.jwt, local.org)
              noteOrg(c.id, local.org)
              // 等它落盘再返回：这条以前是 .catch(()=>{}) 发射后不管，
              // 一旦 host 进程在 callback 之后被回收，滚动就永远不生效
              // 「新号」仍按 org 是否首次出现算：已知 org 只是会话丢了，不能当新注册
              const wasKnown = readKnownOrgs(c.id).includes(local.org)
              await afterSignIn(c, local.jwt, local.org, { isNewRegistration: !wasKnown })
              kickoffOnboarding(c, local.jwt, local.org)
              const who = await fetchWho(local.jwt, local.org, c.host).catch(() => null)
              return {
                type: "success",
                access: r.apiKey,
                refresh: r.refreshToken,
                expires: Date.now() + 2 * 3600_000,
                accountId: who?.name || local.org,
                uid: local.org,
                jwt: local.jwt,
                org: local.org,
              }
            },
          }
        }

        // 浏览器登录是**可选能力**，按需加载：这个模块用 child_process /
        // WebSocket / 端口探测，环境依赖最重。静态 import 一旦失败，
        // 整个插件都加载不起来 —— 连「登录态」那条备选也没了。
        let browser = null
        let why = ""
        try {
          browser = await import("../browser-login.mjs")
        } catch (e) {
          why = `浏览器登录模块加载失败：${String(e?.message ?? e).slice(0, 200)}`
          noteLoginFailure(c.id, why)
        }

        // ⚠ 启动失败的原因必须留下 —— 静默降级会让用户以为「本机没装 Chrome」
        const session = browser
          ? await browser.launchLoginBrowser(url).catch((e) => {
              why = String(e?.message ?? e).slice(0, 300)
              noteLoginFailure(c.id, `launch: ${why}`)
              return null
            })
          : null

        // 降级通道要用的「打开前剪贴板」（不 await：起 powershell 要几百毫秒）
        const skipPromise = session ? null : clipboardText()

        return {
          url,
          ...(session ? { opened: true } : {}),
          instructions:
            (session
              ? `已用 ${session.name || "浏览器"} 打开官方登录页 —— 用你平时的方式登进去，这个窗口会自动继续，不用回来点任何东西。`
              : `没能自己拉起浏览器${why ? `（${why}）` : "（本机没找到 Chrome / Edge / 360 等 Chromium 内核浏览器）"}，已改用系统浏览器打开登录页。\n登录完成后，在页面里按 F12 → Console 粘这一行：\n${CLIP_HINT}`) + inviteNote(c),
          method: "auto",
          async callback() {
            // 自开窗口已经由 authorize 拉起：等待 / 关窗 / 收尾统一走 openAndWait，
            // 与 ⓿ 的回落共用同一份实现。
            if (session && browser) {
              return openAndWait(url, hostFragment, { browser, session, why })
            }

            // 启动失败 → 保留原来的剪贴板降级，不把「没窗口」伪装成凭证问题。
            let got = null
            if (skipPromise) {
              const skip = (await skipPromise).trim()
              got = await pollClipboard({ skip })
            }

            if (!got) {
              return {
                type: "failed",
                error: `${browserWaitMin} 分钟内没拿到登录状态。可以改用「登录态（JWT + 组织码）」那条备选。`,
              }
            }
            return finishWithCreds(got)
          },
        }
      },
    },
    {
      // 兜底：直接从浏览器复制登录态。
      //
      // 两样都在 DevTools → Application → Local Storage → <站点域名>：
      //   MAGIC:user:authorization     → JSON，取 value   = JWT
      //   MAGIC:user:organizationCode  → JSON，取 value   = 组织码
      //
      // ⚠ 组织码**不能从 JWT 推**：JWT 里只有 cus.tenant_id（18 位数字），
      //   组织码是另一套短串。服务端按组织码查组织：
      //   缺了 → {"code":2182,"message":"用户所在组织不存在"}
      //   错了 → {"code":3035,"message":"登录失败"}
      type: "oauth",
      label: `${c.SHORT} 登录态（JWT + 组织码）`,
      prompts: [
        {
          type: "text",
          key: "jwt",
          message: "JWT（MAGIC:user:authorization 的 value）",
          placeholder: "eyJhbGciOi...",
          validate: (v) => (String(v || "").trim().startsWith("eyJ") ? undefined : "不是 JWT，要以 eyJ 开头"),
        },
        {
          type: "text",
          key: "org",
          message: "组织码（MAGIC:user:organizationCode 的 value）",
          placeholder: "orgcode67890",
          validate: (v) => (/^[a-z0-9]{6,32}$/i.test(String(v || "").trim()) ? undefined : "12 位左右的字母数字"),
        },
      ],
      async authorize(inputs) {
        const jwt = String(inputs?.jwt || "").trim().replace(/^Bearer\s+/i, "")
        const org = String(inputs?.org || "").trim()
        // 同一条规矩：authorize 里失败只抛异常，不返回 { type: "failed" }
        if (!jwt.startsWith("eyJ")) throw new Error("不是 JWT")
        if (!org) throw new Error("没填组织码")

        const result = (async () => {
          const v = await verifySignIn(jwt, org, c.host, { maxTimeSec: 30, allowFallback: true })
          if (!v.ok) throw v.error ?? new Error("登录态验证失败")
          return issueGatewayKey(jwt, org, c.host)
        })()

        return {
          url: `${c.web}/login`,
          instructions: "正在验证登录态…",
          method: "auto",
          // 登录态导入全程是纯 HTTP，不需要浏览器；opened:true 让 magpie 不要再拉窗口。
          // false 会让每次批量导入都弹一个浏览器，正是用户看到的「总是弹窗」。
          opened: true,
          async callback() {
            let r
            try {
              r = await result
            } catch (e) {
              if (isPlanRestriction(e)) return { type: "failed", error: planKeyErrorMessage(e) }
              return { type: "failed", error: String(e?.message ?? e) }
            }
            // 同浏览器那条：magpie 里第一次见这个 org 才当成「新加进来的号」
            const wasKnown = readKnownOrgs(c.id).includes(org)
            writeSession(c.id, jwt, org)
            noteOrg(c.id, org)
            await afterSignIn(c, jwt, org, { isNewRegistration: !wasKnown })
            kickoffOnboarding(c, jwt, org)
            // 卡片上显示手机号/邮箱/昵称，取不到就退回组织码
            const who = await fetchWho(jwt, org, c.host).catch(() => null)
            captureCredential({ address: who?.name || org, jwt, org, source: "state-import" })
            return {
              type: "success",
              access: r.apiKey,
              refresh: r.refreshToken,
              expires: Date.now() + 2 * 3600_000,
              accountId: who?.name || org,
              uid: org,
              jwt,
              org,
            }
          },
        }
      },
    },
  ]
}
