// 出站 User-Agent —— 全插件唯一的一条，api / loader / 首任务 / 组织探测 / 无头登录共用。
//
// 现行值：桌面 Chrome UA（2026-12-01 重测后从 `curl/8.0` 改过来）。
//
// ═══ 历史结论已失效，别再照抄 ═══════════════════════════════════════════
// 2026-11-03 ~ 11-04 的实测结论是「`curl/8.0` 是两站唯一共同可通行值」，
// 0.3.72 起就用它。当时观测到的是：
//   国内 i-magic-service.letsmagic.cn（火山 WAF）
//     · 浏览器 UA          → 空 403
//     · `curl/8.0` + 官网 Origin → 200
//   国际 magic-service.magicrew.ai（阿里云 ESA）
//     · 浏览器 UA          → 405 + HTML
//     · `curl/8.0`，不带 Origin → 200
//
// ═══ 2026-12-01 重测：国际站规则反过来了 ═══════════════════════════════
// magic-service.magicrew.ai/api/v1/quota/points/total（无凭据，只比请求形态）
//   curl/8.0                 → 405 text/html 2569B（WAF 页）
//   curl/8.0 + Origin        → 405
//   Chrome UA（无 Origin）    → 200 application/json
//   Chrome UA + Origin/Ref   → 405   ← 加 Origin 反而被拦
// 国内 openapi.letsmagic.cn 同接口
//   curl/8.0 / 浏览器 UA / 带 Origin → 全部 200
// ⇒ 浏览器 UA 现在是两站共同可通行值；国际站仍然**必须不发 Origin**
//   （这条规则在 api.mjs 的 originFor()，本次未动）。
// 取证：两组 UA × Origin 对照探测（脚本随 PR 说明附上，不在本仓库内）
//
// ═══ 与 UA 无关的另一个坑（2026-12-01 新发现）═════════════════════════
// 连续高频探测会触发阿里云 ESA 的惩罚态：响应头出现 `punish-loc: keepper`，
// 之后**任何** UA / TLS 栈 / 带不带 acw_tc cookie 都回 405，
// 同一域名下 `www` 站点仍是 200（惩罚只落在 API 域）。
// 看到 405 且响应头带 punish-loc，先停手等冷却（分钟级），别继续换 UA 试 ——
//   换得越多惩罚越久。实测带服务器下发的 acw_tc / cdn_sec_tc 也解不开。
//
// 为什么不放 src/api.mjs：src/schannel.mjs 也要用它（DNS 预热那条 HEAD），
// 而 api.mjs → schannel.mjs 是单向依赖，放 api 里会成环。所以单独一个文件，
// api.mjs 再 `export { UA }` 把它转出去，历史导入路径不变。
//
// 三条禁令（踩过就 403 / 405）：
//   ① 不许出现 `magpie/…`、`magpie-magicrew-auth` 这类我们自己的名字；
//   ② 不许透传宿主的 UA（插件 host 拿到的是 `magpie/<version>`）；
//   ③ 不许用 `Bun/…` / `node` / `undici` / `curl/…` 这类非浏览器运行时 UA。
export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
