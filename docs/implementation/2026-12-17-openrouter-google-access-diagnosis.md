# 正式版 OpenRouter / Gemini 访问诊断

检查日期：2026-12-17（北京时间）。仅检查与测试，未更改正式版模型、代理或账号设置。

## 结论

存在两个独立问题：正式版服务没有使用系统 HTTP 代理，直连触发地区限制；显式通过现有日本代理请求时，仍受到供应商服务条款访问策略限制。当前证据不能确定后一项由账号地区、账单信息或其他资格条件触发，不能直接称为“账号已封禁”。

## 正式版网络

- 服务：LaunchAgent `ai.qiushui.qiushui-airadar`，监听端口 43120，检查时 PID 65954。
- 启动程序：Node 24.21.0。LaunchAgent 及运行进程均没有 HTTP_PROXY、HTTPS_PROXY、ALL_PROXY、NODE_USE_ENV_PROXY 或相关 NODE_OPTIONS 设置。
- macOS 系统代理已打开，HTTP/HTTPS 指向 `127.0.0.1:7890`，但该后台 Node 服务未继承使用。
- 调用正式版 `/api/model-providers/openrouter/test` 时，观察到服务进程从局域网地址直接连接 OpenRouter 公网地址的 443 端口，而非本机 7890。
- 使用相同 Node 二进制和代理环境检测公网出口，定位为中国大陆（山东，联通）。这是一项环境复现测试，不是向正在运行的服务注入代码。

## 当前代理网络

- 7890 监听程序为 ClashX，运行在 rule 模式。
- OpenRouter 域名匹配兜底规则，当前代理链为“节点选择 → 日本-优化”。未修改节点选择或规则。
- 显式代理的 Cloudflare trace 返回 `loc=JP`、`colo=NRT`；OpenRouter 返回路由元数据 `region=NRT`，相互印证日本路径。接入区域标记本身不等于账号注册地区。

## 同一个密钥、同一个无害请求的对照测试

模型：`google/gemini-2.5-flash-lite`。请求内容为 `Reply with OK.`，输出上限 64 tokens，并请求 OpenRouter 诊断元数据。

| 请求路径 | HTTP | 返回信息 | 路由证据 |
| --- | --- | --- | --- |
| 直连 | 403 | `This model is not available in your region.` | `failed_routing_step=Gate Endpoints with Geo Restrictions`；接入区域 HKG；attempt=0，未选中供应商端点 |
| 现有日本代理 | 403 | `The request is prohibited due to a violation of provider Terms Of Service.` | 接入区域 NRT；显示一个可用候选端点；attempt=0，未选中供应商端点；provider_name=null |

这说明显式代理路径的错误已不同于直连地区检查错误，但供应商访问策略仍然阻止分发。响应没有提供具体受限资格字段，不能从这里进一步确定账号地区或支付方式是否触发。

## 账号与余额

- `/api/v1/key` 成功，密钥有效，非免费层账号，未设置密钥费用上限，无已配置预算，未过期，允许 global 数据区域。
- `/api/v1/credits`：总充值 44.11 美元，总使用 32.813320835 美元，剩余约 11.30 美元。不是本次接口返回的余额不足错误。
- `/api/v1/models/user` 返回 441 个模型，其中 53 个 Google 模型，包含 `google/gemini-2.5-flash-lite`。
- Google 模型出现在按账号过滤的目录里，只能说明目录可见，不足以证明推理访问已获批准；不能据此认定账号没有调用限制。
- 此目录没有 `google/gemini-2.5-flash` 文本模型；这与此前该模型返回“已无供应商提供”的 404 相符。不能将其与 Flash Lite 的 403 混为一项。

## 正式版状态及下一步

正式版仍为 `deepseek / deepseek-v4-flash`，阶段覆盖为空。OpenRouter 密钥保存在待验证配置中（configured=false、pending=true）。没有改动信源、内容或正式模型路线。

处理顺序：先由 OpenRouter 支持复核此账号针对 Google 的供应商访问资格，并提供日本路径的 generation ID；确认资格及可用模型后，再设置正式版服务适用的网络配置并测试。只调整后台代理不能解决已观察到的第二层策略错误。

原始诊断响应（不含密钥）：`/Users/qiushui/Documents/Codex/2026-12-17/airadar-openrouter-diagnosis/google-access-tests.json`。其中保留 generation ID 以便用户提交支持请求；本次未向客服发送信息。

## 内置浏览器补查：账单与账号设置

