# 瞬记 AI 联调说明

Sarah 沿用每周日北京时间 20:00 的定时来信和 `GET /sarah/letters`，保留原有 SARAH_COZE 配置。四项 AI 功能由客户端在用户授权后调用，代理不另存分析原文。

## 请求和鉴权

[旧版三项 POST 请求及成功响应](ai-examples.json) 取自本机 HTTP 调用。AI 文案由测试桩生成，服务端执行真实鉴权、校验、流解析、字段转换。各项单独返回 `response` 中的对象，HTTP 200，无外层包装。请求体使用 JSON。

| 方法与路径 | 请求及约束 | 说明 |
| --- | --- | --- |
| 新增 POST /api/v1/ai/guest-token | 无需登录，空对象 | 返回 `guestToken` 和 UTC `expiresAt` |
| 兼容 POST /api/v1/ai/nvc | `transcription` 非空，最多 12000 字符，不接受其他字段 | 旧版契约：纯文本入参，沿用原 `COZE_NVC` 项目，只返回原六字段 |
| 新增 POST /api/v1/ai/nvc-v2 | 显式新路由。`transcription` 非空，最多 12000 字符，可选 `style`、`nickname`、`avoidTopics` | Sarah 2.0：JSON 入参，独立 `COZE_NVC_V2` 项目，原六字段外加 `comfort`、`narrative`、`isCrisis` |
| 新增 POST /api/v1/ai/sarah-comfort | 与 NVC 同样的参数，另需非空 `userReply`（最多 12000 字符）和正整数 `round`，可选 `initialResponse` 和第二轮的 `previousExchange` | 仅返回 `{"reply":"…"}`，最多两轮 |
| 兼容 POST /api/v1/ai/daily-summary | `date` 为 YYYY-MM-DD，`records` 2–100 条，每条含 `recordTime` 与 `content` | 旧版契约：数组入参，沿用原 `COZE_DAILY_SUMMARY` 项目，原样返回日期与 `score` |
| 新增 POST /api/v1/ai/daily-summary-v2 | 显式新路由。`date` 为 YYYY-MM-DD，`records` 1–100 条（仅 1 条时正文去除首尾空白后至少 15 个 Unicode 码点） | Sarah 2.0：对象入参含 `period`，独立 `COZE_DAILY_SUMMARY_V2` 项目，沿用下划线字段 |
| 新增 POST /api/v1/ai/deep-analysis | `transcription` 和 `methodType` | `type` 与请求方法一致，返回客户端可直接解析的卡片 |
| 复用 GET /api/v1/analysis/emotion-trend | 见下方按天示例 | 仅限已登录用户 |

已登录用户沿用 `Authorization: Bearer <accessToken>` 和现有刷新流程。游客先取得用户 AI 授权，再调用签发接口，使用 `Authorization: Bearer <guestToken>`。凭证有效 15 分钟，服务端只存摘要，仅可访问上述 AI 接口。过期后重新签发，游客 401 不触发账户刷新。Flutter 现有 `postAI` 仍走账号流程，需要增加游客分支。错误的登录凭证不会自动降级为游客。

默认按固定窗口限流，游客签发每 IP 每小时 10 次，游客分析每凭证每分钟 3 次、每 IP 每分钟 10 次。登录账户分析合计每分钟 20 次。使用 PostgreSQL 共享计数，过期凭证和计数每 15 分钟清理。反向代理部署时仅把实际入口代理网段写入 `TRUSTED_PROXY_CIDRS`，核实真实来源 IP，避免所有用户共用入口 IP 配额。

| HTTP 状态 | 客户端处理 |
| --- | --- |
| 400 | 检查必填字段、长度、时间与方法枚举 |
| 401 / 403 | 凭证无效或过期 / 账户不可用 |
| 409 SARAH_ROUND_LIMIT | 该轮已回复或已结束，关闭追问入口 |
| 429 AI_RATE_LIMIT | 超过请求频率限制 |
| 502 AI_UPSTREAM / 503 AI_UNAVAILABLE / 504 AI_TIMEOUT | 上游异常、配置缺失或超过 28 秒。提示稍后重试 |

## Sarah 2.0 联调

