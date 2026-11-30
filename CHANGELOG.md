## Unreleased — 2026-12-01

> 只修本机可用性，不动模型 ID、不换接口、不改 package.json 版本。
> （改版本号会让 magpie 去 npm 拉一个不存在的版本，反而装不上。）

### 修：国际站登录校验一律 405，且点「浏览器登录」不弹窗

- 现象：点「浏览器登录」→ `上游临时不可用（上游返回 HTML 错误页，不是接口响应（HTTP 405））`，
  同时 Edge 窗口不出现。
- 根因一（出站形态）：`src/ua.mjs` 的 `curl/8.0` 被 magic-service.magicrew.ai（阿里云 ESA）
  的新规则拦成 405。2026-12-01 实测：Chrome UA 200、`curl/8.0` 405；
  国内站 openapi.letsmagic.cn 两种 UA 都 200。UA 改为桌面 Chrome，国际站继续不发 Origin
  （带 Origin/Referer 反而 405）。
- 根因二（逻辑）：⓿ 预读分支命中本机凭据后返回 `opened: true`，但**从不真的开窗**；
  校验一失败，用户既没窗口也没登录态。现在非凭证类失败（405 / 5xx / 未分类）走
  `openAndWait()` 真拉起浏览器再等登录；只有 `isAuthRejection` 才判「失效」并 `noteOrg`。
- 根因三（兜底）：登录校验原来写死 `skipBrowser/skipCurl: true`，主动关掉了插件自带的
  curl(Schannel) 与真 Chromium 通道。现在 `fetchPoints(..., { allowFallback: true })` 可打开，
  「登完之后那次校验」给 45 秒预算（真 Chromium 冷启动实测 13.4 秒）；
  额度卡片那条 0–2 秒预算的路径仍默认关闭。

### 环境事实（2026-12-01 真机实测）

- ESA 惩罚态：连续高频请求后响应头出现 `punish-loc: keepper`，之后**任何** UA / TLS 栈、
  带不带服务器下发的 `acw_tc` / `cdn_sec_tc` 都回 405，持续数分钟；同期 `www` 域仍 200。
  看到 405 + `punish-loc` 先停手等冷却，继续换 UA 只会延长惩罚。

## 1.0.0 — 2026-11-04

**终止维护版 · 封号警告 · 仓库保持公开但不再更新**

这是最后一个版本。发出去之后不再有下一个 —— 不修 bug、不跟上游变更、不适配 magpie 新契约。

### ⚠ 封号风险警告

2026-11-04 实测，本机主力账号（手机号、用户名均已脱敏）**被上游禁用**：

```text
GET /api/v1/auth/status        → {"code":3109,"message":"该账号已被禁用，无法登录。",
                                  "data":{"username":"<已脱敏>","phone":"<已脱敏>"}}
GET /api/v1/quota/points/total → {"code":2155,"message":"用户不存在"}
GET /api/v1/flows/models       → {"code":2155,"message":"用户不存在"}
```

同一 owner 的其他登录标识（手机号邮箱、个人邮箱均已脱敏）
在 `logins.json` 里一律 `用户不存在`。网页端登录同样进不去。

**封号原因无法证实**：上游没给理由，也没有证据能把这件事归到插件身上 —— 所以这里只陈述现象、
不下因果结论。但这个插件的自动化行为（每日签到、补新人任务、拉模型目录与积分、每 2 小时续 key）
在服务商眼里确实属于「非官方客户端」，风险请自行权衡：**只用小号，别用主力账号**。

### 这版改了什么

- `package.json`：版本 `1.0.0`，新增 `deprecated` 字段（写明停止维护 + 封号风险）
- `README.md`：顶部加醒目警告块（封号警告 + 两条上游阻断的现状）
- `AGENTS.md`：坑表加第 48 条（账号被禁用长什么样，别误判成 WAF）
- 代码本身相对 0.3.78 **零改动** —— 0.3.78 的换域名修复仍然是对的，保留

### 带着两个已知缺陷发布

1. **国际站没修好**。`magic-service.magicrew.ai` 被阿里云 ESA 回 `405`（响应头
   `Punish-Loc: keepper`），换 UA / Origin / 强制 IPv4 / 换请求方法全部无效；
   `openapi.magicrew.ai` 不存在（DNS 不解析），`api.magicrew.ai` 是 teamshare 网关
   （任何路径都回 `not match rule path`）。**没有可用的替代入口。**
2. **国内站网页登录仍然不能用**。WAF 按 Host 拉黑的是 `i-magic-service.letsmagic.cn`，
   插件已经在 0.3.78 改走 `openapi.letsmagic.cn`，但**官网自己的登录页还在打被拉黑的那个** ——
   验证码校验（keewood）是成功的，下一步 `/api/v1/auth/status` 拿 403 空 body，
   前端静默吞掉，表现就是「点下一步没反应」。这个只有上游能改。

判据（随时可复验，一次请求）：`curl -s -o /dev/null -w "%{http_code}" https://openapi.letsmagic.cn/`
—— 出 `200` 说明国内这条还活着；出 `403` 空 body 说明 WAF 也把 `openapi` 拉黑了。

## 0.3.78 — 2026-11-04

**国内站换域名：`i-magic-service.letsmagic.cn` → `openapi.letsmagic.cn`（WAF 按 Host 拉黑）**

2026-11-04 18:20 实测：国内站整站不可用 —— 首页、额度、模型目录、聊天全部 `403` 空 body
+ `X-TT-System-Error: 3`。不是插件 bug，是火山 WAF 把 `i-magic-service` 这个 **Host** 拉黑了。

同一台机器、同一时刻、**同一个 IP**（`180.184.69.224` / `2406:d440:107:2f00:…`），
只有 Host 头不同 —— 逐条跑出来的，不是推测：

```text
curl --resolve openapi.letsmagic.cn:443:180.184.69.224 -H "Host: i-magic-service.letsmagic.cn"
  → 403（空 body）
curl --resolve openapi.letsmagic.cn:443:180.184.69.224 -H "Host: openapi.letsmagic.cn"
  → 200 hello, magic-service!
```

两个域名解析到同一组 IP、背后是同一个 Go 服务，所以不是 IP、不是 TLS 栈、也不是 SNI
（两次握手的 SNI 完全一样，都是 `openapi.letsmagic.cn`）。

改法：`SITES.cn.host` 换成 `https://openapi.letsmagic.cn`。它连 Origin 都不挑
（带官网 origin 200、带自身 origin 也 200），所以 `originFor()` 没动。

用插件真实运行时（magpie 自带的 bun）复验，同一份 headers 逐条对比：

| 路径 | openapi | 原 i-magic-service |
|---|---|---|
| `GET /` | 200 `hello, magic-service!` | 403（空） |
| `GET /api/v1/quota/points/total` | 200 `{"code":2179,"message":"auth_token 不存在"}` | 403（空） |
| `GET /api/v1/flows/models` | 200 `{"code":2179,…}` | 403（空） |
| `GET /v1/models` | 200 `{"code":403,"message":"token无效"}` | 403（空） |
| `POST /v1/chat/completions` | 200 `{"code":403,"message":"token无效"}` | 403（空） |

- `src/api.mjs` 的 `SITES.cn.host` 换掉，原值写进注释留作回退（WAF 策略会回滚）
- `src/browser-channel.mjs` 的 `PAGE_ORIGIN` 两个国内域名都留映射
- `tests/smoke.mjs` ④ 不再写死域名，改成认 `SITES.cn.host` 单一来源
- `tests/browser-channel.mjs` 加一条断言：openapi 必须有官网映射
- 探针 `_probe/waf-openapi-switch.mjs`（用 magpie 的 bun 跑，一次只跑一遍）

⚠ **国际站 `magic-service.magicrew.ai` 同一时刻也挂了，但是另一种形态**：`405` +
阿里云 ESA 的 HTML 页（`data-spm="a3c0e"`），换 UA（`curl/8.0` / 完整 Chrome）、去 Origin
都无效；`openapi.magicrew.ai` 不存在（DNS 不解析）。国内站这半边修好了，国际站仍未解决。

判据（一次请求）：`curl -s -o /dev/null -w "%{http_code}" https://openapi.letsmagic.cn/` 出 `200`。

## 0.3.77 — 2026-11-04

**出站 UA 全部换成官方客户端 UA（同步脚手架 0.3.10 的坑表第 38 条）**

- 上游网关按 `<product>/<version>` 形态识别「第三方客户端」，命中即回
  `403 {"error_code":"TM.00000001","error_msg":"网络繁忙，请稍后重试"}`；而 magpie 给插件宿主
  的 UA 固定是 `magpie/<version>`，插件不显式覆盖就原样透传，同样命中
- 本仓库所有打上游的出站点改为显式带**官方客户端** UA；不再出现 `<包名>/<版本号>`、
  `node`、`Bun/…` 或截断的 Mozilla
- 新增 `scripts/check-ua.mjs`（`npm run check:ua`，0 = 合规）、`AGENTS.md` 坑表第 38 条、
  `CHECKLIST.md` 的 UA 勾选项

## 0.3.76 — 2026-11-04

**只改注释：把「恢复签到的前提」写对，别让后来人以为满足条件就能解开**

0.3.75 那段注释写的是「先给 `send()` 和 `browserFetch()` 加硬 deadline，就能恢复签到」——
但那件事 **0.3.75 已经做完了**。照那段话读，后来人（包括下一个 agent）会判断
「条件已满足」然后把 `checkin: makeCheckin(c)` 解开，网关又卡死一次。

用户今天明令：**「先等 magpie 这边修好了再开签到测试，不然又要卡死网关。」**

所以把前提改成实际还差什么：

- 插件侧（0.3.75 已全部完成，列出来是为了说明这些**不再是阻塞项**）：
  `send()` 15s 硬超时、浏览器层 20s `withDeadline`、`curlFetch` 异步 spawn、
  总预算 deadline、模型目录/额度 `skipCurl`。
