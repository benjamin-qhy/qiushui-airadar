# OpenRouter Google 模型访问复核工单草稿

状态：用户已明确要求不要提交工单，禁止发送。本文件仅保留为本地诊断草稿。提交入口：https://openrouter.ai/support 。不包含 API 密钥、银行卡资料或完整账单地址。

## Subject

Google Gemini requests rejected before provider dispatch — account eligibility review

## Message

Hello OpenRouter Support,

Please help identify why my account cannot call Google Gemini models and what valid remediation is available. I am based in mainland China. My saved billing country currently shows United States. Please advise whether this billing information needs correction and how my actual location affects eligibility; I do not want to assume that a US billing country grants model access.

My use case is classification, quality scoring, summarization, and Chinese translation of public AI-related posts and video descriptions. The diagnostic request used a short neutral JSON response instruction.

Tests on December 17, 2026, using the same key and existing network path:

- `google/gemini-2.5-flash-lite`: HTTP 403, `The request is prohibited due to a violation of provider Terms Of Service.` Generation ID: `gen-1797466430-I0pMisVRjplZH7z9JMJy`.
- `google/gemini-3.1-flash-lite`: HTTP 403, same error. Generation ID: `gen-1797466430-3xzAncgzuX1Sndafq1Fs`.
- Both responses report `provider_name: null`, region `NRT`, `attempt: 0`, and no selected provider endpoint.
- A control request to `qwen/qwen4-35b-a3b` returned HTTP 200 through the same key and network path. This confirms connectivity, not output quality: it did not follow the requested JSON format.

The key authenticates, the balance is approximately USD 11.30, and no key budget cap is configured. The account Privacy page has no manually blocked authors or providers, and the Google ZDR restriction is off. Google models remain visible in `/api/v1/models/user`. The billing and profile pages show no model restriction notice.

Please confirm:

1. Is this an account/workspace eligibility restriction, a provider restriction, or another policy decision?
2. Which condition triggered it, and is there an appeal or accurate account/billing correction that can restore eligible access?
3. If Google models are unavailable for my actual location/use case, please state that explicitly and identify any officially supported route or alternative offering for which I may qualify.

Thank you.
