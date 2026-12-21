# X 仅采集本人原创帖：接口调研

日期：2026-12-15。范围：文档与现有代码核对，未修改采集行为，未付费请求供应商 API 验收。

## 结论

可以实现“只保留账号本人发布的独立原创帖”，排除普通转发、回复/评论、引用转发。推荐请求端过滤与入库前字段检查同时执行；后者也必须用于备用供应商，避免主接口失败时规则失效。这是帖文类型过滤，无法判定手工复制文字是否真正原创。

严格排除回复会同时排除作者回复自己形成的长线程续帖。这一点应在实施时明确。

## 正式版当前行为

以下由主代理核查正式配置和安装文件提供：正式配置 `routes.x_list=[twitterapi.io,tikhub-x]`，模式 incremental，正式安装 `dist/cli.js` 包含 `include:nativeretweets`。

- `apps/service/src/single-table-provider.ts:261`：搜索条件为 `from:${handle} include:nativeretweets -filter:replies since_time:... until_time:...`，明确要求包含普通转发。
- 时间线分支调用 `/twitter/user/tweet_timeline`，传 userId 与 cursor。
- `packages/source-adapters/src/index.ts:921`：遇到转发会展开原帖并保存；975–988 过滤他人回复，但保留自回复；822 附近处理引用内容并保留。

因此当前行为并不满足严格“只采本人独立原创帖”。

## TwitterAPI.io 高级搜索

[接口文档](https://docs.twitterapi.io/api-reference/endpoint/tweet_advanced_search)确认 GET `/twitter/tweet/advanced_search` 支持 query、queryType、cursor；明确列出 `-filter:replies`，正文也使用 `-filter:retweets`。每页最多约 20 条，查询最长 512 字符。响应示例包含 `isReply`、`isRetweet`、`isQuote`、`inReplyToId`、`quoted_tweet`、`retweeted_tweet` 和 author。

[供应商搜索工具说明](https://twitterapi.io/tools/twitter-advanced-search)明确：`include:nativeretweets` 加入默认不返回的按钮转发；`filter:quote` 只选引用帖；`-filter:replies` 排除回复。该页说明相同 query 可用于高级搜索 API。引用过滤可按否定形式 `-filter:quote` 编写，但本次没有真实 API 测试其组合行为，仍应核查响应字段。

建议查询：

```text
from:账号 -filter:retweets -filter:replies -filter:quote since_time:起始秒 until_time:结束秒
```

保留 `queryType=Latest` 和既有时间窗分页。移除 `include:nativeretweets`。入库前检查：作者匹配目标账号，且非回复、非转发、非引用；对嵌套转发/引用对象和 reply ID 做兼容校验。不要通过 `retweetCount/replyCount/quoteCount` 判断类型，它们是互动计数。

[供应商搜索操作符文章](https://twitterapi.io/blog/twitter-search-operators-api-guide-2026)也明确推荐 `-filter:retweets` 做原创分析。但其 `-is:retweet` 等说明与另一供应商页面存在差异，实施应采用双方一致支持的 filter 形式，并用字段检查兜底。

## TwitterAPI.io 时间线与最近推文

[Get User TimeLine](https://docs.twitterapi.io/api-reference/endpoint/get_user_timeline)实际路径 `/twitter/user/tweet_timeline`。`includeReplies=false` 默认排除回复；`includeParentTweet=false` 仅决定回复时是否携带父帖，并非原创开关。文档没有提供排除转发、引用的请求参数，需要本地过滤。每页最多 20 条，不支持时间过滤，约受最近 3200 条限制。

[Get User Last Tweets](https://docs.twitterapi.io/api-reference/endpoint/get_user_last_tweets)路径 `/twitter/user/last_tweets`，参数为 userId/userName、cursor、includeReplies（默认 false）。同样没有文档化的转发/引用排除开关，所以单独切换到该接口不能完成要求。

## TikHub 备用接口

[获取用户发帖](https://docs.tikhub.io/191321711e0)路径 `/api/v1/twitter/web/fetch_user_post_tweet`。通过官方页面 HTML 核查参数仅为 screen_name、rest_id、cursor，没有原创/排除转发/排除引用开关。页面的响应 schema 未提供足以保证这些类型字段的细节，因此不能声称接口名“用户发帖”意味着纯原创；需要用真实脱敏响应核查字段并实施同一套本地过滤。

## 实施前验收重点

选择实际包含原创、普通转发、引用、他人回复、自回复的账号样本；检查主、备两条路径，确认原帖保留，其余类型被排除。过滤应在正文补全、AI 评分、翻译前执行。已入库的历史内容是否清理需要另行处理，改变采集规则不会自动删除它们。