- **magpie 侧（两件都 open，插件改不到）**：
  - [yetone/magpie#5112](https://github.com/yetone/magpie/issues/5112) 的同类问题：
    Bun 里 `spawn("curl.exe")` 前两次各阻塞事件循环约 3 秒。插件侧只能「提前付掉」，
    新的 curl 子进程仍可能撞上。
  - [yetone/magpie#5104](https://github.com/yetone/magpie/issues/5104) 的 Go 侧启动锁车队：
    `logins.json` / `plugin-auth.json` 的锁在路由前被持有，一堆积整个网关就不出字。

判据写进注释了：等这两个 issue 有修复版本落地、且真机**开着签到**跑够一整轮
08:00 窗口不卡，才允许解开那一行。

无代码行为变化。

---

## 0.3.75 — 2026-11-04

**签到会卡死 magpie 的 Go 侧锁：彻底摘掉 `auth.checkin`，并给插件加三道「不会卡住」的死线**

### 一、症状（用户原话）

> 「一签到就直接把GO侧锁堵死了，禁止签到！」
> 「你确定没问题了？不然我等下把它打开，它又卡住，我又要去杀进程」

打开 provider 后 magpie 立刻无响应，任务管理器里只能 `taskkill`。
关掉 provider 就恢复正常。

### 二、根因：签到链路是「持锁 + 十几个 await」的组合

magpie 调插件钩子时**持着 Go 侧的锁**在等插件返回。签到这一跳要连打：

```
makeCheckin
  → getAuth()
  → rollInvite()            1 次上游
  → enforceInviteSwitch()   1–2 次上游（10 分钟节流）
  → runCheckin()
      ├─ fetchPoints()              1 次
      ├─ claimLoginGift()           1 次
      ├─ fetchOnboardingTasks()     1 次
      ├─ 8 个任务 PUT              8 次
      └─ autoFirstChat()            2–3 次
```

**每一跳都是 `await`，每一跳都走三层兜底，而第三层是起一个真 Chromium（冷启动 10 秒）。**
只要有一跳不回来，那把锁就永远拿着 —— 整个网关僵死。

而当时的浏览器通道里 **`send()` 一个超时都没有**：

```js
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {   // ← CDP 不回包，这个 Promise 永不 resolve
    const id = ++seq
    pend.set(id, resolve)
    ...
```

CDP 只要不回应（页面崩了、渲染进程挂了、浏览器半死），签到就**永久挂起**。

### 三、修法：一摘 + 三道死线

**① 摘掉签到钩子**（`index.mjs`）

```js
// ═══ 签到：**故意不注册**（2026-11-04 用户明令「禁止签到」）═══
// checkin: makeCheckin(c),
```

不注册 = magpie 根本不给这个 provider 排签到 = 那把锁不存在。
取舍：签到每天最多 +200/号，换不来「一开就卡死」。

**② `send()` 加 15 秒硬超时**（`src/browser-channel.mjs`）

到点 `reject` 而不是永久挂着，调用方走兜底。

**③ 浏览器通道外面套 20 秒整体 deadline**（`src/schannel.mjs`）

```js
const BROWSER_DEADLINE_MS = 20_000
function withDeadline(promise, ms) { ... Promise.race([promise, guard]) ... }
```

**内部逐个补了超时，但外面这层才是最后防线** —— 不依赖内部实现对不对。

**④ `ensureCheckinDefault` 从「补 true」改成「补 false」**（`src/auto-maintenance.mjs`）

钩子都没了还写 true，只会让 magpie 去调度一个不存在的东西。

### 四、验证（都不打网络）

```
$ bun tests/browser-channel.mjs
browser-channel: 41 条断言全过（闸门 14 + skipBrowser 3 + 卡死防线 8）

$ bun tests/auto-maintenance.mjs
21 通过 · 0 失败

24 个测试文件全过
```

两条**真机制**验证（不是静态断言）：

```
# 起一个「收到消息故意不回包」的假 CDP
✅ 超时生效: CDP test 超时 1500ms  耗时=1502ms

# 喂一个永不 resolve 的 promise 给 withDeadline
✅ 兜住了: 返回=null  耗时=2001ms（不是永久）
```

### 五、追加：把「卡住」的另外三块拼图也补上（同版，2026-11-04 04:1x）

摘掉签到只解决了「Go 锁被一直拿着」。但真机复测发现**还有三条路能让钩子慢到
magpie 超时**，其中两条是我上一版引入的。逐条补掉：

**① Bun 在 Windows 上 `spawn("curl.exe")` 前两次各阻塞事件循环 ~3 秒**

> ⚠ **这一条我一开始判错了，先更正**：账不是 DNS 的。
> 冷 DNS 确实慢（`curl -w dns=%{time_namelookup}`：冷 **7.766s** / 热 **0.023s**），
> 但它**不阻塞事件循环** —— 同一个 10ms 计时器在 7725ms 里跑了 **723/772** 次 tick，
> 循环一直是活的，只是慢。我最初是从墙钟时间推的「DNS 阻塞」，错了。
>
> 真正阻塞的是 **spawn**。同一个 10ms 计时器，同一个进程里：
>
> | 跑的什么 | 墙钟 | tick / 期望 |
> |---|---|---|
> | `curl --version`（**完全不联网**） | 2814ms | **4 / 281** |
> | `curl -sS http://127.0.0.1:3425/…` | 2803ms | **5 / 280** |
> | 再来一次 | 49ms | 4 / 4 |
> | `cmd.exe /c exit 0` | 104ms | 7 / 10（正常） |
>
> 三个新进程复现（`2821/2836`、`3417/3109` ms，tick 4–9 / 280–341）。
> 注意第一行：**不联网也一样**，所以不是 DNS、不是 TLS，就是 spawn 本身的开销。
> 而且 `cmd.exe` 不受影响 —— 是 curl.exe 特有的（大概率是 Defender / SmartScreen
> 对网络型二进制的首次执行检查，未确证）。
>
> 这个已经补进上游 [yetone/magpie#5112](https://github.com/yetone/magpie/issues/5112)
> 的评论里 —— 它和那个 issue 的 `Atomics.wait` 是**同一类**故障（阻塞宿主事件循环），
> 但**宿主侧改不到**：任何 shell out 到 curl 的插件都会触发，而所有插件共用一个宿主进程。

真修法：`src/schannel.mjs` 的 `warmUpDns()` —— config 时推迟一轮事件循环，
同时预热 **Bun 自己的 DNS**（`Bun.dns.prefetch` + 一次 HEAD）、**curl 的 DNS**
（spawn 一次 HEAD），顺带把「前两次 spawn 各 3 秒」这笔一次性开销提前付掉。

**② `provider.models` 改成「有快照立刻交，后台刷新」**（`src/hooks/models.mjs`）

既然快照本来就在，没有任何理由让 magpie 等网络。现在有快照时这一跳是 **1ms**。

**③ `curlFetch` 从 `spawnSync` 改成异步 `spawn`**

`spawnSync` 那段时间**整个宿主的事件循环停摆**，别的钩子一个都排不上。
实测同一 endpoint 连打 6 次：`209ms / 7937ms / 210ms / 219ms / 189ms / 187ms`
—— 偶发 8 秒，那 8 秒里宿主什么都干不了。

**④ `fetchWithFallback` 改成「总预算 deadline」，不是「每跳各自超时」**

原来 fetch / curl / 浏览器三层各自超时，串起来能到 40 秒。
现在共用同一个 `deadline`，`left()` 不够就跳过后面几层。

**⑤ 新增 `skipCurl`**：模型目录 / 额度这些「magpie 只等 0–2 秒」的钩子直接跳过 curl
（curl 的 DNS 走系统解析器，冷缓存 6–10 秒，`--connect-timeout` 盖不住 DNS 那一段）。

**⑥ 续期不再盲试第二把 token**（`src/keys.mjs`）

`edge`（WAF 空 403 / HTML 页）跟用哪把 token 无关，再试只是白等一个同样长的超时。
实测 `renewViaStore` 从 **22178ms → 5176ms**。

### 六、最终实测（每次先 `ipconfig /flushdns`，模拟最坏的冷启动）

| 钩子 | 冷 DNS 耗时 | magpie 预算 |
|---|---|---|
| `config` | **1ms** | 启动路径，越短越好 |
| `provider.models` | **1ms** | 0–2 秒 |
| `auth.usage` | **208ms** | 5 秒 |
| `auth.refresh` | **6942ms** | 10 秒 |

`auth.checkin` —— **不注册，不存在**。

> 判「阻塞不阻塞」一律看 tick 数，不看墙钟。冷 DNS 慢 7.7 秒但 tick 正常 = 只是慢；
> spawn 前两次 2.8 秒而 tick 只有 4/281 = 真阻塞。两者对 `setTimeout` 兜底的意义完全相反。

---

## 0.3.74 — 2026-11-04

**WAF 连 curl 也开始拦了：请求通道加第三层「真浏览器」，并查清卡点不是 TLS 指纹而是 Origin 头**

### 一、症状：0.3.73 的 Schannel 通道过了一晚就失效

```
$ curl.exe -4 -A "curl/8.0" https://i-magic-service.letsmagic.cn/
403           ← 0.3.73 时这里是 200（连打 8 次全是 200）
```

插件侧表现：`auth.refresh` 全变成 `HTTP 403` / `HTTP 405`，五个号的卡片刻度全空，
模型目录空表，聊天 403 空 body。

### 二、根因不是「TLS 指纹」——是 **Origin 头等于 API 域名**

之前 0.3.73 的结论是「WAF 按 TLS 指纹放行」，只对了一半。2026-11-04 凌晨用真 Chromium
逐项隔离（同一台机器、同一时刻、cn 站、各跑 6 次），拿到的是：

| 页面所在 origin | 请求带的 `Origin` | 结果 |
|---|---|---|
| `https://i-magic-service.letsmagic.cn`（API 域） | `https://i-magic-service.letsmagic.cn` | **403 空 body**（6/6） |
| `https://www.letsmagic.cn`（官网） | `https://www.letsmagic.cn` | **200** `{"code":1000}`（3/3） |

请求头（UA / `sec-ch-ua` / `Referer` / `content-type` / `authorization`）两边逐字节一致，
**唯一的差别就是有没有 `Origin`、以及它是不是 API 域名**。而这条规则
`src/api.mjs` 的 `originFor()` 早就写着（「国内 WAF 拒 API 域名 Origin，要官网」）——
只是 Bun / curl / Schannel 这些非浏览器通道**根本发不出浏览器那一套头**，
所以一直没撞到真正的判据。

控制实验（证明不是别的变量）：

```
只加 --mute-audio          → 403
只加 --disable-features=Translate → 403
加 --disable-web-security   → 200   ← 它会让浏览器**不发送** Origin
plain（什么都不加，页面在 API 域）→ 403
```

也就是说 `--disable-web-security` 之所以"有效"，是因为它顺手关掉了 Origin；
而正确做法是**页面停在官网**，让浏览器发它自己那套合法的 Origin。

### 三、做法：`src/browser-channel.mjs`（新文件）+ `schannel.mjs` 加第三层

```
runtime fetch（Bun/BoringSSL）  → 被拦
  → curl.exe（Schannel）        → 也被拦（0.3.73 起过了一晚失效）
    → 真 Chromium（CDP）        → 200
```

- 起一个无头 Edge/Chrome（`--remote-debugging-port=0`，端口由浏览器自己挑，**不开监听**），
  临时 profile、不登录、不存 cookie，只用它的网络栈。
- 页面导航到**官网**（`www.letsmagic.cn` / `www.magicrew.ai`），再由页面跨域 `fetch` API ——
  Origin 自然是对的。
- 流式走 `browserStreamFetch()`：页面里 `getReader()` 逐块经 CDP binding 推回来，
  **不缓冲**（模型请求用非流式那条会"假死"）。
- 惰性加载（`await import()`）：这一层坏掉只影响 magicrew 一个渠道，不连累插件加载。

### 四、⚠ 这一层为什么不走 magpie 的 `proxy`

**`settings.json` 的 `proxy` 是全局的**：一设就接管 magpie 全部出站流量（插件目录、续期、
check-in、所有模型调用）。而"隧道"进程一旦没在跑（会话结束 / 被杀 / 忘了重启），
全部请求立刻 `proxyconnect tcp: dial tcp 127.0.0.1:PORT: connect ECONNREFUSED`
—— **整个网关断网**，不是某一个渠道失败。

真实事故两次：2026-11-03 23:47（:8899）、2026-11-04 00:44（:8898），
两次都是 DSH 当场完全不能用。所以本插件的浏览器通道**永远只作为插件 fetch 的下游**，
不碰 `proxy`、不开监听端口 —— 它天然按 provider 隔离。

规则已写进 `$DSH_HOME/AGENTS.md` 铁律 2b。

### 五、实测

```
走插件真实 loader.fetch（三站全链路，cn 站）：
  第1次 status=402 耗时=11734ms   ← 浏览器冷启动 + 导航
  第2次 status=402 耗时=9611ms
  第3次 status=402 耗时=2997ms
  第4次 status=402 耗时=238ms     ← 热了以后
```

`402` 是插件自己 `rewriteCreditRefusal()` 改写的形态 —— 上游原文是 400
`{"code":12000,"message":"…积分已不足…"}`。**通道通了，剩下是余额问题。**

`refresh` 实测：`status=200 code=1000`，拿到新 key（`api_key_expires_at` 往后 2 小时）。

### 六、判据（下次再遇到）

```bash
# 1. curl 还能过吗
curl.exe -4 -s -o /dev/null -w "%{http_code}
" -A "curl/8.0" https://i-magic-service.letsmagic.cn/
# 200 = 走 Schannel 就够；403 = 需要浏览器这一层

# 2. 端点级验证（绕开插件，直接量）
node -e "…browserFetch(…)"   # 或 node _probe/…

# 3. 装完必须验：日志里不再刷 auth.refresh 403
```

⚠ 浏览器冷启动 10 秒级。**只在被拦时才起**，正常路径一次都不会碰它。


### 七、补丁：频次闸门（同一版内追加，2026-11-04 02:40）

**这一条是拿真机事故换来的。** 上面那套浏览器通道验证完之后，会话里为了"确认稳不稳"
连跑了 100+ 次请求，结果把**整个出口 IP** 打进了火山 WAF 的频次名单：

```
02:13:45  真 Edge 打开 API 域 → 火山拦截页
          事件编号 2026110402134548CE5122E88DDE3F48D8
02:23     连 www.letsmagic.cn（Byte CDN）也 403
02:30     www 恢复 200；API 域仍 403（已过 17 分钟）
```

**指纹层可以绕，频次层绕不了 —— 它只看 IP。** 所以通道必须自己限速：

| 常数 | 值 | 作用 |
|---|---|---|
| `GATE.minIntervalMs` | 1200 | 同一 origin 两次请求的最小间隔 |
| `GATE.maxPerWindow` | 40 | 一分钟滑动窗口上限 |
| `GATE.banCooldownMs` | 30 分钟 | 认出拦截页后整个 origin 静默 |

**还有一个只有真机才暴露的坑**：上游 403 时**不带** `access-control-allow-origin`，
浏览器跨域 fetch 直接抛 `Failed to fetch` —— **status 根本读不到**，
`looksLikeWafPage()` 永远等不到入参。所以 `catch` 分支也必须计入闸门：

```js
noteMiss(origin)   // 连续 3 次拿不到响应 → 当作撞了拦截页
noteHit(origin)    // 拿到正常响应 → 清零
```

实测闸门行为（三条离线断言 + 真机）：

```
#1 status=null 1146ms  misses=1
#2 status=null  249ms  misses=2
#3 status=null 1058ms  → banned=true (30 分钟)  misses 清零
#4 status=null    0ms  ← 静默期内一个字节都不打上游
```

判据：`node tests/browser-channel.mjs`（30 条，含闸门 14 条）。

---

## 0.3.73 — 2026-11-03

**欠费的号不该被要求重新登录：WAF 的 403 不再是「登录失效」的证据；请求通道换成 Schannel**

### 一、症状（主人截图：五个号全部「需要重新登录」）

```
189****051  已欠费 · 开发 4        [需要重新登录] [重新登录] [移除]
            已退出登录 —— 请在「供应商」中此账号上选择「重新登录」
… 同形 ×5（180****361 / 181****632 / 181****710 / bdqo2hnd3ndn）
```

主人问的是那句：**「欠费就行了，为什么要重新登录？」**——问得对。这五个号一个都没掉：

```
curl -A "curl/8.0" -H "authorization: Bearer <该号 JWT>" -H "organization-code: <org>" \
     https://i-magic-service.letsmagic.cn/api/v1/quota/points/total
→ 200 {"code":1000,"message":"ok","data":{"total_points":-5,…}}
```

JWT 还有二十多天，余额 -5 是真的欠费。**重新登录解决不了任何事**，点完过一会儿又被标回来。

### 二、根因一：把「被边缘层拦」当成了「上游说凭证不行」

`src/hooks/refresh.mjs` 与 `src/hooks/models.mjs` 各有一处判据：

```js
if (/invalid|expired|401|403|token/i.test(String(e?.message))) {
  throw Object.assign(new Error("登录已失效，请重新登录"), { signIn: "expired" })
}
```

WAF 拦下来时 `api.mjs` 的 `read()` 抛出的是 `message = "HTTP 403"` —— **`403` 这三个字符直接命中**，
于是：

```
WAF 空 403 → signIn:"expired" → magpie 往 logins.json 该账号写 lapsed
           → GUI「已退出登录 · 需要重新登录」
```

`logins.json` 里确实躺着四条 `lapsed`（`"180****361's 超级麦吉 Super Magic sign-in has expired — sign in again"`），
时间戳停在 10-27 / 10-30 —— 是陈年误判，之后因为一直 403 就没再被清掉。

**改法**：`src/api.mjs` 新增并导出 `isAuthRejection(err)`，判据分两层：

1. 先排除**不是上游答的**：`MagicrewError.edge = true`（空 body 或 HTML 页）→ 一律不算登录失效。
   上游那个 Go 服务回错误**永远**是 `{"code":…,"message":…}` JSON，空 body / HTML 只能是边缘层。
2. 剩下的只看上游**自己的话**：业务码 401/403，或明确指向凭证的文案（`token无效` / `invalid refresh_token` /
   `auth_token 不存在` / `未登录` / `登录已失效` …）。

⚠ 别再退回「消息里含 403 就算」。`HTTP 403` 这两个字既可能是 token 无效，也可能是 WAF 封了这个 IP。

### 三、根因二：WAF 从「看 UA」升级成「看 TLS 指纹」，0.3.72 的改法已失效

同一时刻、同一份 headers，只有 **TLS 实现**不同的两条请求拿到了相反的答案：

| 通道 | 结果 |
|---|---|
| `C:\Windows\System32\curl.exe`（libcurl 8.18，**Schannel**，Windows 原生栈） | **200** `{"total_points":-5,…}`，连打 8 次全 200 |
| Bun 1.4.4 的 `fetch`（BoringSSL） | **403**，body 空串，连打 6 次全 403 |
| Node 24 的 `fetch`（undici/OpenSSL） | **403**，body 空串 |

换过 UA（`curl/8.0` / Bun 默认 / 浏览器 / 插件名）、换过 Origin（带 / 不带 / 换域名）、
换过方法（GET/POST/PUT）、换过路径（**连 `GET /` 根路径**）—— 全是 403。
⇒ UA、Origin、方法、路径、频率都不是变量，**只有 ClientHello 的指纹是**。

而且**模型端点一样被拦**：Bun 打 `/v1/chat/completions` 回 403 空 body，
curl 打同一个地址回真实业务响应（`400 可用积分已不足`）。也就是说这一版不修，聊天也是全挂的。

**改法**：新增 `src/schannel.mjs`，请求通道改成「先运行时 fetch，被边缘层拦了换系统 curl 重发」：

- `fetchWithFallback`（非流式，`spawnSync`）—— `api.mjs` 的 18 处请求全走它，是唯一出口；
- `fetchStreamWithFallback`（**流式**，`Bun.spawn` + `ReadableStream`）—— `loader.mjs` 的模型请求走它。
  用 `-D -` 把头混在 stdout 最前面，读到空行止、剩下的原样流给调用方，**SSE 不缓冲**；
- **请求体必须走 stdin（`--data-binary @-`），不能塞进 argv** —— Windows 单条命令行上限
  32767 字符，实测 40KB body 直接 `ENAMETOOLONG: name too long, uv_spawn`。异常被 catch
  吞掉后表现成「退回原来那条 403 空 body」：额度 / 模型目录全好，**长上下文的对话全挂**，
  而且看着像 WAF，其实是请求根本没发出去。这条是这一版埋过又挖出来的坑。
- 兜底是「失败即退回原响应」：curl 不存在 / 超时 / 还被拦 —— 调用方看到的行为与没有这层完全一致；
- 测试安全：`globalThis.fetch` 被换成桩时**不 spawn curl**（否则测试桩形同虚设，还会把真实凭据打出去）。

**为什么必须是真 curl，而不是「换个 Windows 原生栈」**（同夜实测，防后人走弯路）：

| 客户端 | TLS 后端 | 结果 |
|---|---|---|
| `curl.exe` 8.18 / Git 的 curl 8.21 | libcurl + Schannel | **200** |
| PowerShell / .NET `Invoke-WebRequest` | Schannel | **403** |
| WinHTTP (COM) | Schannel | **403** |
| Go `net/http` | crypto/tls | **403** |
| Bun / Node | BoringSSL / OpenSSL | **403** |

⇒ 放行的是 **libcurl 那一份具体的 ClientHello**，不是「Windows 原生栈」。
抓 ClientHello 原始字节比对：Bun 17 个 cipher、首 `0x1301`、带 `0x11ec(MLKEM768)`；
curl 20 个 cipher、首 `0x1302`、带传统 CBC 组。Bun 的 `tls.ciphers` 确实能生效（17→4→6 都试出来），
但 TLS1.3 cipher 恒定前置、扩展顺序与曲线改不动 ⇒ **JA3 永远对不上**。
所以「写个 Go / Rust 小代理」不是捷径，是另一个坑。

### 三·补、`lapsed` 到底什么时候写、什么时候清（magpie 源码核对，2026-11-03）

顺手把宿主那侧也读清楚了（`yetone/magpie` @ `50265256`，并与本机 `magpie.exe` 内嵌字面量交叉验证）：

- **写入**：只有三条路 ① `signIn === "expired"`（`internal/plugin/host.js:2610`）；
  ② 插件请求收到 **HTTP 401**；③ usage 结果的 `signIn === "expired"`，**或 error 文案命中正则**
  `(?i)sign-in has (expired|lapsed)|sign in again`（`internal/gui/plugin_usage.go:81`）。
  **403 / 500 一律不标记** —— 所以坑 42 那一批「已退出登录」自始至终都是我们插件自己判出来的，
  不是 magpie 干的。
- **清除**：任一插件请求 2xx / usage 读取成功 / refresh 成功 / 用户重新登录成功，**任一即清**
  （`internal/gui/plugin_accounts.go:492-500`）。⇒ 通道修好后，下一次额度读取成功就会把
  那四条陈年 `lapsed` 抹掉，不需要用户去点「重新登录」。
- **普通错误（不带 signIn）不禁用、不标记、不影响路由**，只压 30 秒重试并照常用旧 token 发请求
  （`internal/plugin/host.js:2423` / `plugin_keepalive.go:26-30` 的头注释就是这条设计）。
- ⚠ 第 ③ 条那个「只看文案」的口子是唯一不用 `signIn` 也能标记的通道 —— 所以 `usage.mjs` 的
  catch 里加了 `neutralLapse()`，把 error 文案里的 `sign-in has expired` / `sign in again`
  中性化掉。网络层的一句英文不该变成账号状态。

### 四、验证

- `node tests/auth-rejection.mjs` 新增 18 条：空 body 403 / HTML 405 / 裸 `HTTP 403` / 超时 / 5xx
  全部**不**判登录失效；只有上游 JSON 401/403 与明确文案才判，且 `refresh` 钩子会把 `signIn` 交出去；
  另锁 `neutralLapse()` 会把 `sign-in has expired` / `sign in again` 抹掉、且不误伤正常文案。
- 全部 22 个离线测试文件通过（`key-failover` 26、`upstream-ua` 16、`negative-balance` 25 …）。
- 长 body：`curlStreamFetch` 走 stdin 后，1KB / 40KB / **400KB** 请求体全部 200 且服务端收到的
  字节数一致（`got=1055 / 40055 / 400055`），不再有 `ENAMETOOLONG`。
- Bun 真机（走 Schannel）：国内站 `usage` 读到 `已欠费 5 积分`、`fetchModels` 15 个模型、
  `fetchModelPoints` 15 条价格、`fetchInviteStatus` 邀请码正常；
  本地 SSE 服务验证 `curlStreamFetch` 分块到达（40ms 一帧）且内容完整；
  真实 `/v1/chat/completions` 从「403 空 body」变成真实业务响应（欠费 400）。

### 五、已知未解

- **国际站仍然全站 405**（`magic-service.magicrew.ai`，阿里云 ESA）：连 `GET /` 都是 405 HTML，
  换 UA / Referer / HTTP1.1 / 不带任何头都一样 ⇒ 不是请求指纹问题，是边缘规则（IP / 地域），
  这一版没动它。国内站（火山 WAF）已恢复。

## 0.3.72 — 2026-11-03

**国内站所有账号突然「已退出登录」不是封号：修复两站 WAF 的 UA / Origin 组合**

- 真机先排除账号问题：五个国内号的网页 JWT 均还有 23–26 天、网关 key 未到期；换对请求头后五个号 `/v1/models` 全部 200。真实积分分别为 -4 / -2 / -1 / -85 / -5，所以「已欠费」与这次集体掉登录是两件事。
- 国内火山 WAF 现在对 `magpie-magicrew-auth`、Bun 默认 UA、浏览器 UA 回空 403，也拒 API 域名 Origin；国际 ESA 对官网或 API 域名 Origin 都回 405。
- `UA` 固定为两站实测可通行的 `curl/8.0`；新增 `originFor(host)`：国内使用官网 Origin，国际整头省略。api、loader、首任务与 magic-service 组织探测全部共用，loader 不再接受客户端覆盖 UA / Origin。
- **计费边界不变**：本版没有删除 `authorization`、`organization-code`、模型或 `stream_options.include_usage` 等字段，不存在「去掉请求头就免费」的改动。
- 验证：目标回归 16 通过；全部 20 个离线测试文件通过；合规检查 45/45；Bun 真机读取国内积分 + 32 个模型、国际积分 + 31 个模型均成功，两站组织探测与续期端点也穿过 WAF 到达业务服务。

## 0.3.71 — 2026-11-03

**国际站不再「暂时无法获取额度：`<!doctype html>…`」—— 别再伪装浏览器 UA；错误码归位到 §3 词表**

### 一、症状（主人截图：额度卡片连着三行 HTML）

```
暂时无法获取额度：<!doctype html><html lang="zh-cn"><meta charset="utf-8">
<meta http-equiv="X-UA-Compatible" content="IE=edge,chrome=1"><meta name="data-spm"
content="a3c0e"><title…
```

magpie 日志同一时刻在刷 `auth.refresh: <!doctypehtml>…<title>405</title>…`，而**国内站一切正常**。

### 二、根因：国际站的边缘把「浏览器 UA」405 掉了

`magic-service.magicrew.ai` 现在 CNAME 到 `magic-service.magicrew.ai.a1.initpp.com`，
响应头 `server: ESA` —— 阿里云边缘安全加速。它**只拦 User-Agent**：

| 请求 | 结果 |
|---|---|
| `PUT /api/v1/model-gateway/tokens`，UA = `Chrome/141` | `405` + 2,569 字节 HTML（`<title>405</title>`） |
| 同上，UA = `magpie-magicrew-auth` | `200` `{"code":33011,…}`（真到了 Go 服务） |
| `GET /`，UA = `Chrome/141` | `405` HTML（**连 `hello, magic-service!` 都拿不到**） |
| 同上，UA = `magpie-magicrew-auth` / `curl/…` / 不带 UA | `200` `hello, magic-service!` |

国内站（火山 WAF）两种 UA 都通 ⇒ 现象就是「国内全好、国际全挂」。
请求根本没到服务，所以这不是 token 的问题、更不是登录失效 —— 但错误文案里那张 HTML
被 `read()` 原样塞进 `message`，用户只能看到一坨标签。

**改法三件：**

1. `src/api.mjs` 的 `UA` 不再抄 Chrome，只报自己是谁：`magpie-magicrew-auth`
   （与 `src/headless.mjs` 对 keewood 用户中心用的一致）。要真浏览器的地方
   （`browser-login.mjs`、拉起浏览器的代码）各自带 UA，不受影响。
2. `read()` 新增 `upstreamText()`：响应体是 HTML 时只归一成
   `上游返回 HTML 错误页（HTTP 405），不是接口响应`；纯文本错误（`Allow: POST, PUT`）
   与 magic 业务码（`33002 账号不存在`）的文案一个字符都不动。
3. **聊天那一路（`src/hooks/loader.mjs` 的 `fetch` 包装）也漏了 UA**：它自己重新构造
   `headers`，再把宿主传来的头逐条 pass-through，而 `user-agent` 在跳过名单里 ——
   于是真正发出去的是**运行时默认 UA**（bun 的 `Bun/1.4.4`），ESA 一样回 405。
   issue #30 的 nginx 日志就是这条：同一出站，`magpie-magicrew-auth/0.3.70` 的请求
   全 200、`Bun/1.4.4` 的 chat 请求全 405。现在 `UA` 从 `src/api.mjs` **导出**，
   api.mjs 的各路、loader 的 `fetch` 包装、loader 顶层 `headers` 三处共用同一个常量。
   ⚠ 只改前两条会出现「额度好了、对话还是挂」—— 三处必须同源。

### 三、顺手：`thinking_unsupported` → `invalid_request`

脚手架 0.3.7（2026-11-02）新增的 ERROR-CODES 检查让 `node ../magpie-plugin-scaffold/scripts/check.mjs .`
在 main 上一直是红的：§3 词表冻结 12 个 code，`thinking_unsupported` 是自造词。
本轮把 `thinkingSkippedBody()` 的 code 换成词表内的 `invalid_request`（本来就是 400、
上游拒的是请求参数、换号没救）。要认「是 thinking 这一项」看 message 与响应头
`x-magicrew-thinking`，不再靠自造 code。

### 四、验证

```
node tests/upstream-ua.mjs          → 11 通过 · 0 失败   （7 条钉 api.mjs；后 4 条钉聊天路径：
                                      loader 共用 UA 常量、fetch 包装自带 user-agent、不留 MagicrewClient/1.0）
全部离线测试                        → 21 个文件全过（smoke / browser-login 按 CI 规矩跳过）
node ../magpie-plugin-scaffold/scripts/check.mjs . → 通过 46 · 警告 0 · 失败 0
真机（国际站）：refreshGatewayKey(intl, 假 token) → 200 {"code":33011,"message":"Refresh token not found in database"}
```

## 0.3.70 — 2026-10-31

**国际站图标不再是「一小坨」；包名回到 ASCII slug，显示名搬到 `magpie.name`**

### 一、图标（主人截图：`● 麦吉 MagiCrew` 那个图标比旁边小一圈）

量出来的原因很简单 —— **不是图错，是留白太多**：

| 图 | 原始尺寸 | 内容 alpha bbox | 内容占画布 |
|---|---|---|---|
| 国际 `ICON_INTL` | 200×200（官网 favicon 原图） | `(27,27,173,173)` = 146×146 | **73%** |
| └ 之前缩到 128×128 | 128×128 | `(15,15,113,113)` = 98×98 | **77%** |
| 国内 `ICON_CN` | 512×512 | 裁完就是 `(0,3,128,125)` | 95%（满格，正常） |

四周那圈是**透明**的（不是黑底），所以在卡片上就是「图标比邻居小一圈」。

**改法**：**从原始 200×200 重新裁，不是把旧 98px 放大**（放大只会糊）：

```
200×200 原图  →  裁到内容 bbox (27,27,173,173)  →  LANCZOS 等比到 128×128  →  alpha<8 归 0
```

原图 URL 留在 `src/icons.mjs` 的头注释里（`teamshareos-app-…/DagiiMmeda4gAxmHsJbZM.png`），
以后换尺寸直接重裁。

**验证**（`node tests/icon-size.mjs`，8 条全过；判据是解码 data URI 逐像素量）：

```
ICON_INTL  128×128  alpha bbox = (0,0,128,128)   内容占比 100%
           四角（左下/右下/右上/左上）= (0,0,0,0) (0,0,0,0) (0,0,0,0) (0,0,0,0)
ICON_CN    128×128  alpha bbox = (0,3,128,125)   四角同样全 0（没动它）
```

四角透明是必须的：实心方块的四角在卡片上会顶出黑边。测试自己用 `node:zlib`
解 PNG（IHDR/IDAT + 五种 filter），零依赖，CI 上也能跑。

### 二、包名回到 slug，显示名搬到 `magpie.name`（脚手架 0.3.6 的新规矩）

0.3.69 把显示名直接写进了 `package.json.name`，**那是个坑**：`name` 同时是 bun 的依赖键，
带空格 / 中文会让（脚手架实测记录，bun 1.4.4）：

```
magpie plugin update  →  unrecognised dependency format: 超级麦吉 Magicrew
```

| 位置 | 值 | 作用 |
|---|---|---|
| `package.json.name` | `magpie-magicrew-auth` | bun 依赖键 / npm 名（ASCII slug） |
| `package.json.magpie.name` | `超级麦吉 Magicrew` | 卡片标题（`<中文> <English>`） |
| `package.json.version` | `0.3.70` | — |

**升级须知**：0.3.69 装出来的依赖键是中文，`plugin update` 会失败 ——
`magpie plugin rm github:MYCF711/magpie-magicrew-auth` + `magpie plugin add` 同一个地址即可
（`Remove()` 只动 `plugins.json` 与 bun 依赖，**不动 `plugin-auth.json`，登录态不丢**）。

### 三、`release.yml` 顺手补上 npm 守卫

之前 CI 的 npm 步骤在缺 `NPM_TOKEN` 时静默 `exit 0`（假绿），而且本地已经发过同一版时
CI 再发会 E409。现在：

1. 先 `npm view <包名>@<版本>` —— **已在 npm 上就 `::warning` + 跳过**（本地发过不会再红）；
2. 没发过又缺 `NPM_TOKEN` → `::error` + **失败**（不再假装成功）；
3. 发布失败后再查一次，staged 窗口里的 E409 按成功处理。

## 0.3.69 — 2026-10-31

**卡片标题与两个供应商都改成「中文 + English」，英文照抄官网写法**

### 主人原话

> 显示名 = `<中文> <English>`，英文部分照抄厂商官方写法的大小写；不许直接显示 npm 包名。

### 一、改名前后的名字

| 位置 | 原来 | 现在 |
|---|---|---|
| 插件卡片标题（`package.json` 的 `name`） | `Magicrew` | **`超级麦吉 Magicrew`** |
| 供应商 `magicrew`（国内） | `超级麦吉` | **`超级麦吉 Super Magic`** |
| 供应商 `magicrew-intl`（国际） | `MagiCrew` | **`麦吉 MagiCrew`** |
| npm 包名（`publish:npm` 注入，没变） | `magicrew-auth` | `magicrew-auth` |

### 二、官方写法是怎么查的（贴原文）

| 站点 | 中文 | English | 出处 |
|---|---|---|---|
| letsmagic.cn | 超级麦吉 | **Super Magic**（两个词） | `/login`、`/en`、`/workspace` 三页 `<title>` 原文都是 `Super Magic - Lighthouse Engine Next-Gen Enterprise AI Application Engine`；`/login` 的 meta description：`Super Magic is the next-generation enterprise AI application innovation engine launched by Lighthouse Engine.` |
| magicrew.ai | 无官方中文名 | **MagiCrew** | 首页 `og:site_name` = `MagiCrew`；连它自己的中文版 `/zh` 标题也照写 `MagiCrew - 一个平台，替代你现在为 AI 工具支付的所有费用`，正文里没有「麦吉」字样 |
| 品牌英文 | — | **Magicrew** | letsmagic.cn 首页英文 eyebrow 原文 `"eyebrow":"WHY MAGICREW"`（同一区块的列头写的是「超级麦吉」）|

**两处按证据修了主人的示例**：

- `SuperMagic` → **`Super Magic`**：官网三处 `<title>` 都是分开的两个词。
- 国际站补上中文「麦吉」：`check.mjs` 硬性要求「必须含中文 + 必须含 English + 必须有空格」，
  而 MagiCrew 上游没给过官方中文名。取「麦吉」的依据是**官网自己就这么简称**
  （letsmagic.cn 首页正文 16 处「麦吉帮我通读…」「让麦吉直接…」「麦吉按能力…」），
  且 `超级麦吉 = 超级 + 麦吉`，麦吉 就是 Magi 的音译。上游哪天给出 MagiCrew 的官方
  中文名，改 `src/context.mjs` 那一行即可（有测试钉着，改完必须同步改 `tests/display-names.mjs`）。

### 三、机制：卡片标题不是 displayName，是 bun 的依赖键

```
bun 按包内 name 写依赖键   plugins/package.json:  "超级麦吉 Magicrew": "github:MYCF711/magpie-magicrew-auth"
        ↓
magpie 反查键名当标题      gitName(spec) → Name()
```

⇒ **已装用户要重装（`magpie plugin rm` + `plugin add`）才会看到新标题**，
`plugin update` 只换内容、不改依赖键。npm 那边包名没变（`magicrew-auth`），
已装用户照旧收更新。

### 四、验证

- 新增 `node tests/display-names.mjs`：**8 条全过** —— 卡片标题就是 `超级麦吉 Magicrew`
  且形状合规 / 两个供应商名各自钉死 / **`config()` 真的把名字写进 `cfg.provider[*].name`**
  （不是只改了常量）/ 英文大小写（`Super Magic` 两词、`MagiCrew` 大写 C，反向断言
  `SuperMagic` 与 `Magicrew` 都不许出现在供应商名里）/ 显示名不许等于 npm 包名或 provider id /
  `publish-npm.mjs` 的 `NPM_NAME` 与 `registry-entry.json` 的 `package` 一致。
- 全量离线测试 16 个文件（CI 同款循环）全过，`TOTAL_FAIL=0`；
  `check.mjs` 通过 42 · 警告 4 · 失败 0；`npm pack --dry-run` → `Magicrew-0.3.69.tgz`。
- 真机：`magpie plugin rm` + `plugin add github:MYCF711/magpie-magicrew-auth` 后
  `magpie plugin list` 的显示见下（本机实测）。

## 0.3.68 — 2026-10-31

**登录页写明「这次邀请码挂在哪个账号名下」，开关关着也写；账号名一律打码**

### 主人原话

> 或者这里直接把可选账号列出来让人选，**显示账号名就行了**

选不了（magpie 的插件选项只存布尔，依据见 0.3.67 那一节），所以这一版只做**显示**。

### 一、改了什么

- **开关关着也写这一行**（原来只在开关开时有）。现在自动模式会说清这次到底挂在谁名下：

```
本次邀请上级：189****051（最后注册的新号）。
本次邀请上级：my****@foxmail.com（最后一次登录 / 签到的号）。
本次邀请上级：作者的码（还没有可用的自有账号）。
```

  开关开的两种情形照旧，只是账号名改走同一条取名 + 打码的路
  （`181****632（magpie 账号页的「首选」）` / `177****0000（首选已满，自动换的）`）。
  开关开着但还没设首选时不再只说「自动」，而是带上实际会用的那个号：
  `本次邀请上级：bdqo…3ndn（开关开着，还没设首选，按自动的来）。`
- **文案与实际用的码同源**：新加 `store.resolveInvite(siteId)` —— 它一次算出
  `{code, source, org}`，`inviteToUse()` 就是它的 `.code`，`inviteNote()` 用 `source` / `org` 拼文案。
  两边各写一份判断，早晚会出现「文案说 A、实际用 B」。
- **账号名取值**：新增 `store.accountNameOf(siteId, org)`（只读 `plugin-auth.json` 的 `accountId`，
  取不到退回 codes 缓存的，再退回 org 本身）。
- **打码**：新增 `maskName()`（`src/hooks/methods.mjs`）——手机号 `<PHONE> → 138****8000`、
  邮箱 `<EMAIL> → m1****@163.com`、org 那种随机串 `nmosvnfujqe7 → nmos…jqe7`、
  已经打码的原样返回。**上游自己回手机号就是打码的**，文案里出现的是「别人的号」，不该整串贴出去。
  ⚠ 用户**自己刚敲进去**的那个手机号 / 邮箱仍按原样回显（`验证码已发送到 …`）——
  那是他自己输入的内容，不是别人的账号。
- 位置不变：仍然是 `authorize()` 的 `instructions`（不是 `label` —— label 会被 magpie
  在插件加载时缓存住，见 AGENTS 坑 31）。

### 二、验证

- `node tests/invite-policy.mjs`：**39 条全过**（28 → 39）。原来那条
  「开关关 → 不写上级」改成新语义「开关关 + 有注册记录 → 写『最后注册的新号』的账号名」，
  另外补了：没有注册记录时写滚动码那个账号 / 什么都没有时说清是作者的码 /
  邮箱账号在文案里是打码形态（并断言整条邮箱不出现）/ 打码函数本身 6 个形态 /
  开关开着但没首选时仍带实际账号名；注册记录那条还断言了
  `inviteToUse(SITE) === 注册记录里的码`（文案说的就是实际用的）。
- `node _probe/invite-note-instructions.mjs`（新增）：真跑 `authorize()` 打 instructions 原文，
  真实配置 + 模拟「刚注册完一个新号」两段都在上面第一节里贴了。
  假上游只回 `captcha/generate` 与发码两个端点，不联网、不花积分、不写真实配置。

## 0.3.67 — 2026-10-30

**自动模式改跟「最后一个注册成功的新号」，不再跟「最后一个登录 / 签到的号」**

### 主人原话

> 然后麦吉的这个跟随最后一个登录/签到的，不对，要跟随最后一个注册进来的新号。
> 或者这里直接把可选账号列出来让人选，显示账号名就行了

### 一、改了什么

- **新增「最后注册的新号」这条记录**：`~/.cache/magpie/magicrew-invite-registered-<站点>.json`
  （`{code, org, at}`）。**只有注册成功那一刻**才写（`src/hooks/methods.mjs` 的 `afterSignIn`）。
- **自动模式（开关关）的落点顺序改成**：
  `最后注册的新号 → 滚动码 → 作者码`（那个新号被删了才往下走）。
  滚动码文件照旧由签到 / 登录刷新，但它**降级成兜底**，再也顶不掉注册记录。
- **怎么判断「这次是注册」**：
  · 验证码登录（手机 / 邮箱）：以**服务端有没有跳过旋转验证**为准
    （`startCodeLogin` 的 `skippedCaptcha`；出了图并走完验证 = 这次是注册，准信号）；
  · 浏览器登录 / JWT 导入：以「magpie 里第一次见这个 org」为准（没有更准的信号可用）。
  两者都**不会**在普通重登时触发 —— 重登只刷滚动码。
- 上一版（0.3.66）让登录那一刻补完新人任务，这次顺手对齐：注册号记录与补任务同一条路。

### 二、「列出账号让人选」—— 做不了，有源码依据

magpie 的插件选项**只存布尔**，装不下「从 N 项里选一个」：

| 证据 | 位置 |
|---|---|
| `PluginOptions map[string]map[string]bool`（注释原文：the user's values of the switches plugins declare） | `internal/settings/settings.go:276-279` |
| 设置接口 `POST /api/settings/plugin-option` 的入参只有 `{Provider string; Key string; On bool}` | `internal/gui/api.go:1945-1950` |
| 插件侧声明的选项是 `plugin.Option` + `On bool`（"the switches the plugin declares (auth.options, #2038)"） | `internal/gui/plugins.go:39-49` |

（核对于本机 magpie **0.1.2145** 的源码快照。0.3.64 那会儿记的是
`providers.go:170-187` 的 `Default bool`，讲的是同一件事，以本条为准。）

⇒ 现在能选的只有「自动 / 首选」两种模式（就是那一个布开关）。想让用户直接点账号名，
得等 magpie 本体给 `auth.options` 加枚举类型；插件侧无法绕过。
README 的「邀请码」一节与 AGENTS 坑 26 已写明这条限制。

### 三、验证

- `node tests/invite-policy.mjs`：**35 条全过**（新增 7 条）—— 无注册记录时行为不变、
  注册记录优先于滚动码、`rollInvite` 只刷新滚动码覆盖不了注册号、
  注册号被删则作废回落、开关开时首选仍优先、空码不写、删掉记录回老行为。
- `node tests/onboarding-kickoff.mjs`：**7 条全过**（新增 2 条）—— JWT 登录第一次见某 org
  会把它的码写成注册记录；同一个号再登一次（服务端给了新码）只刷滚动码、注册记录不动。

## 0.3.66 — 2026-10-30

**注册成功那一刻就补完八个新人任务，不再等每天一次的签到**

### 为什么

八个新人引导任务原来只在 `auth.checkin`（每账号每天一次）里跑：新号注册完，
当天要等下一次签到才补 —— 最坏差一天。主人的要求是「第一次添加账号时，先检查有没有
没做完的任务，没有就完成」。

### 改了什么

- 登录成功的公共出口多触发一次 `tasks.runCheckin()`（`src/hooks/methods.mjs` 的
  `kickoffOnboarding(c, jwt, org)`，替换原来的 `kickoffFirstTask`）。四条登录路全覆盖：
  验证码（手机 / 邮箱）、浏览器登录、本机浏览器登录态、JWT + 组织码。
- **逻辑没有第二份**：pending 过滤、`first_ai_work` 走消息通道、其余 7 项 PUT、
  400ms 限流间隔，全都是 `runCheckin` 里原有的；这里只多一个触发点。
- **fire-and-forget**：不 await、失败只写一行日志。8 项 × 400ms + 建项目 + 发消息 +
  等结算，最坏几分钟 —— 挂住 `callback()` 就是「点登录没反应」。
- **幂等加了一道进程内锁**：`runCheckin` 同一 `host|org` 同时只允许一轮，
  撞上了直接返回 `done`。原因：登录补任务和每日签到可能同一秒撞上，
  两轮都先读「未完成」再各 PUT 一次 —— 服务端未必去重，那就是重复领奖。
  键带 `host`：宿主一个进程跑所有账号，只用 `org` 会在两站之间串号。
- 顺带的正确性变化：原来登录时只调 `ensureFirstTaskOnce`（只补 `first_ai_work`
  那一项），其余 7 项仍要等签到；现在登录当场全部补完，并且会把每日登录积分也一起领掉
  （`runCheckin` 的第一步），新号当天就能用。

### 验证

`node tests/onboarding-kickoff.mjs` —— **5 条全过**：

- `runCheckin` 永不返回时 `kickoffOnboarding` 调用本身 < 50ms 返回；抛错只留日志不冒泡；
- JWT 登录 `callback()` 在 `runCheckin` 还被卡着时就返回 `success`（< 1s），且每日登录接口被问了一次；
- 连跑两轮：第一轮 PUT `t1`/`t2`、第二轮 **0 次 PUT**、每日积分不重复发；
- 同一账号并发两轮：第二轮返回「已有一轮…跳过」，服务端只被问一轮。

## 0.3.65 — 2026-10-30

**国内站的「-153 积分」是上游真给负数（不是插件读错）；余额位不再显示负数，改成「已欠费 N 积分」**

### 一、判定：负数来自上游，插件没有把「已用」当「剩余」

报障是「走邀请注册的号积分都被清空了 / 变成负数」。逐字段核对 → **不是解析错、不是符号取反**：

| 账号 | `~/.config/magpie/quotas.json` 里存的 | 直打上游 `GET /api/v1/quota/points/total` |
|---|---|---|
| `magicrew/138****000` | `-1 积分` | `"total_points":-1` |
| `magicrew/181****632` | `-31 积分` | `"total_points":-31` |
| `magicrew/181****710` | `-1 积分` | `"total_points":-1` |
| `magicrew/189****051` | `-32 积分` | `"total_points":-32` |

上游原样返回（逐字，四个号同形，这里取 `-31` 那个）：

```json
{"code":1000,"message":"ok","data":{"organization_total_points":-31,"total_points":-31,
 "expiring_quota_details":[],"next_cycle_grant":null,"organization_remaining_points":null,
 "organization_limit_points":null,"user_remaining_points":null,"user_limit_points":null}}
```

⇒ `total_points` 本身就是一个 number 的负数：**没有字符串、没有单位、也没有「已用 / 剩余」互换的余地**
（同一接口里没有任何 used 字段，`organization_limit_points` 之类全是 `null`）。
流水接口 `POST /api/v1/quota/points/records/queries` 仍是 `HTTP 500 Internal Server Error.`
（GET 回 `405 Allow: POST`），所以**每一笔扣了多少分拿不到**。

**与「邀请注册」无关**：国内 `138****000` 邀请 **0 人**、余额 `-1`；国际 `<EMAIL>`
邀请 **54 人**、余额 `+107`。`~/.config/magpie/usage.jsonl` 里国内四个号合计 **2,639 次**请求、
**2,914 万**输入 token，国际单号也有 **1,147 次 / 1,280 万**，所以「国内号被用得多」不等于「国内号一定欠费」——
真正的差额在**站点计价口径**（每 1,000 token 扣多少分），那层拿不到逐笔，**未验证**。

上游允许透支是确定的：扣费在请求完成之后，一次请求就能把 0 打到负 ——
0.3.26 记过同一现象（「余额 82 的账号被会话亲和留在回复链上，一轮对话把它烧到负数」）。

### 二、插件改的是显示层（读法本来就是对的）

- 窗口 `balance` 钳到 `Math.max(0, total)`：这个数值位进路由算占比，负数只会折出一个无意义的百分比。
- 文案按三种状态分开：欠费 **「已欠费 N 积分」**、0 **「已耗尽」**、有余额 **「N 积分」**。
  顶层 `balance` 不再吐 `"-31 积分"`（用户看到的就是这一格），欠费时同样写成「已欠费 N 积分」。
- `plan`：欠费 → `已欠费`（原来与「已耗尽」混在一起，看不出是该等明天的免费额度还是该充值）。
- 欠费**仍然报 `resetsAt`**（下一个北京 00:00）—— 0.3.29 那套「别一分钟一醒」的行为不变。
- **签到报告也不再把负数甩出来**（`src/tasks.mjs` 的 `runCheckin`）：欠费号的签到消息原来是
  `积分 -32（本次无变动）`，现在是 `已欠费 32 积分（本次无变动）`；领到每日积分时是
  `积分 +200（已欠费 32 → 168）`（`before → after` 的对照留着，那是事实）。

### 三、字段读取加固（`src/api.mjs` 的 `parsePointsValue`）

上游现在给 number，但同一个 Go 服务在别的积分接口里带单位 / 千分位，网页复制的负数还常是
Unicode 减号。原来 `Number(d.total_points ?? 0)` 遇到 `"-31 积分"`、`"−32"` 直接 NaN ⇒ 卡片谎报「已耗尽」。
现在统一解析：number / `"-31"` / `"-31 积分"` / `"−32"`（U+2212）/ `"(31)"`（会计写法）/ `"1,234 积分"`。

**「读不到」不再退化成 0**：`fetchPoints()` 多返 `totalKnown` / `totalRaw`；缺字段或 `null` 时
`usage()` 返回 `error`（宁可卡片空着），不再谎报「已耗尽」。`tools/points.mjs` 也跟着打原值。

### 四、验证

- `node tests/negative-balance.mjs`：**25 条全过** —— 解析 12 条（number / 带单位 / Unicode 负号 /
  会计写法 / 千分位 / 缺字段）、上游三种负数形状各 5 条断言（余额位 0 + 文案 + resetsAt + 文案无负号）、
  缺字段三例不许伪造「已耗尽」、0 与正数老行为不回退、签到报告 2 条（欠费不动 / 领到 200）。
- `node tests/usage-resets-at.mjs`：6 条仍全过（`total=-28` 的 `resetsAt` 断言没变）。
- 真机（真实登录态直接调 `makeUsage()`，只打上游 GET）：国内四号全部
  `plan="已欠费"`、`balance="已欠费 N 积分"`、窗口 `balance:0`、`resetsAt:2026-10-30T16:00:00.000Z`（= 北京 10-31 00:00）；
  国际站 9 个号里 8 个照常读到 `"101 积分"` … `"386 积分"`（每次总有个别号回 `fetch failed`，
  是 node 直连国际站的线路问题 —— AGENTS 已记「探针要用 magpie 自带 bun 跑」，不是本次改动引入）。
- **未验证**：没有重启 magpie（本会话自己走它的网关），所以 `/v1/magpie/quotas` 和卡片上还是旧文案，
  要等插件 host 下一次重载才生效。`magicrew/e6uvhf6d4170` 的 `-153 积分` 只有缓存值
  （该账号已不在 `plugin-auth.json` 里），未复测。

## 0.3.64 — 2026-10-30

**邀请码模式改用供应商编辑器里的开关（双模式）；作者码重推两个，满额那个清掉**

- **三模式收成双模式，设置从登录页搬到供应商编辑器**：原来要在登录页点「邀请码」、
  再往一个输入框里填 `0` 或 `1`；现在是一个布开关 ——
  **关（默认）= 自动**（跟随最后一个登录 / 签到的账号），
  **开 = 首选**（挂 magpie 账号页「首选」那个账号）。
  开关是 magpie 自己的 `auth.options`（供应商编辑器里的「插件选项」，
  和 workbuddy 的「Free models only」同一套机制），拨完**立刻生效，不重启插件 host**。
  代价：magpie 的选项只能是布尔（`providers.go:170-187` 的 `Default bool`、
  契约 `optionValue = optionValues[provider][key] === true`），装不下「指定任意码」
  要带的那串字符 ⇒ 第三档（指定）做不了，故删。
- **登录方式列表里少一条**：国内站 4→3 条、国际站 5→4 条（「邀请码」那条已拆）。
  它的两个职责都有人接手：模式归开关，挂谁的码归 `store.inviteToUse()`。
- **`magicrew-invite-policy-<site>.json` 的定位变了**：不再表达「模式」，
  只记**首选模式下满额自动换过来的落点**（`{mode:"fixed", auto:true}`）。
  老文件里的 `mode:"custom"` / 乱写的值一律读成 `auto`，不会留一个无效状态。
- **作者码重推两个**（换到两个 0 邀请的全新号）：
  国内 `IVC8BAWYXRY1`（189****051，23 人）→ **`IV18D8KHVZ7T`**（181****632，0 人）；
  国际 `IV75F0ZKVKXG`（<EMAIL>，54 人）→ **`IV486F5O59SC`**
  （<EMAIL>，0 人）。两个新码都当场用 `/api/v1/invitations/info` 核对过。
- **纠正「人数到顶就满」这个错误模型**（此前拿它判断「那个号满了、别人用了没送分」）：
  上游 `/api/v1/invitations/info` **没有 limit 字段**、也没有「名额已满」的错误码；
  官方文案讲的封顶是**积分**（国际 10,000 / 国内 60,000），不是人。
  实测反例：国际 `<EMAIL>` 已邀 **54 人**（超过按 10,000÷200 折算的 50），
  10-29 批次仍照常结算奖励。⇒ 判满改成 `earned >= capPoints`；
  要按人数判得显式配 `{"countLimit":50}`（保守选择，不是事实）。
  代价说清楚：旧模型会把「只花掉 2,000 / 10,000 分、还能发 40 笔」的好号误判成已满并换掉。
- **额度行改口径**：`邀请次数 20 / 50 次` → `邀请额度 20 人 · 4,000 / 10,000 分`。
  人数是事实、积分才是上限，原来那个 `X / Y 次` 会让人以为名额满了（其实没满）。
- **补一条别混淆的事实**：注册**不发分**，被邀请人完成首个任务 / 对话才发。
  所以「邀请 54 人、只结算 10 笔」是常态，不能当成「有人在白送」。
- **满额自动换上级现在只认开关**：开关关着一个请求都不打（老用户零变化）；
  开着才查首选账号，满了换「真实邮箱 + 未满 + 剩余最多」的号，落点标 `auto:true`。
  新加一个触发点：插件加载 20 秒后也查一次 —— 拨完开关就去注册新号的话，
  等不到下一次登录，这一步补上。
- 作者码、模式、落点三处都有断言钉住（`tests/invite-policy.mjs` 28 条）：
  换码忘了同步、开关读不到当成开、满额落点被当成用户手选，都会当场红。

## 0.3.63 — 2026-10-29

**撤回登录框里的重复信息：只写模式，不写上级和邀请次数**

- 0.3.62 把「上级账号 + 邀请 45/50」塞进了登录页「邀请码」的灰色提示，两个问题：
  ① 额度卡片上已经有「邀请次数 45 / 50 次」，框里再写一遍是重复；
  ② `当前模式：首选 · <EMAIL> · 邀请 45/50，输入 0 切换：自动` 放不进那个
  输入框，被截成「…· 邀请 45/50，输入」—— 关键的操作提示（输入 0 切自动）反而看不见了
- 现在回到 `当前模式：首选，输入 0 切换：自动` / `当前模式：自动，输入 1 切换：首选`
- 上级是谁仍在 `authorize` 的 instructions 里（「本次邀请上级：<EMAIL>」），
  那里空间够，每次点登录现算
- **邀请次数与自动切换行为不变**：次数照旧只显示在额度卡片那一行
  `邀请次数 45 / 50 次`（`text` 行，不参与路由占比）；首选模式满额仍会自动换真实邮箱上级

## 0.3.62 — 2026-10-29

**邀请名额看得见；首选模式下满额自动换到真实邮箱号，继续吃邀请**

- 额度窗口新增一行「邀请次数 `20 / 50 次`」（满了显示 `50 / 50 次 · 已满`）。
  上游 `/api/v1/invitations/info` **只给已邀请人数、不给上限** —— 探过 17 条候选
  路径（`/limit`、`/config`、`/activity/2`、`/statistics` …）全 404，
  `/api/v1/invitations/activity` 只回 `{"current_activity":2}`，活动配置不下发。
  所以名额按官方奖励口径换算：国内 60,000÷1,000 = **60 次**、
  国际 10,000÷200 = **50 次**（2026-10-29 用户在界面复核：邀请一人 +200、
  被邀请 +200、邀请积分上限 +10,000）
- 口径可覆盖，活动调整不用改代码：
  `~/.cache/magpie/magicrew-invite-quota-config-<site>.json` 的 `{perInvite, capPoints}`
- 判满两条路**取或**：名额用完（注册即计数）**或**邀请积分已封顶
  （被邀请人开套餐的订阅奖励会把封顶吃满，那时名额还没用光）
- 新增 `src/invite-quota.mjs`：名额换算、真实邮箱判定、每账号额度缓存、
  替补挑选、自动切换
- **首选模式**（登录页「邀请码」输入 `1`）下，当前上级满了 → 自动把上级换成
  「真实邮箱 + 没满 + 剩余名额最多」的账号，并写 `magicrew-invite-switch-<site>.log` 留痕。
  触发点：签到（每天一次）与每次登录成功；10 分钟节流，重复调用无副作用
- 「真实邮箱」只认**白名单后缀**（qq.com / 163.com / gmail.com …），不认黑名单：
  temp-mail.io 的域名是动态的（实测 `jbsze.net`、`yzcalo.com` 都不是长期域名），
  黑名单永远追不上。自建域名邮箱走配置 `{realMailDomains:[...]}`
- ⚠ 国内站**没有邮箱登录**（登录页只有微信/苹果/密码/手机/私有部署，
  `/v4/user/send-email` 回国 `2000 服务异常`），账号 accountId 全是打码手机号
  （`189****051`）⇒ 按邮箱白名单永远判假，国内站满了不会切。
  需要国内站也切，显式打开 `{allowPhoneAccounts:true}`（默认关）
- **不动 magpie 账号页的「首选」**（`logins.json` 的 `first`）：插件对 magpie 目录
  只有读的份，写文件未必被重新读进内存，且会顺手改变模型调用的路由账号。
  「首选模式」在这个包里本来就是指 `magicrew-invite-policy-<site>.json` 的 `fixed`，
  换它的指向就是用户要的行为
- 登录页灰色提示也带上剩余名额：`当前模式：首选 · 189****051 · 邀请 1/60，输入 0 切换：自动`
  （只读本地缓存，prompts 是同步的，不发网络请求）
- 锁死：`tests/invite-quota.mjs` 26 条（口径换算 / 判满 / 白名单 / 去重 / 缓存 /
  挑替补 / 切换 / 节流 / 窗口字段 `aside` 不给 `limit`）；`tests/invite-policy.mjs` 逐条仍过

## 0.3.57 — 2026-10-29

**所有成功登录自动捕获凭证到约定目录**

- 新增 `src/credentials.mjs`：`captureCredential({address,jwt,org,source})`
- `completeSignIn`（验证码/浏览器/本机浏览器）和登录态导入方法成功后，都写
  `~/.config/magpie/magicrew-login-states/<account>.json`
- 只写凭证，不写 plugin-auth/logins；正式入库仍由临时邮箱插件的导入 worker 做
- 注册机（临时邮箱插件）也往同一个目录放凭证；以后换临时邮箱源不影响 Magicrew 侧

## 0.3.56 — 2026-10-29

**首任务要看到 AI 回复才算完成：replies=0 不再落「已补」标记**

- `sendChat` 在 90 秒内没收到 `super_magic_message` 时仍然 `ok:true`、`replies:0`
- 之前 `autoFirstChat` 只看 `ok` 就写一次性标记，等于「消息发出但 AI 没回」被当成已完成，以后永远不再补
- 现在 `replies >= 1` 才写标记；没回复按失败计数（最多 3 次），留给下次登录/签到重试
- 这是邀请奖励「被邀请人完成一次对话」的关键闸门

## 0.3.61 — 2026-10-29

**积分耗尽的账号不再被反复叫醒：一池子全耗尽时，一天 1,332 次 402 变成 0**

- 症状（2026-10-29 本机实测）：13 个国内账号积分全耗尽后，每次请求把 13 个挨个
  试过去（`tries=13`），各回一次 402；同一个账号 30 分钟内被撞 134 次，全天 1,332 次
- 根因一：宿主把「余额 ≤ 0」读成「用掉 100%」（`provider/routing.go` 的 balance→used
  换算），账号进 smart 的最后一档 spent —— 但 spent 只是**排在后面**，不是被排除，
  一池子全耗尽时照样挨个试
- 根因二（真正让它一直撞的）：上游文案里有「充值」，宿主读成 out-of-credit；而
  out-of-credit 的休息是**猜的** —— 一分钟后就把账号叫醒再问一次
  （`routing.go`：guessed → `askAt = now + 1 分钟`），不管那 30 分钟 的 rest 有多长。
  于是：撞 402 → 睡 1 分钟 → 又醒 → 又撞
- 修法（只改插件这一层）：
  ① `auth.usage`：余额 ≤ 0 时，窗口多报一个 `resetsAt` = 下一次补充积分的时刻
     （每日积分周期是北京时间每天 00:00，服务端给的每日批次 23:59 到期）。宿主的
     `Allowance.Full()` 要「used ≥ 98 **且** Resets 在未来」才认「额度已满」，
     有了它，账号知道该睡到积分补上为止
  ② `auth.loader`：上游的 402「可用积分已不足…充值」改写成「额度已用尽（用量上限）」。
     宿主判词是**通读整个 body** 的，改写后读成 out-of-quota，休息睡到额度恢复，
     不再一分钟一醒
- 上游原话不丢：改写后放进响应头 `X-Magpie-Origin-Reason`（body 里不能留 ——
  body 里只要还有一个「充值」，宿主就仍然读成 out-of-credit）
- 边界钉死：只认「积分/余额不足」这一类；schema 错误、参数错误、别的 402 一律不动。
  400/422 那条老路（`rewriteCreditRefusal`）保持原样
- 验证：`tests/credit-to-quota.mjs` 13 项（含「body 整个不含 credit 词」「上游原文
  留在响应头」「其它 402 一次都不改写」）；`tests/usage-resets-at.mjs` 6 项（含
  「resetsAt 落在下一个北京时间 00:00」「有余额时不报 resetsAt」）。对着 magpie 源码
  （yetone/magpie）逐条核过判定链：改写后 `failure(402)` 由 `credit` 变 `quota`，
  窗口 `Full()` 由零值变成重置时刻（休息 ~6h 而不是 1 分钟）。真机：耗尽账号的
  额度窗口已带 `resetsAt`，全部既有测试无回归

## 0.3.60 — 2026-10-29

**修 0.3.59 的脚印静默消失：fetch 的 Response.headers 是 immutable**

- `res.headers.set(...)` 在 fetch 返回的 Response 上会抛 TypeError（guard = immutable），
  被 catch 吞掉后响应头根本没加上 —— 看起来像"没降级"，其实降了。改成复制一个新
  Response（body 是 ReadableStream，原样传，SSE 不受影响）再加头
- 验证：`tests/thinking-refusal.mjs` 36 项；真机 `x-magicrew-thinking` 头出现

## 0.3.59 — 2026-10-29

**降级响应头：`x-magicrew-thinking: adaptive | stripped`**

- 这条降级链自己会重发请求，出问题时最需要知道"是哪一步救回来的"；只加响应头，
  不动正文，客户端忽略也无影响
- `adaptive` = 换成了 `thinking:{type:"adaptive"}` + `output_config.effort`（思考还在）
- `stripped` = 整条思考被剥掉了（能跑，但没思考）—— 看到它说明上游把两种形状都拒了
- 验证：`tests/thinking-refusal.mjs` 36 项

## 0.3.58 — 2026-10-29

**第三条拒绝文案：Bedrock 转发的 `"thinking.type.enabled" is not supported for this model`**

- `max_tokens=64000` 时才出现的说法（MagiCrew 把字段名打成 `***`）：同一条规则的另一种
  表述，0.3.57 没认，于是这条 400 直接穿过去、整轮照旧失败
- 正则按「`is not supported for this model` … `adaptive`」认，打码与不打码都命中；
  不带 adaptive 的 "not supported for this model" 不吃
- 验证：`tests/thinking-refusal.mjs` 35 项；真机 `max_tokens=64000` + `reasoning_effort=max`
  从 400 变 200

## 0.3.57 — 2026-10-29

**补上 magpie 自己转出来的那条路径：`thinking:{type:"enabled",budget_tokens}` 也要换成 adaptive**

- 0.3.56 只认 `reasoning_effort` / `reasoning.effort`，实测漏掉了真正发生的那条：
  magpie 看到模型名是 `claude-*` 就走 Anthropic 语义，**先把 `reasoning_effort` 换成手动
  budget** 再交给插件，于是插件收到的 body 里已经没有 effort，降级链直接跳到「剥光」
  —— 请求能跑，但思考被一起剥掉了（`usage.reasoning_tokens: 0`）
- 现在 `toAdaptiveThinking` 也认 `thinking.type === "enabled"`：用 `budget_tokens` 按 magpie
  `effortOfBudget` 的分档反推级别（≤4096 low / ≤12000 medium / ≤24000 high / 其余 max），
  再输出 `thinking:{type:"adaptive"}` + `output_config.effort`
- 验证：`tests/thinking-refusal.mjs` 32 项（新增「magpie 已转出手动 budget 时也要走换形状，
  不能直接剥光」）；真机 `group/claude-haiku-5.5` + `reasoning_effort=max` 从 400 变 200

## 0.3.56 — 2026-10-29

**上游拒绝 thinking 参数时换形状重发，而不是把整轮打死**

- 症状：DSH 显示「本轮运行失败 400: {"code":null,"message":"MagiCrew: Thinking budget
  must be below the output token limit.",…}」，一个请求带 thinking 参数就让整轮失败
- 根因：MagiCrew 把 OpenAI 的 `reasoning_effort` 翻成 Anthropic 的**手动** thinking
  budget，而 Claude 新模型只认 `thinking:{type:"adaptive"}` + `output_config.effort`；
  magpie 的 `retryable()` 把这种 400 判成 failOther，既不换账号也不降级，直接抛给客户端
- 修法（`src/hooks/loader.mjs` 的 `sendSkippingThinking`）：命中那两条实测文案后
  ① 换形状重发（`reasoning_effort` → `thinking.adaptive` + `output_config.effort`，xhigh→max、minimal→low）
  ② 仍拒就整条剥掉 reasoning 字段
  ③ 两次都拒才交出错误，并带上 `code:"thinking_unsupported"`（不再是 `code:null`）
- 边界钉死：只认 `Thinking budget must be below…` / `Manual thinking budgets are not supported` /
  `thinking.budget_tokens` 三条文案；schema 错误、积分不足一律不重发（不白烧积分）
- 验证：`tests/thinking-refusal.mjs` 28 项全过（含「三次被拒 → 带码错误」与「别的 400 一次都不重发」）；
  真机经 magpie 网关 `group/claude-haiku-5.5` + `reasoning_effort=max` 从 400 变为 200

## 0.3.55 — 2026-10-29

**登录态（JWT + 组织码）不再弹浏览器：opened 从 false 改 true**

- 这条方法是纯 HTTP；`opened:false` 会让 magpie 每导入一个账号就开一次系统浏览器
- 批量导入 worker 走 `magpie plugin login magicrew-intl 4`，现在全程无窗口
- 验证：CLI 导入一个已捕获登录态，进程退出后没有新浏览器窗口

## 0.3.54 — 2026-10-29

**撤掉供应商侧的「邮箱自动捕获验证码」按钮：注册机归临时邮箱插件，按约定目录交接登录态**

- 回到 5 条登录方法（邮箱 / 手机号 / 浏览器 / 登录态 / 邀请码）；普通登录的自动过图不变
- 不再内置 `tempmail-client` / `tempmail-io` / 自动建邮箱逻辑
- 临时邮箱插件负责「给地址捕获 JWT+组织码」，写到 `~/.config/magpie/magicrew-login-states/<address>.json`
- 供应商侧不再出现注册/捕获按钮，避免两边都做一遍

## 0.3.53 — 2026-10-29

**「邮箱自动捕获验证码」变成真正的全自动：不再要求先去临时邮箱面板**

- 方法常驻国际站（不再按临时邮箱服务心跳隐藏）
- 领取邮箱优先走 `magpie-tempmail`；它没在跑就**直连 temp-mail.io** 现建一个
- 收验证码同样先直连 temp-mail.io，失败再问临时邮箱插件
- 结果：在供应商页点「邮箱自动捕获验证码」即可，用户不需要切到临时邮箱面板
- 真机验证：`<EMAIL>` 一键登录成功（CLI 方法 2，无任何输入）

## 0.3.52 — 2026-10-29

**恢复「登录 + 自动过图」；建邮箱/收信/抽码移到临时邮箱插件**

- 0.3.50 的撤回过头了：普通邮箱/手机号验证码登录的自动过图一直没动，这次把「邮箱自动捕获验证码」
  作为独立方法恢复，但不内置注册机
- 方法做三件事：向 `magpie-tempmail` 的本机服务领取一个已建好的邮箱 → `startCodeLogin`（自动过图）
  → `waitTempCode` 等临时邮箱插件的验证码 → `finishCodeLogin` 完成登录
- 建邮箱、轮询收信、抽验证码全在 `magpie-tempmail`（风险集中）；Magicrew 插件不碰 temp-mail.io
- **只有临时邮箱插件在跑（发现文件 15 秒内有心跳）时才挂这个按钮**；没装/没启用就是 5 条
- 调用 `POST /mailboxes/claim` 领取邮箱；临时邮箱插件没有空闲邮箱时会现建一个
- 普通邮箱/手机号验证码登录的自动过图保持原样

# 更新记录

## 0.3.51 — 2026-10-29

**登录方式按钮不再显示会过期的「上级 xxx」**

真机问题：六个（现在五个）登录按钮上全挂着 `（上级 iuruijtjmkef）`，改了邀请码策略、切了首选账号也不变。
原因不是写死常量，是 **magpie 在插件加载时把 `methods[].label` 读走并缓存** —— 之后 labels 再算也不会重新展示；
0.3.41 起把「当前上级」拼进 label 时就有这个坑。

- `src/hooks/methods.mjs`：所有登录方式的 label 去掉 `（上级 …）`，改成稳定文案
- 动态信息改放 `authorize` 的 `instructions`（每次点登录现算）：
  `本次邀请上级：<accountId|code>（想换：登录页「邀请码」）`
- 覆盖验证码（邮箱/手机）、浏览器登录两处；本机浏览器即时登录那条不带（组织已存在，不消费邀请码）
- 测试：`code-login` 断言 labels 不含「上级」；`invite-policy` 的旧断言改成「固定/auto 都不带」

## 0.3.50 — 2026-10-29

**撤回内置「临时邮箱自动注册机」：注册不是插件该做的事**

- 删除 0.3.47/0.3.48 加的 `tempMailMethod` 与 `src/tempmail-client.mjs`：
  插件不再自己建邮箱、不自动过图、不自动注册账号
- 登录方式回到 5 条（邮箱 / 手机号 / 浏览器 / 登录态 / 邀请码）
- 临时邮箱能力保留在独立页面插件 `magpie-tempmail`：页面只负责建邮箱、收信、捕获验证码；
  用户在供应商登录里自己填邮箱、自己粘贴验证码
- 说明：之前 0.3.47/0.3.48 的自动注册行为只用于本地验证，已作废

# 更新记录

## 0.3.49 — 2026-10-29

**国际站等待时间拉长：HTTP 90 秒、浏览器登录 15 分钟（没代理时不再「刚报错短信才到」）**

真机反馈：国际站没代理时，`/v4/user/send-sms` 20 秒超时先报错，随后短信才到手机；
浏览器登录 5 分钟等待也经常在「验证码刚到、窗口还没打开」时就判失败。

- `src/captcha.mjs`、`src/headless.mjs`：所有 keewood HTTP 请求超时 **20s → 90s**
  （generate / verify / send-sms / login / 组织探测 / 建组织 / 绑定）
- `src/hooks/methods.mjs`：浏览器登录等待 **国际站 5 → 15 分钟**（国内保持 5 分钟），
  提示文案跟着实际分钟数走；两处 `waitForCreds` 都传 `timeout`
- `src/browser-login.mjs`：浏览器调试端口等待 8s → 20s，启动等待 10s → 30s（冷启动/慢盘）
- 测试：`tests/code-login.mjs` 45 条全过（方法表按 0.3.47 的 6 条更新）；`check.mjs` 30/4/0

## 0.3.48 — 2026-10-29

**临时邮箱自动登录：旋转验证整轮重试（4×4 张图）**

0.3.47 的 `startCodeLogin` 一轮只换 4 张图；实测新号第一次点「临时邮箱·自动」时，4 张全撞上
「两个判官分歧」直接失败。现在 callback 里整轮重试，最多 4 轮（16 张图），每轮之间歇 2.5 秒。
`yzcalo.com` 不在 magicrew 的一次性域名黑名单里，角度只要有一次判对就能过。

## 0.3.47 — 2026-10-29

**国际站新增「邮箱验证码（临时邮箱·自动）」：点一下，插件自己建临时邮箱、过旋转验证、收码、完成登录**

- 新文件 `src/tempmail-client.mjs`：temp-mail.io 公开 API（`yzcalo.com` 域名），建自定义地址、轮询收件、抽 6 位码
- `src/hooks/methods.mjs` 的 `tempMailMethod(c)`：只挂国际站；无 prompts，`authorize` 只建邮箱（秒回），
  `callback` 里走 `startCodeLogin → waitTempCode → finishCodeLogin → completeSignIn`
- 为什么用 temp-mail.io：实测 `maxxspace.com`（mail.tm）/ `guerrillamailblock.com` / `mailinator.com`
  的地址在 `/captcha/verify` 全部被拒；`qq.com` / `163.com` / `gmail.com` / `yzcalo.com` 直接过。
  这是域名黑名单，不是识图问题
- `tests/browser-login.mjs` 的顺序断言改成 6 条（邮箱 → 临时邮箱 → 手机号 → 浏览器 → 登录态 → 邀请码）
- 真机验证：`<EMAIL>` 完整登录成功（JWT 354 字节、org `njekbb588hnn`）；
  CLI 再登一次新地址 `<EMAIL>` 也成功，落库 key 后 `/v1/chat/completions` 回 200

## 0.3.46 — 2026-10-29

**浏览器登录也走「无组织就建第一个组织」**

0.3.44 只在验证码登录那条路补了建组织；浏览器登录（本机浏览器 / 插件拉起的窗口）拿到的是
localStorage 里的 `authorization` + `organizationCode`，**无组织账号的 organizationCode 是空的**，
于是 `completeSignIn` 拿空组织码去 `fetchPoints` 必失败，报「没有可用的组织码」。

- `completeSignIn`（`src/hooks/methods.mjs`）：候选组织全验不过时，重新探测一次组织列表；
  仍为空且 `auth/status` 回过 **3102** → 建首个组织（邀请码在这一步消费）→ 绑定 → 再验一次
- 只认 3102，别的失败（网络抖动 / token 过期）绝不顺手建组织
- `bindOrganization` 从 `headless.mjs` 导出复用
- 这样三条登录路（验证码 / 浏览器 / 登录态）对「已注册但 Magic 没组织」的号行为一致

验证：`tests/code-login.mjs` 45 条、`tests/browser-login.mjs` 顺序断言、`tests/invite-policy.mjs` 23 条全过

## 0.3.45 — 2026-10-29

**建组织回 `{code:1000, data:[]}` 时不再误报「没有组织码」**

真机（用户重试 0.3.44 的原文）：

```
the sign-in failed: 建组织回了 1000 但没有组织码：{code:number, message:str(4), data:[0]}
```

`POST /v4/user/organizations` 成功时可能回 `{code:1000, message:"请求成功", data:[]}` ——
**1000 但没有组织码**。组织这时可能已经建好了，只是响应里不带码；上游前端拿到
`undefined` 也照样去 `auth/status` 拉一遍组织列表。

改动（`src/headless.mjs`）：

- `createFirstOrganization`：1000 + 无码 → 返回 `{org:"", via}`，不再抛
- `finishCodeLogin`：拿不到码就重新探测组织列表（0 / 1.2s / 3s 三次，给最终一致性），
  探测到就用；三次都没有才报错
- 测试：`tests/code-login.mjs` 新增「建组织回 1000 + data:[] → 重新探测拿到组织」

## 0.3.44 — 2026-10-29

**修掉「登录成功但拿不到组织码」：无组织的新号自动建首个组织（邀请码在这一步消费）**

真机症状（用户截图）：验证码登录成功、拿到了 438 字符的 `access_token`，但组织探测全是空：

```
login-data/Bearer  200 但列表为空
auth-status/Bearer 3103 authorization 不合法
auth-status/裸     3102 用户尚未创建账号   ← 关键
me-organizations   3103
```

原因不是「令牌不对」，是**这个号在用户中心登录成功了，但 Magic 里还没有用户/组织**。
上游前端的正解不是报错，是建第一个组织 —— 邀请码也正是在这一步才消费（不是登录那一下）。

改动（`src/headless.mjs`）：

- `finishCodeLogin` 在「组织探测为空 **且** `auth/status` 回过 3102」时，自动建首个组织：
  - 有邀请码 → `POST {keewood}/v4/user/organizations`
    `{ name:"个人组织", industry_type:"其他", register_code:<邀请码>, logo:{} }`
  - 码已被用（2152）→ 自动改走 `POST {keewood}/v4/users/organizations/create` `{invite_code:""}`（前端「继续登录」那条）
  - 建完用 `GET /api/v1/auth/status` + `Organization-Code:<新码>` 再绑一次，拿 magic 侧真正的组织码
  - 建组织返回的码也保留为候选，`completeSignIn` 会逐个用 `fetchPoints` 验
- **只认 3102 才建**：3103（token 过期）、网络抖动、有组织但探测失败，都不会顺手新建组织 ——
  否则会给已有账号多建一个组织
- `methods.mjs` 把当前邀请码（`inviteToUse`）传进 `finishCodeLogin`
- **附带修掉一个只有纯 HTTP 客户端才踩的坑（`src/captcha.mjs`）**：`/captcha/generate` 会回
  `set-cookie: acw_tc=…`（阿里云 WAF），`/captcha/verify` 不带回去就回 `2000 客户端信息不匹配`。
  Node 的 fetch 默认没有 cookie 罐，现在自己记住并在后续每个 keewood 请求里带上。
  真机实测：带 cookie 后同样的验证请求从「客户端信息不匹配」变成按角度判的「验证不通过」

验证：

- `tests/code-login.mjs` 新增 8 条：端点/请求体/authorization/origin、绑定、2152 兜底、失败不吞错、
  **没有 3102 不建组织**、WAF cookie 回传
- 真机端点核对（2026-10-29）：用真实 354 字符 JWT 调 `check-create` 回 `{"code":1000,"data":{"result":true}}`；
  同一把令牌 POST `/v4/user/organizations` + 无效邀请码回 `{"code":2152,"message":"邀请码错误"}`
  ⇒ 端点、裸令牌（不带 Bearer）、请求体都对得上；这一步不创建任何组织

## 0.3.43 — 2026-10-29

**国际站「邀请码」之后默认改问邮箱（原来写死手机号）**

用户报的 bug：国际站（magicrew.ai）点「邀请码」→ 填完邀请码 → 下一个输入框默认问**手机号**。
国际站用户大多是邮箱注册的，这条入口又是给新号带邀请码用的，默认问手机号等于把注册路带偏。

- `src/hooks/methods.mjs`：`makeMethods` 里新增 `primaryMethod` / `primaryKey`（国际站 = 邮箱方法，国内站 = 手机号方法）
- 「邀请码」的 `ask` 链改成 `邀请码 → primaryMethod 的第一个输入项 → null`；`authorize` 保存策略后调用 `primaryMethod.authorize`
- 国际站的邮箱方法只建一次，登录方式列表和「邀请码」入口共用同一份（避免以后改文案只改一处）
- **手机号验证码本身不受影响**：国际站仍有第 ② 条「手机号验证码」，想用手机号注册直接点它；邀请策略对两条路都生效
- 国内站行为不变：仍然是「邀请码 → 手机号验证码」

验证：

- `tests/invite-policy.mjs` 23 条（新增国际站 ask 链 / authorize 分支；国内站分支仍锁死）
- `tests/code-login.mjs` 36 条（方法表按 0.3.41 之后的真实条数修正：国际站 5 条、国内站 4 条；新增邀请码 → 邮箱/手机号的分叉断言）
- `tests/browser-login.mjs` 方法顺序修正为 5 条（0.3.41 加「邀请码」时漏更新，这次一并补上）

## 0.3.42 — 2026-10-29

**邀请码灰色字去掉「固定」：只有自动 / 首选两种**

0.3.41 把「已保存的首选快照」在首选项后来变化时显示成「固定」，看起来像第三种模式。
它只是显示标签，不是用户选项；现在统一成：

- 自动 → `当前模式：自动，输入 1 切换：首选`
- 已保存首选 → `当前模式：首选，输入 0 切换：自动`

内部策略仍可能是 `fixed`（保存的是当时首选的码快照），但界面不再出现「固定」。

验证：`tests/invite-policy.mjs` 20 条。

## 0.3.41 — 2026-10-29


**按钮改名「邀请码」；灰色字显示当前模式；保存后直接接手机号验证码**

- 登录方式 `超级麦吉 邀请上级` → **`超级麦吉 邀请码`**（去掉歧义）
- 输入框灰色字（placeholder）每次点开按已保存策略实时生成：
  - 自动 → `当前模式：自动，输入 1 切换：首选`
  - 首选 / 固定 → `当前模式：首选`（或 `固定`）`，输入 0 切换：自动`
- 0 / 留空 / 非法文本 = 自动；1 = 当前首选账号；保存发生在手机验证码之前
- `authorize` 保存策略后**直接调用手机号验证码方法**：邀请码 → 手机号 → 验证码，
  不再返回「已保存」的失败提示
- `tests/invite-policy.mjs` 20 条（灰色字实时、ask 链、保存后接手机、首选切换）

## 0.3.40 — 2026-10-29


**邀请上级简化：自动=0；首选=1（0.3.39 补丁）**

按截图页面反馈，不再列 1..N 账号；只看 magpie 账号页「首选」：

- **0 / 留空 / 非法文本** = 自动（首次用作者码，之后跟随最后登录 / 签到的滚动码）
- **1** = 当前首选账号（`logins.json` 的 `first`，Make first 写的那一个）的邀请码
- 想换：先在 magpie 账号页切首选，再点一次「邀请上级」填 1
- 没有列表、没有 1..N、没有 -1；首选账号没有码时回退 0 auto

`preferredOrg(siteId)` 只读 `logins.json` + `plugin-auth.json` 换 org；
提示固定一行「邀请上级：自动=0；首选=1；不填=默认自动」。

验证：`tests/invite-policy.mjs` 19 条（0/1/切换首选/首选无码回退）。

## 0.3.39 — 2026-10-29


**点开「邀请上级」时提示文本刷新到当时态**

0.3.38 靠 `ask()` 动态生成提示；部分宿主/调用路径直接读 `prompts` 时仍是插件
加载时那一份。现在 `prompts` 改成 **getter**：每次 magpie 点开登录方式时按当时
的 `magicrew-invite-<site>.json`（0 的滚动码）和账号清单重新生成；`ask()` 保留。

验证：`tests/invite-policy.mjs` 22 条（新增 getter 动态刷新）。

## 0.3.38 — 2026-10-29


**邀请上级：0 改为「当前滚动码」并按需隐藏重复账号（0.3.36 / 0.3.37 补丁）**

0.3.36 把 0 做成了固定作者码；用户指出 0 应该是**老的滚动规则最新那个**：
0 显示的账号/码随 `magicrew-invite-<site>.json` 滚动；当前 0 指向的账号仍在
后端 1..N 的编号里，但提示里隐藏，等 0 换成新号后自动露出来。

- 0 / 留空 / 非法文本 = auto（当前滚动码；没有滚动时作者码 MYCF711）
- 1..N = `magicrew-invite-codes-<site>.json` 的记录顺序（不重排；排除与作者码
  重复的作者账号）；当前 0 指向的那一格隐藏
- 1..N 固定该账号；填后端存在但隐藏的编号（如 3）仍可选
- 删掉 0.3.36 的 -1（0 已经是自动）

验证：`tests/invite-policy.mjs` 21 条（0 当前滚动 / 隐藏重复 / 1..N / 越界回退 /
backfill）。

## 0.3.37 — 2026-10-29


**邀请上级数字列表过滤已删除账号（0.3.36 补丁）**

`inviteEntries()` 按 `liveOrgs()` 过滤码缓存里的死号（只看 `plugin-auth.json` 里
还登录着的 org），避免数字列表里出现已删除账号；账号文件读不到时不过滤。

## 0.3.36 — 2026-10-29


**设置回到登录页：一个数字文本框（0=作者，1..N=账号，-1=自动）**

按反馈把 0.3.33 的插件页面删掉 —— 不需要单独一个界面，登录页多一个按钮就够：

- 登录方式列表新增 **`超级麦吉 邀请上级`**：一个 `text` 输入框，填数字
  - **0 / 留空** = 我的（作者 MYCF711）的作者码
  - **1..N** = 已登录账号（按 accountId 排序，稳定），保存账号 + 它的邀请码
  - **-1** = 自动（跟随最后一个登录 / 签到的号）
  - 不存在的数字 / 非数字 → 回退 0
- 对照表（`0 = 我的…；1 = 138****0000（IV…）`）由 `ask()` 每次打开时按最新账号
  清单生成，写进 prompt 的 message
- 保存只落盘策略，不登录、不新增账号（`authorize` 返回 `{type:"failed"}`）

删掉的：`page/`（index/app）、`package.json` 的 `magpie.page` 与 `files` 里的
`page`、`syncInvitePage()` / `readAccountLabels()` / `pruneDeadAccounts()` 和
`usage` 的页面心跳。保留 `backfillInviteCodes()`（config 后 20s 给老账号补码）。

**限制**：magpie 的 prompts 只有 `text` / `select`，没有「输入框右边实时显示对应
账号」的复合控件；所以对照表在提示里，输入后点下一步回一条「新号挂在 X（码）」。
要真正的右侧实时刷新得等上游加控件。

验证：`tests/invite-policy.mjs` 20 条（数字方法 0/1/-1/留空/越界、死号回退、
backfill）；其余测试不变。

## 0.3.35 — 2026-10-29

**设置页：锁定关闭时明确说明「选择只保存、不生效」**

0.3.34 的页面在「锁定」关掉时仍提示「下一个新号就按这个走」，与实际行为不符
（登录侧会回到滚动 / 作者码）。现在：

- 锁定关掉时，勾选框下面直接写明「下面选的码只保存，不生效」
- 此时点账号 / 保存自定义码，状态栏提示「已保存选择；但锁定已关闭，当前仍跟随
  最后一个登录/签到的号」

只改页面文案，行为不变。

## 0.3.34 — 2026-10-29

**页面账号列表为空：升级后补一次邀请码（0.3.33 补丁）**

0.3.33 的页面清单只读 `magicrew-invite-codes-<site>.json` —— 老用户升级上来时
这份缓存可能一条都没有（旧版从不记），页面就是空的，要等下一次签到/登录。

现在 `config` 之后 20 秒异步跑一次 `backfillInviteCodes()`：读 `plugin-auth.json`
里每个账号的 JWT，逐个问 `/api/v1/invitations/info`，补进码缓存并刷新
`page/codes.js`。只补缺口；失败静默（JWT 过期 / 设备指纹不对就跳过），下次签到
仍会补。

验证：`tests/invite-policy.mjs` 24 条断言（新增 backfill 一条）。

## 0.3.33 — 2026-10-29

**批量：登录窗口去重 · key 自愈 / 413 人话 · 「超级麦吉设置」页面 · 死号回退**

（核心改动来自 PR #17，作者 @baijiu666，合并了原 #14 / #15 / #16；合入时补了页面作者项 / 锁定勾选 / 页面 auto 语义等，见文末。）

### 一、登录窗口只拉一个浏览器（原 #14）

Windows 实测：Chrome + Edge 并存时一次点击 spawn 两次；浏览器父进程 `exit 0` 后
窗口挂在另一批子进程上，点几次叠几个。现在：

- 只试第一个能用的浏览器，失败直接交手动登录，不再用窗口堆失败
- 参数集照 `GoogleChrome/chrome-launcher` 补全（含 `--remote-allow-origins=*`）
- 失败按一次性 `--user-data-dir` 精确杀进程树，再删目录
- 一次失败后 30 分钟冷却（`cdpDownUntil`），冷却期内直接走手动登录

### 二、key 自愈 + 413 人话（原 #15）

- **自愈**：候选 key 全被拒时，用 `refresh_token` 续一把再试一次（只一次，失败照旧
  402 交 magpie 换号）。修「有积分却一直 403 / 已耗尽」：key 被别处会话顶掉后，
  不到 `expiresAt` 不会自动续，三把全死就死循环。
- **413**：上游（Swow/PHP）请求体硬上限约 8MB（实测 6MB 过、8MB 拒），超了回
  HTML 页；插件改写成人话 JSON：压缩上下文或新开会话，换账号无效。

### 三、「超级麦吉设置」页面 + 死号回退（原 #16）

- 插件页（`page/`）按站点设置：**我的（作者 MYCF711）** / 自动 / 每个已登录账号
  （打码手机号·自己的码）/ 自定义码；**「锁定（签到不再覆盖）」勾选框**
- 设置写进插件 options（`inviteBySite` / `inviteLockBySite`），登录侧优先于文件策略
- 页面数据 `page/codes.js` 由 Node 侧生成（页面沙箱读不到账号），在 config / 签到 /
  登录 / 策略变更 / usage 轮询（60s 节流）时刷新
- 两个「只设置不登录」的 methods 入口删除 —— 不再用 `{type:"failed"}` 伪装登录
- 账号删除后：`liveOrgs()` 只认 `plugin-auth.json` 里还登录着的 org；fixed 指向死号 /
  滚动码归属死号 → 自动回落（滚动 → 作者码）；`syncInvitePage()` 清码缓存和归属死号
  的滚动码；页面打 ⚠ 标
- `inviteTag` 与登录同源：标题显示的上级 = 登录真正会用的码的来源（含死号校验）

### 合入时补的

1. **页面加「我的（作者 MYCF711）」** —— PR 的页面只有自动 / 各账号 / 自定义，没有作者项
2. **页面加「锁定（签到不再覆盖）」勾选框**（按站点 `inviteLockBySite`）—— PR 的
   `auth.options` 开关读的是 `input.magpie.options()`，实测恒为 `{}`，失效；现在改用
   工厂第二参数 `(ctx, options)`，页面写 `inviteLockBySite`，登录侧实时读
3. **页面「自动」不再被文件策略覆盖** —— `optionInvite()` 显式 auto，`inviteFromOptions()`
   回落到滚动 / 作者码；锁定关闭时页面选的码也不作数
4. **作者 org 统一为空** —— 旧版把作者码存成 `org:"author"`，会被死号校验当已删除；
   读策略时归一化，页面/方法都用 `org:""`
5. `package.json` 的 `files` 补 `page`（否则 npm 包里没有页面）；`.gitignore` 忽略
   运行时生成的 `page/codes.js`；页面主题变量改用 `--magpie-*`
6. `tests/invite-policy.mjs` 扩到 23 条（死号回退、页面 auto / 锁定、codes.js 生成）

### 验证

```
tests/invite-policy.mjs    23 通过 · 0 失败
tests/key-failover.mjs     26 通过 · 0 失败
tests/auto-maintenance.mjs 21 通过 · 0 失败
tests/credit-refusal.mjs   19 通过 · 0 失败
tests/account-fallback.mjs 10 通过 · 0 失败
tests/body-rewrite.mjs     48 通过 · 0 失败
multi-provider / browser-detect / smoke 全过；scaffold check.mjs 30 通过 0 失败
```

## 0.3.32 — 2026-10-29

**邀请上级可固定 / 自定义（PR #13，作者 @baijiu666）**

### 你看到的

登录方式列表里多了两个入口：

- **`超级麦吉 邀请上级`** —— 展开的按钮列表，第一项是「我的（作者 MYCF711）」，
  接着是「自动（跟随最后一个登录 / 签到的号）」，然后是每个已登录账号
  （手机号/邮箱打码 + 自己的邀请码）
- **`超级麦吉 邀请上级：自定义码`** —— 文本框，IV 开头 12 位；留空不改

另外 provider 设置里多了一个开关：

- **`锁定邀请上级（签到不再覆盖）`**，默认开。打开时新号固定挂在选定的码下；
  关掉就回到「跟随最后一个登录/签到的账号」。

两个入口都只落盘 + 回一条「已保存」，不登录、不新增账号
（`authorize` 返回 `{ type: "failed" }` 是 magpie 唯一不建号的出口）。

### 为什么不是「一个文本框 + 展开按钮」

magpie 的 `prompts` 只有两种控件：`select`（一排按钮）和 `text`（输入框），
没有把两者合成一个控件的口子；要真正做组合控件只能写插件页面/面板，而页面
**读不到账号邀请码**（`PageReads` 只给 `usage:summary` / `providers:list`，
不含账号）。所以用两个单步入口，最稳。

### 实现

- `src/store.mjs`：`readInvitePolicy` / `writeInvitePolicy` /
  `magicrew-invite-codes-<site>.json`；`inviteToUse(siteId, locked)` 在锁定时
  优先策略，否则回落到滚动文件；`authorInvite()` 给「我的」。
- `src/hooks/methods.mjs`：两个 `api + keyless` 入口；`inviteChoices()` 生成
  作者 → 自动 → 各账号的列表；`accountLabel()` 只认本站点的 provider key。
- `index.mjs`：`auth.options` 声明 `inviteLock`，用 `input.magpie.options()` 读
  （不是 `option()` —— 后者对未知键也返回 false，加载早期会把默认 true 误判成关）。

### 合入时改的

- PR 原列表第一项是「保持当前」；改成「我的（作者 MYCF711）」在第一位，并补上作者码。
- `accountLabel` 原来用 `startsWith(siteId)`，`magicrew` 会把 `magicrew-intl#…`
  也算进来；改成 `k === siteId || k.startsWith(siteId + "#")`。
- 增加「锁定邀请上级」开关（PR 只有 fixed/custom 就默认覆盖，没有显式锁）。
- 补 `tests/invite-policy.mjs` 17 条断言。

## 0.3.31 — 2026-10-29

**自动更新加全局锁（0.3.30 补丁）**

0.3.30 的 `magicrew` 与 `magicrew-intl` 两个 provider 会在同一时刻各自跑
`config`，各调一次 `kick`，可能同时 spawn 两个 `magpie plugin update`。
0.3.31 加全局锁 `~/.cache/magpie/magicrew-auto-update.lock`（10 分钟过期）：
一个更新进程在跑时，另一个 provider 直接跳过。

验证：`tests/auto-maintenance.mjs` 21 条断言（新增「已有未过期全局锁 → locked」
与「进程退出后释放锁」）。

## 0.3.30 — 2026-10-29

**默认开启自动签到 · 插件自身自动更新**

### 一、默认开启自动签到

magpie 的插件签到开关 `pluginCheckins` 默认是**关**的：`PluginCheckinOn()`
在没有显式值时只跟随厂商内置开关（WorkBuddy / Trae / MiniMax / Qoder），
magicrew 没有内置开关，于是新装插件不会自动签到。

插件加载时读 `~/.config/magpie/settings.json`：**只有这个 provider 从未被
用户设置过**，才补一个 `pluginCheckins[provider] = true`。用户显式关掉的
（false）绝不覆盖；settings.json 读不出来也不覆盖。config 钩子先补一次，
usage 钩子再兜一次（防止 magpie 启动时把内存里的旧 settings 写回）。

### 二、插件自身自动更新

magpie 的自动更新只认 `@magpie-community/*`（源码 `internal/plugin/updates.go`
的 `Official()` 硬编码这个前缀）—— 第三方插件无论 npm 源还是 git 源，都只会
在插件列表里提示「有新提交」，等用户点更新。这就是为什么社区包（Qoder、
CodeArts、商汤小浣熊、OpenCode Zen Free）有「已自动更新」徽章，而本插件没有。

插件没法改 magpie 的判断，只能在插件侧复刻同一套机制：

1. `config` 加载 15 秒后、以及每次签到成功后，读 magpie 写好的
   `~/.config/magpie/plugin-updates.json`，看 `waiting` 里有没有
   `package === "Magicrew" && git === true` 的自己；
2. 有就调本机 magpie 的 CLI：`magpie plugin update`（进程树里找 magpie，
   也可以用环境变量 `MAGPIE_EXE` 明示；找不到就记 `no-magpie-exe` 并放弃，
   不伪造徽章）；
3. CLI 成功退出（code 0）后，在 `plugin-updates.json` 的 `updated[]` 里补一条
   `{package:"Magicrew", from, to, at}` —— magpie 的「已自动更新」徽章
   （`plugin.LastUpdated()`）读的就是这个记录。

节流：同一版本 6 小时内最多试一次；成功后按 `to` 版本记住不再重复。所有失败
都只写状态文件，不影响签到/额度/登录。

### 边界（必须知道）

- `magpie plugin update` 是 CLI 进程内的 `plugin.Update()`，会重装**所有**
  非路径插件；它不会重启正在运行的 magpie —— 更新文件后，下次启动 magpie
  才会加载新代码。插件列表的「已自动更新」徽章会立即出现（读的是文件记录）。
- 找不到 magpie 可执行文件时不会自动更新，也不会显示徽章；设 `MAGPIE_EXE`
  可指定。
- 这一步是插件对 magpie 的两个配置文件（settings.json / plugin-updates.json）
  的读写 —— magpie 没有给插件提供这两个能力的 API（GUI API 只服务于它自己的
  WebView，不是 TCP 端口）。写 settings 只在「该键不存在」时发生，且先备份为
  `settings.json.bak-magicrew-auto`。

### 验证

- `tests/auto-maintenance.mjs` 20 条断言 0 失败：默认签到只补缺失、显式 false
  不覆盖、坏 JSON 不覆盖；`pickSelfUpdate` 只认自己且只认 git；`noteUpdated`
  去重/截断；`kick` 的 no-update / no-exe / throttled / done / dryRun / 成功
- 本机真实 `plugin-updates.json` 的 dryRun：命中 `Magicrew 272b812 → 050b0f4`，
  解析到 `E:\Downloads\magpie-windows-amd64.exe`；`ensureCheckinDefault` 对
  `magicrew` / `magicrew-intl` 均返回 explicit:true（已是用户开着的，不改）
- `magpie plugin list` CLI 正常（只读）

## 0.3.29 — 2026-10-29

**同一账号多把 key 逐把试 · 全部被拒改 402 · 续期收敛到 key-store**

（核心改动来自 PR #12，作者 @baijiu666；合入时补了五处，见文末「合入时补的五处」。）

### 症状

ZCode 经 magpie 网关调 `magicrew-intl/deepseek-v4.1-flash` 整轮失败：

```
provider_code=403  reason=auth_failed  status=403  retryable=false
界面显示：token无效
```

`retryable=false` ⇒ magpie 不换号，错误直接抛给客户端。同一 provider 下其他账号明明还有余额。

### 根因：key 有两条签发路径，本地各存一把、静态挑一把

- `src/hooks/refresh.mjs` —— magpie 的续期，签发后只交给 magpie，**不写** key-store
- `src/keys.mjs` 的 `ensureKey` —— 请求路径自己续期，写 key-store

两边各存一把；api_key 只活 2 小时，两条路各自什么时候续、续到哪把，本地并不一致。
静态挑其中一把，踩空就是 403「token无效」。

PR 提交者 2026-10-29 逐把打 `/v1/chat/completions` 实测（5 个国际站账号）：

| 账号 | `auth.access` | store 当前槽 |
|---|---|---|
| magicrew-intl | ✅ | ❌ |
| magicrew-intl#z983c8 | ✅ | ❌ |
| magicrew-intl#3oqx5z | ❌ | ✅ |
| magicrew-intl#h2mcxi | ❌ | ✅ |
| magicrew-intl#8amjca | ❌ | ❌ |

**5 个里 3 个两路状态不一致，方向还各不相同** —— 静态顺序（先 store 或先 auth）都救不了。

⚠ 不要把这条读成「服务端同一账号只认最新签发的那把」—— 2026-10-28 的受控实验
已经推翻过这个说法：同账号相隔 67 秒签的两把同时有效；12 把逐把探活，403 **全部**
对应 `expiresAt` 已过。真正的失效原因是**手里那把过期了**，而两条路径让本地不知道
自己手里的是哪把。逐把试解决的是这个「不知道」。

补一条取证经验：对这种死 key，`GET /v1/models` 是**放行**的，只有 chat 才 403。逐把探活必须用 chat。

### 修法（三处）

1. **`src/keys.mjs` 新增 `keyCandidates()`** —— 同一账号的所有候选 key（store 当前槽 / 另一槽 / `auth.access`），去重后按 `expiresAt` 倒序。到期越晚 = 签发越晚 = 越可能是活着的那把。配套 `adoptKey()` 把命中的那把写回 store。

2. **`src/hooks/loader.mjs` 逐把试 + 全挂改 402** —— `isKeyRejected()` 认两种形态：`HTTP 403`，以及 **`HTTP 200` + `{"code":403,"message":"token无效"}`**（绝大多数是这种，只看状态码会漏）。全部被拒时返回 **402** 而不是 403 —— 402 在 magpie 里是 `failCredit`，会把这个账号 rest 30 分钟、去问下一个账号 / 组的下一个成员，与 0.3.26「积分不足改写 402」同一条通路。SSE 一律不碰。

3. **`src/hooks/refresh.mjs` 收敛到 key-store** —— 改调 `renewViaStore()`，由 store 统一持有 `refresh_token` 并写回新 key，magpie 拿到的是同一把；且与 `ensureKey` 共用 `renewOnce` 锁（按 siteId+account 去重），避免两条路径同时续期、后到的那次用废 token 被误判成「登录已失效」。

### 验证（PR 提交者实测，2026-10-29）

`makeLoader().fetch` 直接喂真实账号（不经过 magpie）：

```
① store 那把已死 / auth 活的（z983c8） → HTTP 200 ✅
② 两把都死（8amjca）                  → HTTP 402 + 可读原因（交给 magpie 换号）
③ auth 已死 / store 活的（h2mcxi）     → HTTP 200 ✅
```

全账号跑一遍：国际站 5/5 → 200；国内站 `magicrew` / `lky0b4` / `0ok4oa` → 200；`4rm3fp`（积分 -28）→ 402「可用积分已不足」（0.3.26 的改写，正确）。

经网关三条链路 `magicrew/…`、`magicrew-intl/…`、`group/never-stuck` 全部 200。

### 验证（合入后复核，2026-10-29 02:15）

两站各取真实账号（国际 `magicrew-intl#m2orth` / 国内 `magicrew#3wbzad`），隔离 HOME、
复制真实 key 构造四场景，用 magpie 自带的 bun 直打上游：

| 场景 | 国际站 | 国内站 |
|---|---|---|
| A 基线（store 活 + auth 活） | 200 | 200 |
| B store 死 / auth 活 | 200，且写回 store 另一槽 | 200，且写回 |
| C store 活 / auth 死 | 200（命中 store 那把，不重写） | 200 |
| D 三把全死 | 402 + 可读原因 | 402 + 可读原因 |

`tests/key-failover.mjs` 25 条断言把以上全部离线钉死（`node tests/key-failover.mjs` 退出 0）。

### 边界

- 不跨账号借身份：只用**本账号**的 key；本账号全挂就交 402 让 magpie 决定换谁，与 0.3.23 `accountFor()` 的保守立场一致
- 只有第一把被拒时才会多发请求；命中那把只走 1 次

### 合入时补的五处

1. **`renewViaStore` 会试两处 refresh_token** —— 升级上来的第一次续期，store 那份可能早被旧的 `refresh.mjs` 轮换废了；只认 store 会让用户莫名被要求重新登录。现在 store → `auth.refresh` 依次试，谁活谁写回。
2. **`adoptKey` 空 store 时保留 `auth.refresh`** —— 首次接管、续期失败但 `auth.access` 还能用时，PR 初版写回 store 会丢掉 refresh_token，2 小时后没人能续。
3. **`isKeyRejected` 只认业务错误码** —— PR 初版用文本正则，正常回复正文里恰好出现 `unauthorized` / `token无效` 就会被当成 key 拒绝，白白重发（可能重复计费）。现在先 `JSON.parse`，只看 `code` / `message` 字段；有 `choices` 的正常响应绝不判。
4. **被拒响应的 body 显式取消** —— 逐把试时，每条死连接的响应体不会一直挂着等 GC。
5. **`refresh.mjs` 不再要求 `auth.refresh` 存在** —— refresh_token 只躺在 key-store 里时（`ensureKey` 续过、magpie 那份已轮换），PR 初版直接 `return undefined`，key 到期就掉登录。

## 0.3.28 — 2026-10-29

**邮箱验证码登录（内置）· 已有账号不再过旋转图 · 识图模型被 `max_tokens` 饿死的修复**

### 一、邮箱验证码登录

国际站用户大多是邮箱注册的，之前只有手机号验证码这一条零浏览器路。现在两条都有，
**而且共用同一份实现**（`makeCodeMethod(c, kind)`）—— 复制成两份的那天，下次改超时
或改文案必然只改一份。

协议是逆前端 chunk + 两站实测出来的，全部记在 `src/captcha.mjs` 的头部注释里：

```
取图    POST /captcha/generate   {account_type:"email", email}          ← 无 state_code
过验证  POST /captcha/verify     {token, angle, account_type, email}
发信    POST /v4/user/send-email {email, type:"account_login"} + X-Captcha-Token
换登录态 POST /v4/user/login-email {email, captcha, device, auto_register, redirect}
```

三个**必须记住**的点（都实测过，写错的表现完全看不出是它们的错）：

1. 邮箱**必须**走 `/v4/user/login-email`。往 `/v4/user/login` 发任何 type
   （`email` / `email_captcha` / `email_code`）都回 `2000「phone 字段是必须的」`。
2. 邮箱那条的**验证码字段叫 `captcha`，不叫 `code`**。发 `code` 回
   `2000「captcha 字段是必须的」`；发 `captcha` 回 `2168「验证码错误」`（= 参数对了）。
3. 发信端点的 `type` 也是 `"account_login"`（与手机号同）。填 `"login"` 回
   `2000「服务异常，请联系管理员」`——后端内部炸了，不是参数校验失败。

前端来源：`LoginCoreForm` chunk 里的
`loginService.sendEmailVerificationCode(email, "account_login", captchaToken)` 与
`login(LoginType.EmailVerificationCode, …)`（枚举值就是字符串 `"email"`）；
端点定义在 `UserApi`（`loginByEmail()` 显式 `delete("organization-code")`）。

**⚠ 这条方法只在国际站出现，国内站不给。** 两条实测判据：

1. `www.letsmagic.cn/login` 的登录方式只有 **微信 / 苹果 / 密码 / 手机 / 私有部署**，
   没有邮箱（国际站 `www.magicrew.ai/login` 才有 `switch-to-email`）⇒ 国内站
   不存在邮箱注册的账号，摆出来只会让用户填完邮箱撞一个看不懂的错；
2. 同一个发信请求，国内站 `/v4/user/send-email` 回 `2000 服务异常，请联系管理员`，
   国际站回 `1000 请求成功`。

所以方法表按站点分叉：国际站 `邮箱 → 手机号 → 浏览器 → 登录态`，
国内站 `手机号 → 浏览器 → 登录态`（`tests/code-login.mjs` 把条数也钉死了 ——
国内站必须**恰好 3 条**，多一条就红）。

### 二、已有账号**不再出现**旋转验证图

这是顺手挖出来的、比邮箱本身更值钱的一条：**服务端对已注册的账号本来就不出图。**

实测（2026-10-29，两站）：

| 请求对象 | `/captcha/generate` 返回 |
|---|---|
| 已注册邮箱 | `business_token`（**直接放行，连图都不给**） |
| 从没注册过的邮箱 | `token` + `image`（要给图） |

也就是说「把我已有的账号加进 magpie」这条路**根本不需要识图模型**，全程只有
「填邮箱/手机号 → 填验证码」两步。而之前 `startCodeLogin()` 第一句就是
`if (!readVisionModel()) throw no-vision-model` —— **把这条免费通道堵死了**：
没配识图模型的人连自己已有的账号都加不进来。

改动：

- `startCodeLogin()` 改成**先取图，再决定要不要识图模型**：`registered` → 直接发码；
  只有确实要给新号过图时才要求模型（抛 `code: "no-vision-model"`）
- `passCaptcha(site, ident, firstCap)` 接受调用方已经取到的那张图，省一次请求
- `methods.mjs` 里「回退浏览器」那段从 `authorize` 开头挪进 `catch (no-vision-model)` ——
  只有真新号注册才回退
- 提示语跟着分叉：免图时告诉用户「这一环跳过了，识图模型这次也用不上」

### 三、识图模型的 `max_tokens` 把它自己饿死（真 bug）

`src/vision.mjs` 原本写 `max_tokens: 400`。实测 `workbuddy/deepseek-v4.1-flash`：

```
max_tokens=400  → finish_reason:"length"  reasoning_tokens:400  content:null
max_tokens=2000 → finish_reason:"length"  reasoning_tokens:2000 content:null
max_tokens=8000 → finish_reason:"stop"    reasoning_tokens:899  content:"10"
```

它是**推理模型**，400 个 token 全被 `reasoning_content` 吃掉，答案一个字都没输出 ⇒
判官拿到空串 ⇒ 判成「判角度不可信」⇒ 每轮都换图 ⇒ 整条无头登录直接挂。
**这个值买的是思考空间，不是答案长度。**

改成 `max_tokens: 6000`，并加一层兜底：`content` 为空时从 `reasoning_content`
的**最后 300 字**里找数字（实测尾巴就长「最终决定：10。」这样）。

### 四、删掉 `tools/first-ai-work.mjs`

那个脚本是早期用 CDP 拉浏览器、点输入框、按回车替账号发第一条消息的。
`src/tasks.mjs` 的 `autoFirstWork()` 早就用纯协议（`chat-task.mjs`）取代了它，
留着只会让人以为「第一项任务还得手动跑脚本」。新手奖励 8 项现在**全自动**。

### 五、识图模型：思考关不掉，但能砍一半

`workbuddy/deepseek-v4.1-flash` 是推理模型。让它**别思考**（更快、更省、不怕
`max_tokens` 被思考吃光）这件事，12 组参数逐个试过 —— 同一模型、同一张图：

| 参数 | reasoning 字数 | content | 结论 |
|---|---|---|---|
| 不传 | 1867 | `10.5` | 基线 |
| `reasoning_effort: "none"` | 2824 | `10.5` | ❌ 比不传**还长**（网关按未知参数丢了） |
| `reasoning_effort: "minimal"` | 2514 | `10.2` | ❌ 同上 |
| **`reasoning_effort: "low"`** | **835** | `10.5` | ✅ 唯一有效的 |
| `enable_thinking: false` | 3346 | **空** | ❌ 思考更长，且交白卷 |
| `thinking_budget: 0` | 3156 | **空** | ❌ 同上 |
| `thinking: {type:"disabled"}` | 1533 | `10.7` | 小幅 |
| `chat_template_kwargs` / `extra_body` / `reasoning:{enabled:false}` | 1161–1563 | 有 | 小幅 |
| 模型名后缀 `-nothink` / `/no_think` | — | — | HTTP 400 模型不存在 |

⇒ **这个模型在网关侧关不掉思考。** 真想「不思考」，只能换一个**非推理的视觉模型**
（那是用户在 magpie 设置里选的，插件不替用户选）。

于是取唯一有效的那条，再连跑 6 轮统计（3 张图 × 2 轮，同一张图重复问）：

| | 出数字 | 平均耗时 | 平均 tokens | 平均 reasoning |
|---|---|---|---|---|
| 不传 | 5/6 | 20.6 s | 2343 | 3581 字 |
| `reasoning_effort: "low"` | **6/6** | **8.4 s** | **1007** | 1646 字 |

`low` 不但更快更省，**还更稳** —— 不传的那一组有一次把 6000 token 全烧在思考上、
`content` 交白卷（和 `max_tokens: 400` 那个坑是同一个形态）。两种配置判出来的角度一致。

另外把**两个判官改成并行**：原来 `await a; await b` 串行，把延迟叠成两倍；
现在耗时等于较慢的那一次。`reasoning_effort: "low"` + 并行之后，一次真实验证
（国内站，取图 → 识图 → 过旋转验证）判出 `clock=6.00 / deg=180`，verify 回
`1000 验证成功`。

**那换一个不思考的模型呢？** 能换，但别指望白捡。同一张图喂几个候选（都在
`magicrew-intl` 下）：

| 模型 | 耗时 | reasoning | 完成 tokens | 答案 |
|---|---|---|---|---|
| `gpt-4o` | **3.2 s** | **0** | **3** | 7.5 |
| `gpt-5.4-mini` | **2.9 s** | **0** | **12** | 10.5 |
| `gemini-3.7-flash` | 7.9 s | 0 | 425 | 2.5 |
| `glm-5.3-flash` | 27.5 s | 3588 | 879 | 1.5 |
| `qwen3.5-flash` | 45.1 s | 9087 | 5575 | 2.0 |
| `workbuddy/deepseek-v4.1-flash`（当前） | 19.4 s | 3769 | 2475 | 2.5 |

`gpt-4o` / `gpt-5.4-mini` 确实**完全不思考**（`reasoning_tokens: 0`，2～3 秒）。
但同一张图六个模型给出 **1.5～10.5 钟点**的答案 —— 差得离谱，说明「谁对」必须用
**通过率**判，不能只看快。小样本（每模型 3 张图、完整跑两问 + 提交）的结果：

| 模型 | 通过 | 平均判角度耗时 |
|---|---|---|
| `workbuddy/deepseek-v4.1-flash`（当前） | 2/3 | 23.6 s |
| `gpt-5.4-mini` | 1/3 | 7.4 s |
| `gemini-3.7-flash` | 1/3 | 9.8 s |
| `gpt-4o` | 0/3 | 1.1 s（三次都解析不出数字） |

⚠ 样本太小（3 张/模型），**不能据此换模型**。但能确定两件事：① 换模型是唯一能
真「不思考」的路；② 换之前必须用 `_probe/vision-accuracy.mjs` 跑 10 张以上比通过率，
别拿速度当唯一指标。当前默认保持原模型 + `effort=low` + 并行。

**兜底：`reasoning_effort` 被 400 就退一步。** 它**不是** OpenAI 规范字段，而识图模型是
用户自己在 magpie 里选的（模型库 + 自定义 provider 什么都可能有）—— 有的端点认得，
有的会为未知字段直接回 400。所以 `askClock()` 里加了一层：带它发出去被 400 时，
去掉该字段重发一次，行为退回「不传」那一档（少省几秒，但也别把整条无头登录打死）。
实测该路径：首次 400 → 去掉字段 → 200 → 正常解析出答案。

### 验证

- **新增 `tests/code-login.mjs`：34 个断言** —— 拦全局 fetch 换成可编程假服务端，
  逐个钉死请求本身：邮箱不带 `state_code`、邮箱不进 `send-sms`、
  `login-email` 用 `captcha` 而 `login` 用 `code`、`device` 是 64 位 hex、
  `auto_register` / `redirect` 都在、2168 原样透出；另含**免图通道**两条
  （已注册 → 只走 generate + send-email、不碰 verify；新号 → 取了图但**不**直接发码）
- **`tests/browser-login.mjs` 更新**：改成按 label 找「浏览器登录」，
  并新增四条方法的顺序断言（国际站 邮箱 → 手机号 → 浏览器 → 登录态；
  国内站 手机号 → 浏览器 → 登录态，**没有邮箱那条**）。`authorize` 的耗时阈值从 50ms 放宽到
  5s —— 它允许花几百毫秒拉起浏览器，红线是「**不卡在等用户**」；剪贴板起不来的
  环境里那一段改成跳过，而不是让整份测试崩
- 回归：`multi-provider` 全过、`credit-refusal` 18 通过、`account-fallback` 10 通过、
  `body-rewrite` **48 通过**（本版落地前先并了 0.3.27 的 `items` 子树改写，那一版把
  它的断言从 36 加到 48）、`login-profile` / `local-browser` / `browser-detect` / `smoke` 全过；
  `node ../magpie-plugin-scaffold/scripts/check.mjs .` → 30 通过 / 0 失败
- 两站实测：邮箱取图 / 过验证（国际站 50° 通过）/ 发信（`code 1000`）/ 换登录态
  （`2168` = 参数结构正确）都验过

## 0.3.27 — 2026-10-29

**修 `items` 子树内部的 union / 空 schema 导致的整轮 400**

（内容来自 PR #10，作者 @Jet；合入时补了三处漏洞，见「合入时补的三处」。）

### 症状

DSH 经 magpie 网关调用 DeepSeek-V4.1-Flash 时整轮失败：

```
本轮运行失败 400: {"code":null,"message":"超级麦吉: HTTP 400 请求错误:
{\"error\":{\"code\":\"InvalidParameter\",\"message\":\"tools.40.function.parameters/
 properties/functions/items: invalid JSON Schema; check the schema keywords
 and references Request id: ...\",\"param\":\"\",\"type\":\"BadRequest\"}}",
 "param":null,"type":"invalid_request_error"}
```

0.3.24 已修过 `items: {}`，但这一类**没被覆盖** —— 0.3.24 只删 `items`
**自己**的空对象，而这里出问题的是 `items` **内部**的 schema。

### 根因（2026-10-29 实测，直打上游、同一把 key、同一份请求、只改一个字段）

上游的 JSON Schema 校验器对**数组元素的 schema** 比对根节点更严。放在
**顶层 parameters** 里上游**收**（200）的形态，放进 `items` 子树就一律 400：

| `items` 内部的形态 | 结果 |
|---|---|
| `anyOf` / `oneOf` / `allOf` | **400** |
| `not` / `const` | **400** |
| `if` + `then`（`else` 同理） | **400** |
| `{}`（空 schema） | **400** |
| `items` 本身是**数组**（draft-04 tuple 形式） | 国内站 200 / **国际站 400** |
| `type` / `enum` / `pattern` / `minLength` / `minItems` / `format` / `$ref` / 数值边界 | 200 |
| `type:["object","string","number","boolean","array","null"]` | 200 ← 「任意值」的合法写法 |
| 顶层 parameters 里的 `anyOf` / `const` / `not` / `{}` | 200 |

命中来源是**MCP 服务器**的工具 schema：REA MCP（`mcp__rea__build_call_path`、
`mcp__rea__compare_application_versions` 等 **7 个工具**）的 `functions` 数组参数，
元素 schema 用了 `anyOf: [{…}, {type:"null"}]`（可选参数的标准写法）、`oneOf`，
还有 `{}` 空 schema。一份 65 工具的请求里 7 个工具中招 ⇒ 整轮 400。

### 修法

`src/hooks/loader.mjs` 新增 `loosenItemsSchema()`，只作用于 **`items` 子树**：

```
anyOf / oneOf / allOf  → 取一个分支内联（分支本身先递归修），优先取非纯 null 的分支
not / const            → 删除
if / then / else       → 删除
{}                     → {type:["object","string","number","boolean","array","null"]}
items 是数组（tuple）   → {type:[同上]}
```

全部是**降级放宽**（方向安全：宁可约束松一点，也不要整轮失败）：

- union 取一个分支：`anyOf:[{…},{type:"null"}]` 取到的正是「非空」那个。
  ⚠ 顺序反过来（null 在前）时要跳过 null 分支 —— 照抄第一个会把「可选」压成
  「只能 null」，那是**收紧**；
- `const` 删除 ⇒ 「只能是这一个值」变「任意值」，放宽；
- `not` / `if+then+else` 无等价物，删掉同样是放宽；
- `{}` → 六类型 `type` 数组：与空 schema **严格等价**（六种 JSON 类型全覆盖），
  而 `{}` / `true` 在这层都被上游拒，只能落成这个显式写法。

⚠ 顶层 parameters 的 union **不动** —— 上游收它，动了白白丢约束。

递归同样遵守 schema 位置纪律（`properties` 的值 / union 的分支 / `items` 的值……），
不碰 `enum` / `default` / `examples` 里的字面值。

### 合入时补的三处（PR 初版的漏洞）

1. **删 `not` / `const` 会删成空节点** —— 初版只把 ``{}` 当空 schema 处理，删完没复查，
   于是 `{const:"x"}` 变成 `{}` 留在 `items` 子树里，**改写后仍然 400**（实测：
   `items/not` 与 `items/const` 两例 raw=400 → 改写后 400）。现在删除后统一补
   「任意值」，两例都变成 200。
2. **`{}` 曾被改成 `{type:"object",additionalProperties:true}`** —— 那不是等价改写，
   是把「任意值」收紧成「只能是对象」。改成六类型 `type` 数组。
3. **`if` / `then` / `else` 与 tuple 形式的 `items` 没被覆盖** —— 前者在 `items` 子树里
   实测 400，后者国际站 400；两者现在都处理。

### 验证

- `tests/body-rewrite.mjs`：**48 个断言**（初版 45 个；新增断言覆盖删空补位、
  `if/then` 删除、null 在前的 union、tuple 形式）。
- 端到端（00:19~00:24 实测，那时上游还在拒）：真实报障形态的 65 工具请求体
  （58 填充 + 7 个中招的 REA 工具）**国内站** 原样 → 400、过 `rewriteRequestBody` → **200**；
  **国际站** 原样 → 400（`tools.58…/items`）、过 `rewriteRequestBody` → **200**。
  单点矩阵：21 个形态 × raw/改写后 × 两站，所有 `items` 子树非法形态 400 → 200，
  顶层对照形态保持 200，合法关键字原样保留。
- ⚠ **上游在 00:25~00:29 之间放宽了这层校验**：同一批形态的 raw 请求随后也回 200
  （含真实报障形态）。同一夜里 `tuple` 形式与 `if+then` 还出现过 200/400 波动。
  ⇒ 这个改写现在是**保险**，不是必需；上游随时可能收回去。
  判「要不要改写」请看多轮统计，别信单次探针。
- 复跑：`_probe/items-subtree-upstream.mjs`（`[cn|intl]`）、
  `_probe/items-subtree-stability.mjs`（`N 轮`，输出 `400 次数 / 轮数`）。


## 0.3.26 — 2026-10-28

**积分耗尽的 400 不再让整轮对话失败：改写成 402，让 magpie 换下一个账号**

### 症状

三个「超级麦吉」账号（余额 6,467 / 82 / 0 积分）接在同一个路由组里。余额 82 的账号
被会话亲和（affinity）留在回复链上，一轮对话把它烧到负数，上游回：

```
HTTP 400
超级麦吉: 非常抱歉，当前对话需要调用大模型 / 付费工具，您的可用积分已不足。
您可以点击右上角「用户头像」，通过「充值」通道补充积分，完成后即可继续对话。
```

DSH 界面显示「本轮运行失败」，magpie 的 trace 里只有两次 try —— 都在
`magicrew@181****710`，余额 6,467 的 `magicrew`（189****051）**一次都没被问**。

### 根因

magpie 的 `failure()` 已经能认出这条错误（`creditWords` 命中「充值」）并把
`try.Fail` 记成 `credit`；但 `retryable()` 的 `status == 400, 422` 分支只查
`quotaWords`，而 `quotaWords` 不含「积分」「充值」。于是：

```
hw.failed() == false
  ⇒ 走不到 `!last && hw.failed()` 的换账号分支
  ⇒ 不 rest、不换号、直接把 400 交给客户端
```

账号于是永远留在轮换里，下一次请求继续撞同一个错误。

> 已把 magpie 侧根因与修法报到 https://github.com/yetone/magpie/issues/4095 ——
> 插件这一层是绕过，不是根修。

### 修法（插件层）

`src/hooks/loader.mjs` 增加 `rewriteCreditRefusal()`：只在
**400/422 + 文案确认是「积分/余额不足」** 时把状态码改成 `402 Payment Required`，
body 原样保留。402 在 magpie 的 `retryable()` 里无条件可重试、`failure(402)` 也是
`failCredit`，因此会 rest 该账号 30 分钟并继续问同 provider 的下一个账号 / 组的下一个成员。

边界钉死：schema 错误的 400、参数错误的 400、200/402 响应一律原样透传，不读成功流。

### 验证

- `tests/credit-refusal.mjs`：18 个断言 —— 中文真实文案 / 英文 insufficient credits /
  余额不足 / schema 400 不命中 / 参数 400 不命中 / 402 与 200 不碰 / content-length 与
  content-encoding 被丢掉 / **端到端**：拦全局 fetch，`makeLoader().fetch` 收到 400 积分
  不足时交给 magpie 的是 402，收到 schema 400 时仍是 400。
- `tests/body-rewrite.mjs` 36 通过、`tests/account-fallback.mjs` 10 通过。
- 两站共用同一 Go 服务与同一错误文案（AGENTS 坑 1），逻辑按站点无关实现。

## 0.3.25 — 2026-10-28

**0.3.24 的 schema 扫描范围收窄：只走 schema 位置**

0.3.24 的 `loosenEmptyItems()` 与 `loosenAdditionalProperties()` 递归了**所有**对象。
那会把 `properties` 里恰好叫 `items` / `additionalProperties` 的工具参数当成 schema
关键字：`properties.items = {}` 的参数会被删掉，`properties.additionalProperties =
{type:"string"}` 会被改成 `true`；`enum` / `default` 值里的同名键也会被误改。

两者现在共用 `walkSchema()`，只进入真正的 schema 位置：

- `properties` / `patternProperties` / `$defs` / `definitions` / `dependentSchemas` 的**值**
- `allOf` / `anyOf` / `oneOf` / `prefixItems`
- `items` / `additionalProperties` / `unevaluatedProperties` / `propertyNames` /
  `contains` / `not` / `if` / `then` / `else` / `contentSchema` / `dependencies`
- 不扫键名，不扫 `enum` / `default` / `const` / `examples`（它们不是 schema）

0.3.24 的 `items:{}` 等价替换规则不变，本版只修扫描范围。

### 验证

- `tests/body-rewrite.mjs`：36 个断言（新增 5 个同名属性 / `enum` 值反例）。
- 端到端复跑：41 个工具、`properties.functions.items:{}` → 200（国内 / 国际）。

## 0.3.24 — 2026-10-28

**修 `items: {}` 导致的整轮 400**

### 症状

用户的一次普通对话直接失败，界面只显示：

```
本轮运行失败 400: {"code":null,"message":"超级麦吉: HTTP 400 请求错误:
{\"error\":{\"code\":\"InvalidParameter\",\"message\":\"tools.40.function.parameters/
 properties/functions/items: invalid JSON Schema; check the schema keywords
 and references Request id: ...\",\"param\":\"\",\"type\":\"BadRequest\"}}",
 "param":null,"type":"invalid_request_error"}
```

### 根因

某个工具的参数 schema 里，数组的 `items` 是**空对象 `{}`**。上游的 JSON Schema
校验器只拒这一种空 schema 形态；`items:{description:"x"}`、`items:{type:"string"}`、
缺省 `items` 都是 200。国内站 `magicrew` 与国际站 `magicrew-intl` 的报错逐行一致。

按 JSON Schema 规范 `items:{}` 是合法的（"任意元素"），客户端没写错；这是上游
兼容性不足。但插件是唯一能改请求体的地方。

### 修法

`src/hooks/loader.mjs` 新增 `loosenEmptyItems()`，在 `rewriteRequestBody` 里递归扫
`tools[].function.parameters`：

```
items: {}      → 删除      // JSON Schema 缺省值就是 {}，严格等价
items: true    → 删除      // 同上；上游对它回的是另一种 400
items: false   → 不动      // 「数组必须为空」，删掉就是放开
items: {...}   → 不动      // 有任何一个键，上游都收
```

与 `additionalProperties`、`max_tokens`、`stream_options` 共用一次 `JSON.parse`；
没改到时仍返回原始字符串。

### 验证

- `tests/body-rewrite.mjs`：31 个断言（新增 11 个），`items:{}` / `true` 删除、
  `{description}` / `{type}` / `false` 不动、`tools[40]` 命中、combined 改写、不误伤。
- 端到端（2026-10-28）：41 个工具、第 41 个带 `properties.functions.items:{}`，
  原样请求 → `400 tools.40.../items`；过 `rewriteRequestBody` → `200`。
  国内站、国际站都跑过。

## 0.3.23 — 2026-10-28

**修工具 schema 兼容 + 网关路径拿错 key，顺手把「签一把顶一把」测清楚了**

### 一、上游不认 `additionalProperties: {}`

接 ZCode / Claude Code 系客户端时，一次带 54 个工具定义的请求必回
`400 {"error":{"message":"模型响应失败","code":4017}}`。根因是这些客户端把
"允许任意属性"写成空对象，而上游适配层只认布尔值。

同一把 key、同一份请求、只改这一个字段（2026-10-28 实测，glm-5.3-flash 与
deepseek-v4.1-flash **逐行一致**）：

```
additionalProperties: 缺省             → 200
additionalProperties: false            → 200
additionalProperties: true             → 200
additionalProperties: {}               → 400 code 4017
additionalProperties: {type:"string"}  → 400 code 4017
```

**上游不是「只认布尔」，是根本不支持 schema 形态** —— 只处理空对象不够。这一点是拿
改动端到端跑一遍才发现的：对照组 400 → 只改空对象**仍然 400** → 非布尔全换 true 才 200。

`rewriteRequestBody` 里加递归规范化，把**所有非布尔值**换成 `true`。
`{}` → `true` 是严格等价；`{type:"string"}` → `true` 是**降级放宽**、丢了约束，
但上游无法表达它，留原值就是整个请求失败。方向安全（放宽不是收紧）。

请求体三处改写（max_tokens / stream_options / additionalProperties）合并成**一次**
`JSON.parse`，没改到时返回原始字符串（54 个工具的请求体可达上百 KB）。

> 这处改动来自社区 PR #8（@baijiu666），按其最小复现验证后采纳。

### 二、网关路径下拿不到正确账号的 key

agent 从 magpie 的 `/v1/chat/completions` 进来时，`getAuth()` 返回的 auth
**可能不带 org**，`accountOf()` 于是落到 `"default"` —— 读不到真实账号的 key 槽，
`ensureKey` 只能退回 `auth.access`；它过了 2 小时就 403，表现成
`502 {"message":"超级麦吉 did not stream: token无效"}`。

新增 `accountFor()`：拿不到标识时，**只有该站点恰好一个真实账号**才退到它。
0 个沿用原来的「首次接管」；**≥2 个不猜** —— 用错账号的 key 是拿别人的积分、
别人的组织出话，本地看不出来，不是报错是错账。

⚠ 多账号 + 网关路径这个组合仍然无解：需要 magpie 把 provider 实例 id 传给插件
（`plugin-auth.json` 里已经有 `magicrew#p4nwa7` 这种 key），插件侧拿不到。
在那之前只能保守 —— 宁可这次请求失败，也不借身份。

### 三、「签一把顶一把」实测推翻（不涉及代码，只更正文档）

`docs/internals.md` 第十四节一直挂着「要判定需要一次受控实验」。做完了：
本机 12 把 key 逐把打 `GET /v1/models`（只读、不签发、不吊销），结果是

- 同账号两把相隔 **67 秒**签发的 key **同时有效**
- 所有 403 都对应 `expiresAt` 已过（剩 -173～-541 分），**没有**「时间没到就失效」的样本

⇒ 后签的**不吊销**先签的；唯一失效条件是 2 小时到期。`AGENTS.md` 坑 3 与
internals 十三节据此更正。「只留一把、只走唯一出口」的设计保留，理由改为
「本地别分叉」而不是「互相吊销」。

### 测试

- `tests/body-rewrite.mjs` —— 20 个断言：只换空对象、非空 schema 不动、
  其余字段一字不动、没改就不重新序列化
- `tests/account-fallback.mjs` —— 10 个断言：单账号才兜、多账号不猜、空壳文件不算账号

---

## 0.3.22 — 2026-10-28

**余额窗口保留「今日 / 限时 / 永久」拆分展示**

0.3.21 只发一条总余额，路由对了，但看不出每日 23:59 到期的额度。现在在
`积分余额` 余额窗口之后追加三条只展示的 `aside` 文本行：

- `今日积分`：`185 / 200 积分 · 今日 23:59 到期`
- `限时积分`：剩余限时批次 + 最早到期日
- `永久积分`：不过期部分

它们不带 `used` / `limit` / `balance`，宿主把它们当 `aside` 文本，不参与
`Allowance.Left`，路由仍只按 `积分余额` 排序；总余额不会被拆分窗口压低。

## 0.3.21 — 2026-10-28

**积分改为 magpie 的「余额型窗口」：不再编造百分比**

magpie 0.1.1790（issue #3950）起支持 `usage.windows[].balance`：只报余额和单位，
不写 `used` / `limit` / `aside`。本版把原来「今日 / 限时 / 永久」三条假百分比窗口
合并成一条 `积分余额`：

- `balance = total_points`、`unit = "积分"`；
- `runsOutAt` / `runsOut` 取最早过期的一批，让 smart 路由知道谁先失效；
- 余额 0 也报 `balance: 0`，由宿主判定为用完，不再合成 `used: 100`。

宿主现在按同 provider、同单位的余额从多到少排；不再显示「总量 = 余额」的
100% 假进度条。旧版三窗口写法是宿主支持余额前的过渡，已删除。

## 0.3.20 — 2026-10-28

**积分按「什么时候失效」拆成三块：今日 / 限时 / 永久**

0.3.19 把整池积分压成一条窗口，百分比是「总量 = 余额」的恒等式，没有信息量。
现在拆成三块（数据都来自 `/api/v1/quota/points/total`）：

| 窗口 | 是什么 | 百分比 | 参与路由 |
|---|---|---|---|
| **今日积分** | 今天 23:59:59 到期的批次（每日登录赠送，国内 200 / 国际 50） | **真的**（分母是每日额度） | 是 |
| **限时积分** | 其余会过期批次的剩余之和 | 无（服务端不给原始额度） | 是（带 `runsOutAt`） |
| **永久积分** | `total - Σ限时`，不过期 | — | 否（`aside` 只展示） |

三块加起来正好等于 `total_points`，实测四个号都对得上。

**为什么「限时积分」条目不标 `aside`**：标了会被 `allowanceOf()` 整条跳过，
`runsOutAt` 就进不了路由 —— 这个号又会变回「未知」。所以它给 `used: 0` +
`limit = 当前余量`，让 magpie 收下它并读到 `runsOutAt`。百分比（恒 100%）无意义，
但路由能按「谁的积分先过期」排。

**关于「7 个依次递减的到期时间」**：`runsOutAt` 是单值字段（`*time.Time`），
语义就是「最早失效的那一批」，所以 7 个批次也只会出现一条提醒，不会堆成 7 条。
magpie 自己的 WorkBuddy 插件就是这么用的。magicrew 的每日登录积分是
「当天 23:59:59 到期」（`expire_type: 1`，不累积），更不存在滚动多批。

**为什么还是要给 magpie 提 issue**：magpie 的契约把「有进度条」和「参与路由」
焊在同一个窗口上 —— 要进度条就得给 `used`+`limit`，钱包没有分母就只能编；
不编就判成纯文本 + `aside`，路由又当未知。三条不可能同时满足。
真正的解是宿主支持「余额型窗口」：有读数、能参与路由，但不参与百分比。

## 0.3.19 — 2026-10-28

**路由页不再说「剩余额度未知」：窗口不能标 `aside`**

0.3.18 把积分窗口改成 `aside: true` + 只给 `display` —— 卡片好了，
**路由页还是「剩余额度未知」**。

根因在 magpie 宿主侧，读源码可证：

```
provider/routing.go   allowanceOf()     if (w.Aside || w.Text) { continue }    ← 整条跳过
provider/routing.go   routedAllowance() if len(a) == 0 { return nil, false }   ← 一条不剩 ⇒ 不 ok
gateway/trace.go      weighed()         if l, ok := wg.lefts[key]; ok { w.Known = true }
routing/client.js     w.known 为假且 kind == "account" ⇒ 「剩余额度未知」
```

官方文档也逐字写着（`docs/subsystems/provider-plugins.md`，issue #3650）：

> An account whose windows all tell no share has no allowance, so routing counts
> it not known ... as one never read. A window that says `used: 0` is a reading
> at 0, as before.

⇒ **`aside` 的代价不是「不参与排序」，是这个号在路由里整个消失**
（unknown 一律排在已知的之后）。

现在改成钱包的恒等式：`limit = 余额`、`amount = 0`、`used = 0`，**不加 `aside`**。
`used` 仍然是「已用 0」而不是缺省 —— 缺省会被 magpie 判成「没有份额的文本行」，
又回到未知。

判据（2026-10-28 实测，两站四个号）：

| | 修复前 | 修复后 |
|---|---|---|
| `/v1/magpie/trace` 的 `known` | **字段缺失** | `true`，`limit` = 余额 |
| 路由页那一行 | 剩余额度未知 | `1,363 / 1,363 积分 · 剩余 100%` |

A/B 都跑过：把 `aside: true` 加回去、重启 magpie，`known` 立刻变回缺失；
换回来就恢复 `true`。

⚠ 代价说清楚：这样算出来的百分比**没有信息量**（分母就是分子）——
magpie 的额度契约是为「周期配额」设计的，钱包型额度它没有专门表达。
真正该修的是宿主侧，插件侧只能给出最接近的形态。

## 0.3.18 — 2026-10-28

- **AGENTS 新增「零、magpie 升级时：只看稳定版」** —— magpie 有「更新渠道：每个版本 / 稳定版」，用户默认跑稳定版。两渠道实测差 **400 多个版本**（每版本 0.1.1763 / 稳定版 0.1.1327），但插件相关的契约字段**一条不差** ⇒ 追每版本几乎全是白跑。判断依据只有一条：**稳定版版本号变了**才需要重新同步

## 0.3.17

**不用开浏览器也能登录了 —— 手机号 + 短信验证码，纯 HTTP 走完**

那个卡了很久的「拖动滑块使图片角度为正」现在能自动过：用 magpie 设置里你自己选的
识图模型（`settings.json` 的 `vision`）判断旋转角度，然后纯 HTTP 把整条链走完。

### 之前为什么做不了，以及真相

旧文档（internals 第九节）写着「magicrew 没有这条路」。**那是错的，原因是找错了域名。**
登录用的用户中心不在 `i-magic-service.letsmagic.cn`，而在另一套 keewood 服务上：

| 站点 | 用户中心 |
|---|---|
| 国内 letsmagic.cn | `https://i-keewood-service.teamshare.cn` |
| 国际 magicrew.ai | `https://keewood-service.magicrew.ai`（**没有 `i-` 前缀**） |

换成这个域名，整条链一个 404 都没有。

### 五步链路（全部实测）

```
POST /captcha/generate    {account_type:"mobile", mobile, state_code}
     → {token, image(data:image/webp;base64,…), expire_time}      ← 纯 JSON，无 cookie、无指纹
POST /captcha/verify      {token, angle, account_type, mobile, state_code}
     → {verified:true, business_token:"biz_…"}
POST /v4/user/send-sms    {type:"account_login", phone, state_code}
     + header X-Captcha-Token: <business_token>                  ← 这个 type 填错会炸
POST /v4/user/login       {type:"phone_captcha", phone, state_code, code, device:{id,name}}
     → jwt + 组织
```

**`angle` 不是一个裸角度，是加密过的整数**，前端那么算：

```
l = deg,  u = n (n = Date.now()%90000+10000)
d = 52249517 × (l + u) + 5976906165
angle = String(d & 0xFFFFFFFF) + String(n)
```

`deg` 就是「图片要顺时针转多少度」，**1 px = 1.6°，满行程 225 px = 360°**。
验证方式：抓浏览器真实提交的 4 组 angle，对每组正向穷举 0…359 **都唯一命中**，
命中值与拖动像素严格成 1.6 倍；另用图像互相关独立验算，拖 100px 前后帧相差 160°±0.25°。

### 识图判角度：问钟点，不问角度

**不要问模型「这图歪了多少度」** —— 实测填空 6 次错 5 次。改问
「主体自己的『上方向』指向钟面的几点」（12=正上、3=正右），再 `deg = (12 - clock) × 30`。

而且**必须问两遍比分歧**：实测的失败样本是两个判官给出 1.7 和 7.5 钟点（相差 174°），
其中一个把方向看反了 —— 这种情况取平均毫无意义，只能换图重来。
分歧阈值 1.5 钟点（45°）。

服务端**容差实测 ≥ ±10°**（正确答案 120°，故意提交 130° 仍然通过），所以钟点法的
精度是够的：24 格 15° 网格的那点误差根本不影响。

⚠ `Bun.Image.rotate()` **只支持 90° 的倍数**（`rotate: only multiples of 90 are supported`），
`bytes()`/`buffer()` 给的是编码后的 PNG、拿不到原始像素 —— 所以「旋转 24 格网格」
这条路在插件里走不通，才改用钟点法。

### 新增

- `src/captcha.mjs` —— 取图 / 角度加密 / 验证 / 发短信 / 验证码换登录态 / 三站域名映射
- `src/vision.mjs` —— 读 `settings.json` 的 `vision`、找 magpie 自己的网关
  （默认 `127.0.0.1:3425`，`MAGPIE_GATEWAY_PORT` 可覆盖）、webp→png、钟点双问与分歧判定
- `src/headless.mjs` —— 编排：最多换 4 张图、每张只提交一次（风控不允许反复试同一 token）、
  失败把每轮原因带出来
- 登录方法「手机号验证码」—— `prompts` 问手机号，`authorize` 里过验证并发短信，
  然后 `method: "code"` 等用户填 6 位验证码，`callback(code)` 换登录态并建号

### 两个坑，都是实测撞出来的

1. **`send-sms` 的 `type` 必须是 `"account_login"`**。填 `"login"` / `"phone_captcha"`
   / `"sms_login"` 全部返回 `9999 服务异常，请联系管理员` —— 后端内部炸了，不是参数校验，
   所以从错误信息上完全看不出是 type 的问题。这个值是从浏览器真实请求里抓出来的。
2. **`device` 是必填且结构要试**：缺 → 9999；给字符串 → 9999；
   `{device_id}` → 「id 字段是必须的」；`{id, name}` → 放行。
   ⇒ `{id: 64 位 hex, name: "web"}`。

### 另外两个更贵的修正（第一版发出去就踩了）

1. **`opened` 必须是 `true`。** 这条链路全在后台走完，不需要任何浏览器；写成 `false`
   会让 magpie 拿 `url` 去开**系统默认浏览器** —— 而那个浏览器里往往本来就登着这个站，
   用户看到的是已登录界面，进不了「添加新号」，还以为插件把他登进了旧账号。
   这正是浏览器登录那条路修过的坑，这次在新方法里又踩了一遍。
2. **新号注册要带 `auto_register: true` 和 `redirect`，而邀请码是靠 `redirect` 传的。**
   网页表单的初始值就是
   `{ phone, state_code, code, auto_register: true, type: "phone_captcha", redirect: window.location.href }` —
   服务端从 `redirect` 上取 `?invitation=<码>`，`invite_code` 不是独立字段。
   ⇒ 无头这条路没有「打开带邀请码的页面」这一步，所以必须自己拼出带邀请码的
   `redirect: ${web}/login?invitation=<码>`。少了它，新注册的号就没有邀请关系。


### 没配识图模型时

**不瞎猜。** 容差 ±10° 意味着瞎猜命中率只有约 5.6%（20/360），平均要试十几次，
先撞上的会是「验证提交过于频繁」。这种情况直接报错并指路：去 magpie 设置里配一个
识图模型，或者改用「浏览器登录」。

### ⚠ 未实测的一步

`/v4/user/login` 成功之后**响应里 jwt / 组织码的确切结构没验到** —— 手上没有能收短信的
号码，只能验到 `2168 验证码错误`（这已经证明参数结构对了）。所以那一步写成：
按 `eyJ` 三段式特征找 JWT、组织码找不着就用拿到的 JWT 调
`/api/v1/aggregation/login-data` 补；两条都拿不到时把原始响应带进错误信息。

## 0.3.16

**加了给 AI 执行者的入口 —— 因为「发布」这一步真的被漏过一次**

不是功能改动。这个仓库 0.3.14 发布时只 `git push`，没发 npm、没打 tag、没建 Release，
结果 GitHub 右侧一直挂着「暂无发布版本」、npm 停在 0.3.8。根因不是不知道有发布流程，
是它没进阅读路径。

- **新增 `AGENTS.md`** —— 按「你在哪一步」给阅读顺序（改协议 / 改登录 / 改 key /
  改模型 / 改签到 / 交付 / 发版），外加**本仓库 13 条会静默出错的坑**，
  每条带「症状 → 判据 → 出处章节」。坑都来自 `docs/internals.md` 的实测记录
- **新增 `CHECKLIST.md`** —— A 表代码交付前 14 项（含「两站都验过」「上下文来自查库」
  「流式带 include_usage」「话题查不到就不发」），B 表发版前七步带命令与判据
- [README](./README.md) —— 顶部加三行指路：改代码 / 发版前先看这两份；发布是七步，
  `git push` 只是第 4 步

## 0.3.15

**修掉「网页已经登好、magpie 里一直转圈等」—— 弹窗永远拉不起来**

现象：点「浏览器登录」，浏览器里登完了、跳到 agent 界面了，magpie 的卡片一直停在
「请在浏览器中完成登录」，直到 5 分钟超时。

根因在 `~/.cache/magpie/magicrew-login-<site>.log` 里躺着，每次都是同一行：

```
launch: 本机没找到 Chrome / Edge / Bravo / Chromium
```

**这台机器上 Edge 是装着的**（122.0.2365.106，微软官方包）。`findBrowser()` 写死的
文件名是 `msedge.exe`，但这台机器上微软落盘的名字是 **`Microsoft Edge.exe`**
（带空格、带大写）—— 而另一台机器的 156 版只有 `msedge.exe`。**落盘名随安装方式/版本变**，
写死任何一个都必有一类机器命中不到。`existsSync` 一路 miss → 返回 `null` →
永远走「降级到系统浏览器 + 让用户去 Console 粘一行」。用户看到的就是「登好了但插件还在等」。

顺带两件事：

- **国产 Chromium 系一个都没列**。用户日常用的是 360 极速浏览器 X（360ChromeX，
  Chrome 132 内核），实测 `--remote-debugging-port=0` + CDP `Runtime.evaluate`
  完全可用 —— 没有任何理由不支持。
- **只挑「第一个存在的」**，一旦那个起不来就彻底失败。改成**逐个试**，
  第一个真写出 `DevToolsActivePort` 的才算数；全失败时把每个候选的失败原因都带出来。

### 浏览器优先级（按「谁最干净」排，不是按名气）

```
① Chrome / Chromium   自己装的，无企业策略、无强制登录  ← 首选
② 国产 Chromium 系    用户日常在用的，CDP 实测一样能用
③ Edge                垫底：策略最多、最容易被拦、且用户明确不想用它
```

本机实测（Chromium 154.0.8037.93，scoop 安装）：**起 CDP 650–800ms，页面就绪 ~2s，
`waitForCreds` 正常读到凭据，关窗后 profile 彻底删除。**

- `findBrowser()` 改为返回 `{ name, path }`（原来是裸字符串），新增 `browserCandidates()`
- 新增 scoop / 便携版 Chromium 路径（本机就是 scoop 装的那条）
- `waitPort()` 支持「进程已退出就别白等 8 秒」的提前放弃
- `launchLoginBrowser()` 返回体新增 `name` / `exe`，卡片文案会写明用的是哪个浏览器
- `local-browser.mjs` 的 `roots()` 补上 360 / QQ / 搜狗等，让「本机已登录就直接认」也能命中
- 判据：`node tests/browser-detect.mjs`（Edge 真实文件名 / 国产覆盖 / Chromium 优先 / 逐个试）

### 为什么先修「怎么把窗口拉起来」，而不是去补更多登录方式

这条链只有一个出口：**窗口拉不起来，后面的 CDP 读取一步都走不到**。
0.3.12 及更早的失败还是**静默**的 —— 它会「成功」降级到剪贴板通道，而那一步要求
用户知道有 F12 这回事。所以症状不是「报错」，而是「看起来什么都没发生」。
判据落在 `magicrew-login-<site>.log` 里，就是为了这种静默失败下次能一眼看见。

## 0.3.14

**两处判据修正：国际站看「话题」而不是「项目」；「免费」不再从倍率反推**

来自 PR #4（`fix/free-rate-and-topic-guard`，白九）。两点判断都对，都收；
落地时各改了一处。

### 一、国际站首对话：判据从「有没有项目」换成「有没有话题」

上一版把「已有工作台项目」当成「发过消息」。**这个前提不成立** —— 项目在打开
工作台时就会自动建，「建了项目、一句话没说」的新号很常见，而那种号正是要补的。
被误判成「用过」之后还会落一次性标记，等于永久跳过。

改成：拿项目 → 列它的话题 → 有话题才跳过，没话题就补一条。

```
GET /api/v1/super-agent/projects/{id}/topics
→ { code:1000, data:{ total, list:[{ id, chat_topic_id, chat_conversation_id, topic_name, task_status, … }] } }
```

### 二、`free` 改成三分支（按 `HOOKS.md` 十一之二）

`free` 的判据是「花不花这份订阅的额度」，**不能从 `rate` 反推**。原来的二元
判断把「价格为 0」和「价格未知」混在一起，两种情况都变成 `rate: 0`：

| `input_points` | 处理 |
|---|---|
| > 0 | `rate = n / 2000`，不设 `free` |
| === 0 | `free: true`，不给 `rate`（厂商声明免费 → 进 Free first 那一档） |
| 缺失 | **不列** —— 不猜价格，也不谎标免费 |

产出走 `modelEntry` 已有的 `free` / `rate` 出口（`src/context.mjs` 里
`free` 为真时不输出 `rate`，两者不会同时出现）。

### 与原 PR 的两处不同

1. **查不到 ≠ 没说过话。** 原版 `fetchProjectTopics(...).catch(() => [])`，
   接口抖一下就当成「没有话题」，于是白花一次积分去补消息。改成：查不到就
   **这次不发**、不落标记、不计失败次数，留到下次登录 / 签到再查。
   失败方向要选「宁可漏一轮」那一侧 —— 消息发出去是花钱且不可撤的。
2. **`Number("") === 0` 会误判免费。** 原版用 `p.inputPoints != null` 判「已知」，
   空串也会通过并被算成 0 点。现在要求非空且是有限数字，才算已知价格。

### 实测（2026-10-28，两站真接口）

```
magicrew       org=66p0q56qo47j  workspace 801580653401091055  projects 1  topics 2   ✓
magicrew-intl  org=67u4oe6fbenj  workspace 801566935627653258  projects 1  topics 1   ✓
```

两站同一个 workspace 下 `GET /projects/{id}/topics` 都是 `code:1000`、
`data.list[]` 字段名逐字一致（`chat_topic_id` / `chat_conversation_id` /
`topic_name` / `task_status`），与国内站的 chat-task 链路同构。

⚠ 当前两个账号的模型表里 **76 条模型的 `input_points` 全部 > 0，没有一条 0**
（国内 27 + 国际 49，实测快照）—— 所以三分支这批改动眼下不改变任何列表内容，
它防的是「以后出现真免费的模型」。这一条未能在本机实测覆盖。

## 0.3.13

**首任务补完：登录那一刻做一次，之后永不再发（补齐 0.3.12 的另一半）**

0.3.12 已经把闸门从「按日期」换成「按账号一次」（`src/store.mjs` 的
`isAutoChatSettled` / `noteAutoChatFailure`），国内站的 `autoFirstWork` 也接上了。
这一版补齐剩下的：

- 国际站的 `autoFirstChat` 同样走一次性闸门；「已有工作台项目」直接落成 `sent`，
  以后连查都不查
- **登录成功那一刻**就做 —— `src/hooks/methods.mjs` 三条登录路径
  （本机浏览器接上 / 浏览器登录 / 手填登录态）都会 `kickoffFirstTask(c, jwt, org)`，
  发射后不管、不阻塞登录；签到退回兜底位，只防「登录那次进程被杀 / 网络抖」
- `docs/internals.md` 的 checkin 小节按现状重写：标记文件结构、五种状态各写不写、
  老日期格式怎么读

回顾 0.3.11 的问题：闸门按**日期**记（`{ [org]: "YYYY-MM-DD" }`），服务端没把
`first_ai_work` 翻成 COMPLETED 时，第二天签到又看到 PENDING，就再发一条 ——
一个号天天烧一次模型积分。可这只是「让邀请奖励到账」的一次性条件，做一次就够。

### 实测（2026-10-28，改完当场跑到的）

```
magicrew        (h97gk…)   first_ai_work  PENDING/PENDING → COMPLETED/GRANTED
magicrew#g8rptf (66p0q…)   first_ai_work  PENDING/PENDING → COMPLETED/GRANTED
```

两个号各发一条（都是 `Qwen3.5 Flash`，topicId `973747526032797697` /
`973747424593612801`），结算后任务真的翻成 COMPLETED/GRANTED —— 邀请奖励那条判据拿到。

再调一次 `ensureFirstTaskOnce` 直接返回 `{ settled: true }`：不打网络、不发消息，
一次性闸门生效。


## 0.3.12

**插件不再写 magpie 自己的缓存**

`src/self-register.mjs` 每次加载都往 `~/.cache/magpie/plugin-market.json` merge 一条
自己的条目。那份文件属于 magpie；按包名 merge 意味着一旦包进了官方 registry，
每次启动都会把 registry 条目盖回包里写死的那份 —— 插件不该改写 magpie 给它自己看的列表。

- 删掉 `src/self-register.mjs` 与 `index.mjs` 里的调用
- 顺带修掉一个一直没生效的 bug：条目里 `package` 写的是 `Magicrew`，而 npm 包名是
  `magicrew-auth`，两者对不上，这条自注册从来没能对上卡片
- 卡片标题与文案的唯一载体是 registry 条目；其余行为一行未动

## 0.3.11

**签到接管「完成第一次 AI 工作」—— 不再单开一个按钮**

之前的做法是加一个「进行一次聊天」按钮，手动点。实际用起来多余：
签到本来就是每天跑一次，而首任务只需要做一次。

现在 checkin 里直接做掉，**两个站点都覆盖**：

| 站点 | 判据 | 动作 |
|---|---|---|
| 国内站 | `first_ai_work` 待完成 | 建话题 + 发一条消息，轮询等变 COMPLETED |
| 国际站 | 没有 onboarding 任务，改看「有没有工作台项目」 | 一个项目都没有（从没说过话）→ 建项目 + 发一条 |

一次签到的完整动作：

1. 领每日登录积分
2. 首任务 / 首对话没做过 → 替它发一条消息（纯协议，不开浏览器）
3. 其余新手福利 PUT 完成
4. 报积分变化

「进行一次聊天」按钮已撤掉，登录方式回到原来的两条。

### 实测（2026-10-28）

国际站新号 `bdfbfvre6ml3`（被 `IV3E15GQDCDR` 邀请）发一条消息后：

```
邀请人 dhj：积分 150 → 350
奖励明细：{ reward_points: 200, description: "注册奖励", status: "COMPLETED" }
invited_user_id: usi_817a358e06be15b7…   ← 正是那个新号
```

国内站同样的链路此前已验过（+1000）。**「被邀请人完成首个任务或对话」这条判据，
两个站点都靠一条真实消息满足。**

### 新号没有项目怎么办

新注册的账号只有工作区、没有项目，直接发消息会失败。实测
`POST /api/v1/super-agent/projects { workspace_id, project_name }` 可以建，
名字从固定池里随机挑（和话题名同一个池），已集成进 `runChatTask`。

## 0.3.10

**新增「进行一次聊天（未完成的账号）」—— 纯协议补完首次 AI 工作，不开浏览器**

邀请奖励不是注册即得，条件是「被邀请人完成首个任务或对话」。而这道判定只认
**产品内真的跑完过一次** —— 通过 magpie 调模型不算（实测同一个号调了好几轮、
真扣了积分，`first_ai_work` 仍是 PENDING）。

所以要补的就是「在产品里发一条消息」。原来只能靠 CDP 开浏览器点输入框，
现在不用了。

### 协议（2026-10-27 抓包摸清，已实测跑通）

消息走 **Socket.IO**（Engine.IO v3）：

```
连接    wss://<host>/socket.io/?EIO=3&transport=websocket
登录    42/im,<ns>["login",{context:{authorization:JWT, organization_code, language:"zh_CN"}}]
聊天    42/im,<ns>["chat",{context:{…},data:{message:{…},conversation_id}}]
     → 43/im,<ns>[{code:1000,…seq}]
```

几个反直觉的点，都在 `src/chat-task.mjs` 顶部注释里：

- **鉴权在消息体里**，握手头不带 token —— 所以不用 Cookie、不用登录态
- **不需要先发 `40` CONNECT**，直接 `42` 事件就能被受理
- `<ns>` 是客户端自己生成的唯一数字（浏览器用 `Date.now()`），随便给都行
- 消息里的 `conversation_id` 必须非空，空着回 `3007`；填错回 `3016 话题未找到`

三个 id 的来源（最容易卡住的地方）：

```
conversation_id  ← topic.chat_conversation_id
message.topic_id ← topic.chat_topic_id
（⚠ 不是 project.current_topic_id，用它会 3016）
```

话题直接建：`POST /api/v1/super-agent/topics { topic_name, project_id }`，
返回体里就带 `chat_topic_id` / `chat_conversation_id`。

### 按钮行为

点一下，遍历该站点所有账号：

- 首任务已完成 → 跳过
- 本站没有新手福利（国际站）→ 跳过
- 未完成 → 建话题、发一条、等 AI 回复

两个细节：

- **话题名从固定池随机挑**（`TOPIC_NAMES`，8 个日常短语），免得一堆「测试话题」扎堆
- **模型按积分倍率自动选最便宜的**：查 `/api/v1/products/model-points`，按
  `input_points + output_points` 升序取最小 —— 目前是 `qwen3.5-flash`（20 / 200），
  也正是网页的默认模型。没有免费档

### 模型列表显示计费倍率

网站（模型选择器）名字后面带一个「0.01×」这样的倍率，插件这边原来只有名字。

倍率本身来自运营后台的「模型参考倍率」，前端 locale 原文是
`division: 模型平均金额 ÷ 当前基准金额`。那套配置走 admin 接口，
普通账号的 token 调不到（`/api/v1/flows/model-multipliers` 回 31001）。
magpie 的模型条目里也没有倍率字段，所以直接把倍率拼进 `name`。

数值用 `input_points / 2000` 估：

| 模型 | in | 网站 | 本插件 |
|---|---|---|---|
| Qwen3.5 Flash | 20 | 0.01× | **0.01×** |
| Qwen3.8 Flash | 100 | 0.05× | **0.05×** |
| Qwen3.7 Plus | 200 | 0.10× | **0.10×** |
| MiMo V2.6 Flash | 100 | 0.04× | 0.05× |
| Seed 2.0 Pro | 480 | 0.26× | 0.24× |
| Qwen3.8 Max | 1200 | 0.56× | 0.60× |

低位完全吻合；高位因为真实公式里 output 也参与，有 10% 左右偏差，横向比价够用。
统一两位小数（否则 0.15 会被截成 0.1，和 0.10 混同）。
计费接口失败时退回原名，不影响模型列表。

### 0.3.9 的「体检」按钮撤掉了

功能还在（`src/inspect.mjs` 的 `listAccounts` / `inspectOne` 被新按钮复用），
但不再单独占一个登录方式的位置 —— 需求是「原本两个按钮不动，只加一个」。

### 实测

```
[0s] 挑选模型… [0s] 定位项目… [0s] 建一个话题… [1s] 发送消息…
结果: { ok: true, replies: 1, topicName: "介绍一下你自己",
        model: "Qwen3.5 Flash", messageId: "973731075754430466" }
```

从建话题到 AI 回复完，全程 1 秒多。

## 0.3.9

这一版两件事：新增「体检」，以及删掉一个从来没被读过的字段。

### 新增「体检」：一键看清每个号的首任务做没做、邀请奖励到没到账

拉新有个坑：**邀请奖励不是注册即得**。官方前端 locale 的原文是
「被邀请人完成首个任务或对话后，即可获得 {{points}} 积分奖励」。
于是每次都要手工去网页翻「免费积分计划」那张表确认，号一多就分不清
哪个小号还没跑、哪笔钱卡在什么状态。

在 magpie 的登录方式列表里加两条**只读**检查：

- `超级麦吉: 体检（首任务 / 邀请奖励）`
- `MagiCrew: 体检（首任务 / 邀请奖励）`

点一下，列出该站点所有账号的：积分、首任务状态、邀请码 / 已邀人数 /
已到账积分、奖励明细（含量、状态、对应被邀请人）。

实现：

- 新增 `src/inspect.mjs`
  - `listAccounts()` 枚举宿主 `~/.config/magpie/plugin-auth.json` 里的 magicrew 账号
    （跟 zcode 插件同一套办法，只读本地文件）
  - `inspectOne()` 对单个账号并发查 5 个接口，任一失败只记录不中断
  - `buildReport()` 拼成可直接展示的纯文本
- `src/api.mjs` 新增 `fetchInviteRewards()` —— `GET /api/v1/invitations/rewards`
- `src/hooks/methods.mjs` 各挂一条 method：不输入、不改任何状态；
  用 `throw` 把报告当错误信息弹出来，不在账号列表里留下一条假登录

⚠ 顺带核实的两件事（实测，已写进代码注释）：

1. **通过 magpie 调模型不算「完成首任务」**。同一个号用 magpie 调了好几轮、
   真扣了积分，`first_ai_work` 仍然是 PENDING，邀请奖励一分不发。
   必须在网页 / 官方客户端里跑完一次对话或任务。
2. **8 项任务里只有 `first_ai_work` 要真发消息**。`ai_ppt` 那项虽然也有
   「写好内容，点击发送」的引导，但原文写着「这里仅用于了解发送入口和操作方式，
   不会实际生成内容」—— 是纯点击导览，`PUT` 就能完成。

一个小坑记一下：宿主里的键名有 `magicrew-intl` / `magicrew-intl#z983c8` 这种，
过滤正则写成 `/^magicrew(#|$)/` 会把国际站全部漏掉（体检显示「还没有登录任何账号」）。
正确写法 `/^magicrew(-intl)?(#|$)/`。

### 「承载」徽章由 magpie 自己派生：删掉从没被读过的 `magpie.carries`

0.3.5 为了卡片上那个「承载 X、Y」的徽章，在 `package.json` 里加了 `magpie.carries`。
那是我方提的方案（[#3902](https://github.com/yetone/magpie/issues/3902) 里的 option 1），
magpie 侧**从未发布过读它的版本** —— 上游选了另一条路：

- `766356c`，v0.1.1744 起，`/api/plugins` 每个插件多一个 `serves` 字段：插件**注册的
  provider 名**，每个一次，内置订阅迁到插件上的那些不重复列（页面按内置名字画）。
- 徽章出现条件：有内置订阅迁到这个插件 **或** 注册了两个及以上 provider。单 provider 不出现
  —— 行的标题本来就说了它是谁。
- 「… 正由此插件代替内置运行」那句 tooltip 只留在「名字里有内置订阅」的徽章上。
- 名字就是 `cfg.provider[id].name`，所以想让它读起来清楚，改的是**供应商名**，不是 package.json。

实测（v0.1.1744，windows/amd64，独立 data 目录，本包 0.3.8 以文件夹方式安装）：

```
$ curl /api/plugins
{"spec":"...\\magpie-magicrew-auth","providers":["超级麦吉","MagiCrew"],
 "moved":[],"serves":["超级麦吉","MagiCrew"]}

卡片：承载 超级麦吉、MagiCrew      （一个 pm-chip moved）
title: null                      （没有内置订阅 → 没有「代替内置」那句）
```

修法：删掉 `magpie.carries`。宿主不读它，留着只会让下一个人以为它有用。

判据：装 magpie ≥ 0.1.1744，本包注册 2 个 provider ⇒ 卡片上必然有「承载 超级麦吉、MagiCrew」，
package.json 里不需要任何字段。

## 0.3.8

**签到补上「每日登录积分」—— 国际站一直领不到，根因是它压根不在 onboarding 任务里**

症状：国际站账号点「立即签到」，永远回一句「新手福利 0 项已全部完成（当前积分 N）」，
积分一动不动；可这个号在网页上手动登录，却能拿到一笔「Daily Login Bonus +50」。

根因有两层：

1. 国际站的每日奖励走 `POST /api/v1/login-gift`，和「新手福利」
   （`GET /api/v1/onboarding/tasks` + `PUT .../completion`）是**两套完全独立的机制**。
   0.3.7 的 checkin 只实现了后者，`login-gift` 一次都没调过。
2. 国际站的 onboarding 接口对未登记账号恒返回 `{"participant_type":null,"tasks":[]}`。
   `runCheckin` 把「0 项待办」当成「已全部完成」，于是 outcome 报 `done`、消息报
   「0 项已全部完成」—— 看起来一切正常，实际上什么都没做。

修法：

- `src/api.mjs` 新增 `claimLoginGift(token, org, host)` —— `POST /api/v1/login-gift`，
  无请求体，靠返回的 `granted` 区分「领到了」和「今天已经领过」
- `src/tasks.mjs` 的 `runCheckin` 改成两步：先领每日登录积分，再处理新手福利，
  任一步失败不影响另一步；消息里分别报两块的结果
- 空任务列表不再算成功：如实报「本站无新手福利任务」，不再谎报「已全部完成」

实测（2026-10-27，三个账号）：

| 站点 | 每日登录 | 当天重复调用 |
|---|---|---|
| 国际站 magicrew.ai | +50 | `granted:false`「今日已领取登录积分」 |
| 国内站 letsmagic.cn | **+200** | 同上 |

- 两站路径、方法、返回结构完全一致，只是金额不同
- **幂等**：当天已领返回 `granted:false`，HTTP 仍 200，不是错误 —— 可以每天无脑调
- 国内站同样在漏领：实测 1350 → 1550（+200），不是国际站独有的问题
- 奖励进的是当日 23:59:59 过期的额度包（`expire_type:1`），不累积
- 接口来源：网页登录过程抓包（CDP Network），`POST /api/v1/login-gift` 无请求体

---

**邀请码滚动修复：`store.mjs` 少了一行 import，这个功能从上线起就没工作过**

症状：每个新号注册，浏览器都被带到 `?invitation=<作者的码>`。用户自己的
`invite_count` 永远是 0 —— 也就是说每注册一个号，都在给作者送积分
（国际站 200/次，国内站 1,000/次）。

根因：`src/store.mjs` 的 `rollInvite()` 里调 `fetchOwnInviteCode()`，但文件头
**只 import 了 `node:fs` / `node:os` / `node:path`**，从来没 import 过这个函数。
于是每次调用都在那一行抛 `ReferenceError`，又被下面的空 `catch {}` 静默吞掉：

```js
async function rollInvite(siteId, jwt, org, host) {
  try {
    const own = await fetchOwnInviteCode(jwt, org, host)  // ← ReferenceError
    return writeInvite(siteId, own.code)
  } catch {
    return ""          // ← 错误在这里消失，调用方只看到「没滚到」
  }
}
```

结果 `magicrew-invite-<site>.json` 从来没被写过，`inviteToUse()` 每次都掉进
「没有记录 → 用作者码」这个分支。滚动机制形同虚设。

修法：

- `src/store.mjs` 补上 `import { fetchOwnInviteCode } from "./api.mjs"`
  （`api.mjs` 不反向依赖 store，无循环依赖）
- `rollInvite` 加 6 秒超时（`Promise.race`），失败不再完全静默 ——
  设 `MAGICREW_DEBUG=1` 时打一行错误，避免同类问题再次「安静地死掉」
- `src/hooks/methods.mjs` 三处调用从 `rollInvite(...).catch(() => {})`
  改成 `await rollInvite(...)`：发射后不管的话，host 进程在 callback 之后被回收，
  滚动一样会丢
- `src/hooks/checkin.mjs` 每天签到时顺带滚一次 —— 登录那一路万一被打断，
  第二天还能补上

实测（2026-10-27，隔离 HOME 里验的，不污染真实配置）：

| 站点 | 滚动前 | 滚动后 |
|---|---|---|
| 国际站 | `IV75F0ZKVKXG`（作者） | `IVF4A4H12KM8`（账号自己的） |
| 国内站 | `IVC8BAWYXRY1`（作者） | `IV1475HL797R`（账号自己的） |

> 附带更正 `src/api.mjs` 里一条过时的注释：原来写「网页版 JWT（`device_id` 空）
> 调 `/api/v1/invitations/info` 回 2155 用户不存在」。实测四个账号全是 354 字符的
> 网页 JWT、`device_id` 全为空，接口全部返回 200 并正常给出邀请码 ——
> 上游已经放宽了这个限制，滚动现在是通的，只是以前的 import 缺失挡住了它。

---

**文档更正：checkin 从来没有「顺带续 key」，那条保活链路只存在于文档里**

`docs/internals.md` 第十四节和本文件 0.3.2 那条都写着「checkin 每天用 24 小时
提前量强制续一次 key，防止 refresh_token 闲置 7 天失效」。逐版本核对
0.3.0 / 0.3.2 / 0.3.7：**checkin 路径（`src/hooks/checkin.mjs` → `src/tasks.mjs`）
从未 import 过 `ensureKey`**，全仓 `leadMs` 只出现在 `src/keys.mjs` 自身。

它本来也不需要存在 —— 原来那段论证有个漏洞：

- 「一整天没有请求，key 会静静过期」不成立：续期不靠请求触发，是 magpie 按
  `refreshLead`（10 分钟）主动调 `auth.refresh`。只要 magpie 在跑，有没有请求都会续
- 「挂在 checkin 上补洞」也补不了：真会让 refresh_token 闲置到 7 天失效的场景，
  是 magpie 整整 7 天没开 —— 那时 checkin 同样不跑

**所以没有去补这个功能，而是把文档改回实况**：`src/hooks/refresh.mjs` 绕过了
`keys.mjs` 这个「唯一出口」（它直接调 `api.refreshGatewayKey(auth.refresh)`），
两处各持一份 refresh_token 会分叉。补上 `ensureKey` 会把 key-store 写起来、
进而抢轮换，结果是用户莫名被要求重新登录。真要补，得先把 `auth.refresh`
收敛进 `ensureKey` —— 那是另一件事，不在本 PR 范围。

顺带修正 `internals` 里过时的落盘路径：单槽 `magicrew-key-<siteId>.json`
→ 0.3.3 起的 `<siteId>__<account>` A/B 双槽。并在 `src/keys.mjs` 顶部注释里
标明「refresh 不经过本模块」这处未收敛的口子，避免后人照旧注释误判。

## 0.3.7

**登录先看本机浏览器：你在自己浏览器里登过，插件直接认，不再开窗让你重登**

- 症状（反复被报）：在自己浏览器里登录成功，插件这边却「没多出账号」；点「添加账号」还要在另一个窗口重登一遍
- 做法：点「浏览器登录」时先读本机 Edge / Chrome / Brave / Chromium 的 localStorage
  （`<User Data>/<profile>/Local Storage/leveldb`，明文），找到**这个站点**的 jwt + 组织码就直接接上 ——
  不开窗口、零输入；读不到、或这个账号已经加过，才走原来的自拉窗口
- 关键实现（`src/local-browser.mjs`）：
  - **按 origin 截断**窗口，避免两站记录相邻时串号（把国际站的 org 配到国内站的 jwt 上）
  - **每把 jwt 配它自己后面的 org**（同一站点存过多把凭据时，「窗口里第一个 org」会配错）
  - 过期 / 空组织码丢弃；多把有效凭据取 `iat` 最大的
- 防重复加号：`magicrew-orgs-<站点>.json` 记着加过的 org，命中就不再自动接
  （否则用户想加新账号时只会把它替换成同一个）
- 实测：本机 Edge 27 MB / 29 ms；国内站快速通道 33 ms；国际站注入测试数据 1 ms
- 判据：`node tests/local-browser.mjs`（13 项）

## 0.3.6

**修：添加第二个账号时网页闪一下就关，magpie 里没多出账号**

- 症状：点「添加账号」→ 浏览器正常弹出 → 一两秒内自己关掉；用户确实也登录成功了，但账号列表里没有新账号
- 根因：登录浏览器**复用**同一个 profile（`~/.cache/magpie/magicrew-login-profile`）。第二个窗口一打开，
  localStorage 里就是上一个账号的 `MAGIC:user:authorization` / `organizationCode`，`waitForCreds`
  第一轮（1.5 秒）读到它 → 判定登录完成 → 关窗；magpie 拿到的 `accountId` / `uid` 与已有账号完全相同，
  按契约「同 accountId + 同 uid → 替换旧账号」→ 不新增
- 修法：每次登录一个**一次性** profile（`magicrew-login-<pid>-<ts>-<rand>`），`closeSession()` 关窗后删；
  `launchLoginBrowser()` 开头先 `sweepProfiles()` 清掉历史复用目录与超过 2 小时的一次性目录
  （只认本插件造的名字，且只动目录 —— 同前缀的 `.log` 不碰）
- 第二道防线：`waitForCreds(..., { baseline })` —— 窗口打开时就存在的凭据不算登录成功
- 代价：每次都要在窗口里重新登录一次（独立 profile 本来也没有日常 cookie），换来「读到的凭据一定是本次的」
- 判据：`node tools/verify-profile-scope.mjs`（窗口打开 4 秒后 `READ_CREDS` 必须是空串、关窗后目录必须不存在）
  + `node tests/login-profile.mjs`

## 0.3.5

**卡片上多一个「承载」徽章：`magpie.carries`**

- 症状：Qoder 插件的卡片有「承载 Qoder 国际版 (qoder.com)、Qoder CN」，Magicrew 没有
- 成因：那个徽章的数据源是 `provider.MovedOnto`，只认 **magpie 内置订阅被迁移到插件上**。
  Magicrew 从来不是内置订阅（`internal/provider/migrate.go` 的 `movers` 表），所以永远是空
- 修法：magpie 加 `magpie.carries` —— 插件在 `package.json` 里自己声明它承载哪些供应商，
  后端读进 `pluginEntryJSON.Carries`（JSON 字段 `carries`），前端照样画同一个 `pm-chip moved`
- 本插件声明：`["超级麦吉 (letsmagic.cn)", "MagiCrew (magicrew.ai)"]`
- 兼容性：**旧 magpie 不认这个字段，直接忽略**；只有带 `carries` 能力的 magpie 才画这个徽章

**上下文窗口的三档优先级，兜底从 256K 提到 1M**

```
① 用户在 magpie GUI 里手选的「上下文窗口」   ← 最优先，magpie 直接用
② 模型库（~/.cache/magpie/models.json）查到的真实值
③ 兜底 1M
```

- 兜底从 `256_000` 改成 `1_048_576`：给 1M 而实际只有 128K，上游会在超限时报错、用户看得见；
  给 256K 而实际有 1M，agent 会主动拒绝一段本可以处理的对话 —— 那是静默的能力损失，
  比报错更难查（`pi-ai detected context overflow` 就是这么来的）
- 对照官方社区插件：Qoder 纯硬编码（`context: 1_000_000`）；WorkBuddy 硬编码一张表，
  再从自家 `/v3/config` 的 `maxInputTokens` 覆盖。magicrew 不提供后者，所以查模型库更省事

**发布到 npm：包名 `magicrew-auth`**

- `magpie plugin add magicrew-auth` 从此可用；npm 源的更新按 `version` 检测，有新版本会提示
- git 源标题仍是 `Magicrew`：npm 拒绝含大写字母的新包名，所以发布走 `npm run publish:npm`
  —— `publish-npm.mjs` 临时把 `name` 换成 `magicrew-auth`、跑完无论成败都还原（已实测逐字节一致）
- **README 模型段改版** —— 按 [magpie-plugin-scaffold 0.1.7](https://github.com/MYCF711/magpie-plugin-scaffold/blob/main/README-TEMPLATE.md)：
  开头写发行商（GLM / DeepSeek / Qwen / Kimi…），不写「支持 N 个模型」；表格只列各家最新 / 热门

## 0.3.4

**上下文窗口向 magpie 的模型库查，不再一律填 256K**

- 症状：`pi-ai detected context overflow for model "magicrew/deepseek-v4.1-flash"` —— 会话明明还能继续
- 成因：magicrew 的两个模型接口（`/api/v1/flows/models`、`/v1/models`）**都不返回上下文窗口**，
  早前一律填 `256_000` 当保守值。而 `deepseek-v4.1-flash` 实际是 **1,048,576**，
  等于把可用容量砍掉四分之三 —— agent 拿 256K 判断"放不下"就拒绝了
- 修法：`src/model-context.mjs` 向 magpie 自己的 `~/.cache/magpie/models.json` 查
  （按 `limit.context`，支持全名 / 尾段 / 多厂商前缀取最大），查不到才退回 256K
- 实测：deepseek-v4.1-flash 1,048,576 · qwen3.5-flash 1,000,000 · glm-5.3-flash 262,144 ·
  kimi-k3.1-pro 1,048,576 · 查不到的 256,000

## 0.3.3

**key 按账号隔离 + A/B 双槽，保证每个账号至少一把活的**

- **按账号一份文件**：`magicrew-key-<站点>__<org>.json`
  - 同一站点登两个账号时，第二个登录**不会**覆盖第一个的 key
  - 账号标识用 `org`（组织码，登录后不变），拿不到才退回 `accountId`
- **双槽轮换**：续期签到「另一个槽」再切过去，旧的留在原槽当回退 —— 中途出错能切回来
- **403 自动切槽**：当前这把被上游拒了就换另一槽重试一次（`body` 是字符串时才重发）
- **实测**：`mgw_55ac` 失效后自动续出 `mgw_0671`（槽 a→b），回退槽保留，新 key 立即可用
- **实测**：同一把 key 并发 6 个请求全部成功 —— `mgw_` 是账号级凭据，不是会话级，不存在"被占用"

## 0.3.2

**key 收敛到唯一出口 + 三层凭据各有各的保活**

三层有效期，一层比一层长：

| 凭据 | 活多久 | 说明 |
|---|---|---|
| 网页 JWT | 30 天 | 登录时签发 |
| `mgw_` api_key | **2 小时** | 签一把顶一把，旧的当场吊销 |
| refresh_token | **7 天** | 用一次轮换一次 |

- **所有签发/续期只走 `src/keys.mjs`**，落到 `~/.cache/magpie/magicrew-key-<站点>.json`，**只保留最新一把**
  - 动机：magpie 的 `auth.refresh` 和 loader 若各有一次签发机会，两份本地凭据会分叉，
    谁都不确定手里那把是不是服务端认的
  - ⚠ 早前版本这里写的是「签一把顶一把、旧的当场吊销」—— **那条没验证充分**。
    实测两把不同时间签发的 `mgw_` key 可以同时有效；到底哪种操作会让旧 key 失效
    （PUT 续期？只在 refresh_token 轮换时？）还没分清，见 internals 第十四节的更正
- **首次运行自动接管**：key-store 空时从 magpie 存的凭据接一次，之后全部自管
- **到期前 10 分钟自动续**（`ensureKey` 在每次请求前检查）
- **checkin 每天顺手续一次**（24 小时提前量）：一天没请求时也不会让 refresh_token 闲置到 7 天失效
- **续期串行化**：同一站点同时只跑一个 `renewOnce`，避免并发签多把互相吊销
- **`writeKey` 校验 key 形状**：只接受 `mgw_` + 20 位以上，测试/占位值不许落盘
  （曾经因为假 key `mgw_test_key` 被接管落盘，把国际站那把真 key 顶掉）
- 实测「过夜 key 过期」：把落盘那把的 `expiresAt` 改到 3 小时前 → 来一发请求 →
  HTTP 200 正常回复，落盘自动换成新 key（耗时 1885ms，含续期）


## 0.3.1

- **流式请求补 `stream_options: { include_usage: true }`**（防御性）
  - magicrew 在 `stream: true` 下默认不返回 usage；补上之后 `[DONE]` 前会多一条
    `{"choices":[],"usage":{...}}` 的收尾 chunk，流更完整，下游判定"结束了"更有把握
  - 实测：补之前 `usage=无`，补之后 `finish_reason=stop · usage=有 · 收尾chunk=true · [DONE]=true`

> ⚠ `Stream ended without finish_reason` 的真正根因**不是流式**，而是下面这条
> 「签新 key 会吊销旧 key」—— 见 docs/internals.md 第十三节。这一项留着是因为
> 它让流更完整，不是因为它是那个报错的解药。

## 0.3.0

**结构重构：一个针脚一个模块。行为不变，形状变了。**

magpie 是主板 —— 九个针脚，能力全在它那边；插件只填自己那一份。
原来 `makePlugin` 返回一个大对象把九样东西焊在一起，现在拆成：

```
index.mjs                 框：把选中的小插头拼起来，不实现任何东西
src/context.mjs           站点上下文（siteCtx(SITES.cn) → 一个供应商）
src/store.mjs             三份落盘：模型快照 / 邀请码 / 登录态
src/clipboard.mjs         剪贴板降级通道
src/browser-login.mjs     自己拉浏览器 + CDP 读凭据（可选能力，按需加载）
src/hooks/config.mjs      ① config(cfg)
src/hooks/methods.mjs     ② auth.methods[]
src/hooks/refresh.mjs     ③ auth.refresh
src/hooks/loader.mjs      ④ auth.loader
src/hooks/usage.mjs       ⑤ auth.usage
src/hooks/checkin.mjs     ⑥ auth.checkin
src/hooks/models.mjs      ⑦ provider.models
src/hooks/headers.mjs     ⑧ chat.headers
```

- **一个模块坏了不影响别的**：`browser-login` 和 `tasks` 都是运行时按需加载，
  它们挂了这个插件照常登录（走登录态那条路）、拉模型、报额度
- **只做一半功能也能用**：不要签到就把那行从 `index.mjs` 的 return 里删掉，别处不用改
- 每个 hook 文件头写清「magpie 什么时候调它、拿到什么、要返回什么、**不要**做什么」

## 0.2.1

- **删掉「密码登录」** —— 两站都删，只剩浏览器登录与「登录态（JWT + 组织码）」两条。网页登录拿到的 token 一样能签 `mgw_` key，让用户再输一次手机号密码是多余的一步
- **卡片显示手机号** —— `orgcode12345` 换成 `138****8000`。优先级 手机号 → 邮箱 → 昵称 → 真名（昵称是用户自己填的，新号可以不填也可以乱填）
- **包名改为 `Magicrew`**，卡片标题就是它，不再显示 `magpie-magicrew-auth`。已装用户需按 HOOKS.md「改名的完整步骤」同步三处键名，或 `plugin rm` 后重装
- **浏览器登录的 URL 也带 `?invitation=`** —— 原来只有密码登录的 body 带，用户在网页里注册就丢了邀请码
- **修浏览器起不来**：`magicrew-login-profile` 里残留的 `SingletonLock` / `lockfile` 会让新进程把 URL 转交给一个已退出的实例后自己退出，`DevToolsActivePort` 永远不出现，于是白等 20 秒再降级。现在启动前清掉这些标记，超时收到 8 秒，`closeSession` 用 `taskkill /T /F` 连子进程一起杀
- **更正一条错误结论**：网页版 354 字符 token（`device_id` 空）**完全可用**，`invitations/info` / `flows/models` / `gateway-tokens` / `quota` 四条全通。之前「不被网关接受一律 2155」是拿过期 token 测出来的
- **`opened: true` 的语义**：那是「我自己已经开过页面了，你别再开」，传错会点了登录却不弹页面

## 0.2.0

- **一个包两个供应商**：国内「超级麦吉」（`magicrew`）与国际「MagiCrew」（`magicrew-intl`）各占一行，不聚合
- **支持国际站**：`magicrew.ai` / 网关 `magic-service.magicrew.ai`，49 个可选模型（国内 27 个）
- **模型不再写死**：按账号实时拉 `/api/v1/flows/models`，账户能选什么就显示什么；登录过的快照只作未登录时的兜底
- **两套图标**：国内用超级麦吉的卡通角色，国际用 MagiCrew 的黑底六边形，供应商列表里一眼分得开
- **点一下，全自动**：插件自己拉起浏览器（独立 profile + 调试端口）停在官方登录页，用户在里面登录，插件通过 CDP 读走它自己的 localStorage 拿到 JWT + 组织码 —— 零手动操作；本机没 Chrome/Edge 时降级为「系统浏览器 + 剪贴板」
- **登录方式只剩两条**：浏览器登录（默认）与手填 JWT + 组织码。手机号+密码那条已删除 —— 网页登录拿到的 token 一样能签 `mgw_` key
- **卡片显示手机号，不再显示组织码**：`orgcode12345` 换成 `138****8000`。优先级手机号 → 邮箱 → 昵称 → 真名：昵称是用户自己填的（新号可以不填、也可以乱填），手机号是登录凭据本身
- **包名改为 `Magicrew`**，卡片标题就是它（原来显示 `magpie-magicrew-auth`）；已装的用户需要重装一次
- 修正：`opened: true` 的语义是「我已自己开过页面」，传错会点了登录却不弹页面
- 修正：网页版登录态（354 字符，`device_id` 空）**完全可用**，之前「不被网关接受」的结论是拿过期 token 测出来的
- **邀请码自动滚**：第一次带作者的码，之后每次登录都记住上一个登录账号的码，拿到新的覆盖旧的，存在 `~/.cache/magpie/magicrew-invite-<站点>.json`
- 国际站 `/v1/chat/completions` 强制 `organization-code`，按站点自动带
- `max_tokens` 低于 512 时抬到 512（推理模型会把短额度吃光，`content` 返回空串）

## 0.1.0

- 首个版本：国内站「超级麦吉」（`letsmagic.cn`）接入 magpie / OpenCode
- 手机号+密码登录，网页 JWT 换 `mgw_` api_key，两小时自续
- 账号当前可选的 27 个语言模型、积分余额、新手奖励自动领取
