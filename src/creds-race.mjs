// 凭据竞速：自开的 CDP 窗口 与 本机浏览器 localStorage，谁先给出可用登录态就用谁。
//
// ═══ 为什么需要 ═══════════════════════════════════════════════════
//
// magicrew 没有 OAuth 回调通道（见 docs/internals.md 第九节），所以「用户在网页上登好了」
// 这件事只能靠插件自己去看。原来只有一条眼睛：`browser.waitForCreds()` —— 只盯插件自己
// 拉起来的那个窗口。真机反馈的坑：
//
//   那个窗口是一次性 profile（干净的 Edge，没有用户的 Google 登录态）。用户在 magpie
//   界面上点「重新打开」后，链接被**日常那个 Edge** 打开，他在里面登完 —— 我们自己那个
//   窗口里什么都没有，于是永远停在「请在浏览器中完成 麦吉 MagiCrew 登录」。
//
// 凭据其实同时躺在两个地方：窗口里的 localStorage（CDP 可读）和本机浏览器的 leveldb
// （`readLocalCreds()` 直接读文件）。所以两路一起盯，先拿到**可用**那份的算数。
//
// ⚠ 只做等待与竞速，不碰凭据内容、不写文件。

/**
 * 两路并行，取第一份 `isAcceptable()` 为真的凭据。
 *
 * 语义细节（都是踩过的）：
 *   · `waitCdp()` 只会给出**一次**结果（`waitForCreds` 内部自己轮询，解析即结束）；
 *     reject 或给出不可用凭据都只算「这一路结束」，不影响本机那一路继续轮询。
 *   · `readLocal()` 每 `intervalMs` 调一次，上一轮没回来就不叠新一轮
 *     （读 leveldb 要几十毫秒，慢机器更久；叠轮次只会把 IO 压满）。
 *   · 返回前必须清掉定时器：magpie 的登录流程是长驻进程，挂一个 interval 就是泄漏。
 *
 * @param {object} o
 * @param {() => Promise<any>} o.waitCdp 自开窗口那一路
 * @param {() => any | Promise<any>} o.readLocal 本机浏览器那一路（同步函数包一层也行）
 * @param {(creds:any) => boolean} o.isAcceptable 什么才算「可用」（例如不重复接已加过的号）
 * @param {number} [o.intervalMs=1500] 本机那一路的轮询间隔
 * @param {number} o.timeoutMs 两路都没有就等这么久，返回 null
 * @param {(msg:string) => void} [o.log] 诊断日志（默认丢弃）
 * @returns {Promise<{source:"cdp"|"local", creds:any} | null>}
 */
export async function waitForCredsFromEither({
  waitCdp,
  readLocal,
  isAcceptable,
  intervalMs = 1500,
  timeoutMs,
  log = () => {},
}) {
  const accept = typeof isAcceptable === "function" ? isAcceptable : (c) => Boolean(c && c.jwt && c.org)
  const ok = (creds) => {
    try {
      return Boolean(accept(creds))
    } catch (e) {
      // 判定函数自己炸了，不能把整个登录流程带崩 —— 当「这份不可用」处理
      log(`isAcceptable 抛错，按不可用处理: ${String(e?.message ?? e).slice(0, 200)}`)
      return false
    }
  }

  return new Promise((resolve) => {
    let settled = false
    let pollTimer = null
    let deadlineTimer = null

    /** 收尾：清掉两个定时器再 resolve —— 留着事件循环就挂住了 */
    const finish = (value) => {
      if (settled) return
      settled = true
      if (pollTimer) clearTimeout(pollTimer)
      if (deadlineTimer) clearTimeout(deadlineTimer)
      pollTimer = null
      deadlineTimer = null
      resolve(value)
    }

    // ① 超时收口
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      deadlineTimer = setTimeout(() => {
        log(`两路都没拿到可用凭据（${timeoutMs}ms）`)
        finish(null)
      }, timeoutMs)
    } else {
      log(`timeoutMs 非法（${timeoutMs}），不设上限`)
    }

    // ② CDP 一路：只解析一次，成功即结束这一路
    Promise.resolve()
      .then(() => waitCdp())
      .then((creds) => {
        if (settled) return
        if (ok(creds)) finish({ source: "cdp", creds })
        else log("CDP 那一路给出的凭据不可用，继续等本机")
      })
      .catch((e) => {
        // waitCdp reject（窗口被关、CDP 端口没了）不许带崩整体
        if (!settled) log(`CDP 那一路失败: ${String(e?.message ?? e).slice(0, 200)}`)
      })

    // ③ 本机一路：先立刻读一次（点登录时可能**已经**登着了），之后按 intervalMs 轮询
    const tick = async () => {
      if (settled) return
      try {
        const creds = await readLocal()
        if (!settled && ok(creds)) {
          finish({ source: "local", creds })
          return
        }
      } catch (e) {
        // 读文件失败（权限 / leveldb 正在压实）只丢这一轮，下一轮再来
        if (!settled) log(`本机读取失败: ${String(e?.message ?? e).slice(0, 200)}`)
      }
      if (!settled) pollTimer = setTimeout(tick, intervalMs)
    }
    tick()
  })
}