[直接复制三个 System Prompt](SARAH_2_SYSTEM_PROMPTS.md)。把 NVC 2.0 与每日小纸条模板部署到**独立的** `COZE_NVC_V2`、`COZE_DAILY_SUMMARY_V2` 项目，不要覆盖旧 `COZE_NVC`、`COZE_DAILY_SUMMARY`；新增安慰追问项目，再部署服务端和 `20261228000000_sarah_comfort` 迁移。旧版周信无需更换项目。缺少 `COZE_NVC_V2` / `COZE_DAILY_SUMMARY_V2` 配置时对应新版路由返回 503，不会回落到旧项目。

```json
{
  "transcription": "会议上，我的话说到一半被打断了。",
  "style": "warm",
  "nickname": "小海",
  "avoidTopics": ["前任", "年终绩效"],
  "userReply": "最难受的是我准备了很久。",
  "round": 1
}
```

- 上例可发给追问接口。去掉最后两项即可发给 `/ai/nvc-v2`。新客户端请只调用 `/ai/nvc-v2`；旧 `/ai/nvc` 保留纯文本契约，仅传 `transcription`，多传字段返回 400。语气为 `warm`（默认）、`rational` 或 `brief`。昵称和每个屏蔽词最多 100 字符，最多 100 个词。
- `/ai/nvc-v2` 及追问给模型发送 JSON 字符串，旧 `/ai/nvc` 保持纯文本输入。旧 `/ai/nvc` 沿用原六字段结构，不含 `comfort`、`narrative`、`isCrisis`；本人明确表达当下或即将实施的自伤、轻生、结束生命意图时，服务端用本地保护文案替换 `observation`（含求助号码），其余语境仍交给旧项目。新客户端改调 `/ai/nvc-v2` 后额外拿到 `comfort`、`narrative`、`isCrisis`，明确危机同样走本地保护。保护提示优先保留求助号码。普通追问会复核屏蔽词和末轮收尾。
- 原请求没有记录 ID。服务端用登录用户或当前游客凭证加去除首尾空白、NFC 规范化后的原文生成 HMAC，不保存追问正文。相同身份和原文共用轮次，修改原文、换游客凭证、切换账号或轮换 HMAC 所用的 JWT 密钥会产生新键。轮次随账号或游客凭证删除而清理。第 2 轮及以上统一收尾，允许直接请求收尾。已处理的轮次返回 409，上游异常可重试。明确危机提示不受轮次限制，仍经过鉴权限流。
- 旧 `/ai/daily-summary` 发给模型的是记录数组 `[{record_time, content}]`，不含 `period`，且至少两条记录；`/ai/daily-summary-v2` 发给模型的格式为 `{date, period, records: [{record_time, content}]}`，按请求时的北京时间在 20:00 从 `day` 切换到 `night`，午夜重置，允许单条。客户端响应字段沿用原命名。
- `/records` 和 `/sync/push` 整体写入 `nvc` JSONB，读取和拉取同步变更时原样保留。更新时需携带完整对象。
- 周信仅取当周有效记录，优先用情绪标签选图，无标签时参考正文，无匹配时随机选 1–20。没有跨周记忆注入。

### 两轮追问的上下文

第一轮可随原请求带上本条记录显示过的 `initialResponse`。第二轮再带上一组完整的 `previousExchange`，即使首轮回复由手机本地生成也使用实际展示的内容。示例仅使用虚构文本。

```json
{
  "transcription": "开会时领导打断了我。",
  "initialResponse": {
    "comfort": "没能把话讲完，挺委屈吧。",
    "narrative": "听起来你希望自己的意见能被听见。"
  },
  "previousExchange": {
    "userText": "他答应过不会再这样。",
    "sarahReply": "你更难过的是他没有守约吗？"
  },
  "userReply": "对，就是这件事。",
  "round": 2
}
```

- `comfort`、`narrative` 各自可选。两者和 `sarahReply` 各最多 2000 字符，`userText` 最多 12000 字符。上一轮问答必须成对传入。任一半包含屏蔽词时，两者都不转发。
- 这些字段只随当前请求发送，不写入轮次表，也不参与计算轮次键。服务端仍为每次扣子调用生成新的会话 ID。缺省时兼容旧客户端。
- 先更新 Comfort 2.0 的提示词和服务端，再发布客户端。旧服务端会拒绝新增字段。验收时确认第二轮能听懂“这件事”指失约，并且结束对话、不再提问。另开一条记录时不应出现前一条的内容。