用户随后授权在已登录的内置浏览器中只读查看账号资料。打开 Credits → Add credits → Billing address 后，确认已保存的账单国家为美国，州为 Oregon，城市为 Portland。地址第 1、2 行均仅为 Portland，未见具体街道门牌；资料较粗略，但界面没有报告地址错误，不能断言其导致 API 的服务条款 403。未点击 Update Address、Purchase 或更改任意字段，已关闭充值窗口。

账号 Profile 页没有独立的国家地区字段，因此账单国家不能视作平台内部账号地区判定的证据。Credits 余额为 11.30 美元；所查看的账单、资料和 Privacy 页面没有出现 Google 封禁或国家限制横幅。

Privacy 设置中，Allowed Providers、Ignored Providers、Allowed Authors、Blocked Authors 均未列出限制条目；Google 的 Zero Data Retention 开关关闭，未通过该选项禁用 Google 端点。Eligibility Preview 显示 746 available / 3 unavailable，但展开完整列表时浏览器超时，未取得这 3 个不可用模型的具体原因；不将此总数当作 Gemini 调用权限已通过的证据。

结论：没有发现“账单国家仍为中国”或“手动屏蔽 Google”的情况，不能套用网上更改账单国家即恢复的案例。地址完整性是待核实疑点；具体账号资格拦截原因仍未在已查看页面公开。

## 再次验证 Google 与非 Google 的差异

后续在同一密钥、现有日本代理路径下测试 Gemini 2.5 Flash Lite、Gemini 3.1 Flash Lite 和 Qwen4 35B A3B：两个 Gemini 均返回同样的服务条款 403、provider_name=null、attempt=0，均未选中供应商；Qwen 返回 HTTP 200，并产生约 0.00002784 美元用量。Qwen 的文本未按请求输出 JSON，因此仅作为网络与账号可调用性的对照，不作为业务质量验收通过。

原始结果：`/Users/qiushui/Documents/Codex/2026-12-17/airadar-openrouter-diagnosis/model-access-retest.json`。正式版依旧使用 DeepSeek，未更改代理、账单或隐私设置。浏览器后续连接持续超时，完整资格列表与失败日志仍未读到，不将它们列为已排除项。

目前能确认 Google 模型请求受到供应商访问策略拦截，不能从公开 API 确认平台内部使用了哪个账号资格标记。已准备 `2026-12-17-openrouter-google-support-draft.md`，需用户授权后才能对外提交；尚未发送。

## 用户要求不提交工单后的旧 Key / GPT 对照

用户已明确禁止提交工单，本次及之后均未对外提交。用户另行授权寻找本机旧 OpenRouter Key，与新 Key 比较 Gemini；失败后测试 GPT。

在归档项目 `qiushuiai-skills` 的配置中找到旧 Key，与网页上的 `images` 记录对应。旧 Key 的认证接口成功，历史用量为 0.04 美元；新 Key `airadaar` 的认证也成功。两把 Key 属于同一个账号和同一个工作区，均没有设置消费限额。可确认旧 Key 曾产生成功用量，但没有证据确认历史调用的是 Gemini。

保持相同的现有日本代理、请求正文和 128 输出 token 上限，先测试 Gemini，再测试 GPT：

| 模型 | 旧 Key images | 新 Key airadaar |
| --- | --- | --- |
| google/gemini-2.5-flash-lite | 403 服务条款限制 | 403 服务条款限制 |
| openai/gpt-4.1-mini | 403 服务条款限制 | 403 服务条款限制 |
| openai/gpt-5.4-nano | 403 服务条款限制 | 403 服务条款限制 |

六次返回均为 `provider_name=null`、接入区域 NRT、attempt=0，未选中上游端点。此前 Qwen 同一路径成功，因此结果更支持账号或工作区针对 Google、OpenAI 的访问策略限制，而非仅新 Key 出错。但平台内部的具体限制字段仍不可见。

结果文件：`/Users/qiushui/Documents/Codex/2026-12-17/airadar-openrouter-diagnosis/old-new-key-gemini-gpt-comparison.json`，不含完整密钥。为对照测试创建的受保护临时密钥文件已移除；旧 Key 原始配置未变，未启用、删除或创建任何账号 Key。正式版仍使用原 DeepSeek 配置。

参考：

- [OpenRouter 按账号过滤的模型目录说明](https://openrouter.ai/docs/api/api-reference/models/list-models-filtered-by-user-provider-preferences-privacy-settings-and-guardrails)
- [OpenRouter 官方支持](https://openrouter.ai/support)