## 趋势响应

`GET /api/v1/analysis/emotion-trend?start_date=2026-05-07&end_date=2026-05-09&granularity=day`

[查看完整原始响应 JSON](emotion-trend.json)。这次调用写入两条无个人信息的测试记录，5 月 8 日留空。使用登录 Token，通过真实 HTTP 接口查询数据库，未手工拼接结果。

| 字段 | 统计含义 |
| --- | --- |
| period | 起止日均包含。按 `createdAtClient` 的 UTC 日期分组，最多 366 天。支持 day、week、month。默认 week 从起始日每 7 天分组，month 按月界切分 |
| top_moods、top_needs | 整段时间按频次排名的标签。可传 `top_n` 1–20，默认 5 |
| mood_trend、need_trend | 各周期的情绪和需求。period_label 为显示文案，period_start 为周期起始日，total_records 为该周期未删除记录总数 |
| data | 只列本周期出现且进入全局前 N 的标签。label 为名称，count 为出现次数。percentage 是次数除以当期带相应标签类型的记录数乘 100，多标签合计可超过 100% |
| avg_intensity | 仅情绪项有，取有数值的 NVC 强度平均值，保留一位小数。没有强度为 null。兼容 feeling 和旧字段 label，合并 moods 去重 |
| peak_time_trend | 有记录周期的高峰时段 peak_bucket 与记录最多的至多三个 UTC 小时 top_hours |
| summary | dominant_mood 为成为周期第一名次数最多的情绪。dominant_mood_weeks 和 total_weeks 分别为其第一名周期数、查询总周期数。字段名沿用 weeks，日粒度时按天计数 |
| longest_mood_streak | 主导情绪连续第一的最长区间，包括 label、streak_periods、streak_start。没有主导情绪为 null |

缺失日期在两个趋势数组中保留 `total_records: 0` 和 `data: []`，在高峰时段数组中跳过，同时中断连续统计。客户端按 `period_start` 对齐各数组，空日期不补情绪分。该接口不返回每日总结的 0–10 分。

## 部署与验收

1. 在独立测试数据库执行 `npm run prisma:generate`、`npm run prisma:deploy` 和 `npm run build`。Sealos 默认启动命令会执行迁移。生产必须显式设置两项 JWT 密钥。
2. 参考仓库环境模板。每个前缀分别设置 `_BASE_URL`、`_PROJECT_ID`、`_API_TOKEN`。使用 HTTPS 的 coze.site 项目地址，自动请求 /stream_run。只把密钥放在服务端密钥管理中。旧周信的 SARAH_COZE 配置独立保留。
3. 用测试数据逐个验证各智能体、游客凭证、登录切换和限流。分析代理不存储正文。核对网关和 Coze 的数据留存设置。

| 业务或 methodType | 配置前缀 |
| --- | --- |
| NVC（旧，`/ai/nvc`） | COZE_NVC |
| NVC_V2（新，`/ai/nvc-v2`） | COZE_NVC_V2 |
| 安慰追问 | COZE_SARAH_COMFORT |
| 每日总结（旧，`/ai/daily-summary`） | COZE_DAILY_SUMMARY |
| 每日总结 V2（新，`/ai/daily-summary-v2`） | COZE_DAILY_SUMMARY_V2 |
| selfCompassion | COZE_DEEP_ANALYSIS |
| cognitiveReframe | COZE_DEEP_CBT |
| releaseControl | COZE_DEEP_ACT |
| boundarySupport | COZE_DEEP_DBT |
| gentleRecovery | COZE_DEEP_BA |

本机复现时先将 `DATABASE_URL` 指向已迁移的独立测试库，主机须为 127.0.0.1。仅使用测试数据。测试桩通过独立启动命令加载，正常部署不加载。

```bash
npm run build
npm test -- --runInBand
AI_TEST_DATABASE_URL="$DATABASE_URL" npm run test:e2e -- --runInBand
NODE_ENV=test PORT=3317 node --require ./test/local-coze.cjs dist/main.js
```
