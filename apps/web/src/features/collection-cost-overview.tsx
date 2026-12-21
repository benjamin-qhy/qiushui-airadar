import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { api, post } from '@/lib/api'
import type { CollectionRun } from './collection-controls'
import {
  providerLabels,
  type BalanceSnapshot,
  type CostEntry,
  type CostGroup,
  type RunBilling,
} from './run-cost-types'

const usd = (n: number) => `$${n.toFixed(6)}`
const at = (value?: string) =>
  value
    ? new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
      })
    : '未记录'
const provider = (id: string) => providerLabels[id] ?? id
const basis: Record<string, string> = {
  reported: '平台实扣',
  estimated: '估算',
  unknown: '待核价',
  free: '无按次 API 费用',
  quota: '配额',
  subscription: '订阅 / 套餐',
  not_charged: '确认不收费（不计入合计）',
}

export function BalanceValue({ snapshot }: { snapshot?: BalanceSnapshot }) {
  if (!snapshot) return <span className='text-muted-foreground'>未记录</span>
  return (
    <div className='space-y-1'>
      {snapshot.values.length ? (
        snapshot.values.map((v) => (
          <div key={v.label + v.unit}>
            {v.label}：
            {v.unit === 'USD'
              ? usd(v.amount)
              : `${v.amount.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} ${v.unit}`}
          </div>
        ))
      ) : (
        <div className='max-w-64 text-muted-foreground'>
          {snapshot.note ?? '暂时无法获取'}
        </div>
      )}
      <div className='text-xs text-muted-foreground'>{at(snapshot.at)}</div>
    </div>
  )
}
function BalanceChange({
  before,
  after,
}: {
  before?: BalanceSnapshot
  after?: BalanceSnapshot
}) {
  if (
    !before ||
    !after ||
    before.status !== 'available' ||
    after.status !== 'available'
  )
    return <span className='text-muted-foreground'>无法核对</span>
  if (!before.account || before.account !== after.account)
    return (
      <span className='text-muted-foreground'>查询凭证发生变化，无法核对</span>
    )
  const changes = before.values.flatMap((v) => {
    const next = after.values.find(
      (n) => n.unit === v.unit && n.label === v.label
    )
    if (!next) return []
    const amount = v.amount - next.amount
    return [
      <div key={v.label + v.unit}>
        {v.label}
        {amount < 0 ? '增加' : '减少'}：
        {v.unit === 'USD'
          ? usd(Math.abs(amount))
          : `${Math.abs(amount).toLocaleString('zh-CN', { maximumFractionDigits: 6 })} ${v.unit}`}
      </div>,
    ]
  })
  return changes.length ? (
    <div className='space-y-1'>{changes}</div>
  ) : (
    <span>无法核对</span>
  )
}
function CostTable({ groups }: { groups: CostGroup[] }) {
  return (
    <div className='overflow-x-auto'>
      <table className='w-full text-left text-sm'>
        <thead className='text-muted-foreground'>
          <tr>
            {[
              '平台 / 模型',
              '调用 / 失败',
              '平台实扣',
              '估算费用',
              '输入 / 输出 token',
              '计费状态',
            ].map((s) => (
              <th key={s} className='p-3 font-medium whitespace-nowrap'>
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.length ? (
            groups.map((g) => (
              <tr key={g.provider + g.model} className='hover:bg-muted/40'>
                <td className='p-3'>
                  <span className='font-medium'>{provider(g.provider)}</span>
                  {g.model && (
                    <div className='mt-1 break-all font-mono text-xs text-muted-foreground'>
                      {g.model}
                    </div>
                  )}
                </td>
                <td className='p-3 whitespace-nowrap'>
                  {g.calls} / {g.failed}
                </td>
                <td className='p-3 whitespace-nowrap'>
                  {g.actualCalls > 0 ? usd(g.actualUsd) : '—'}
                </td>
                <td className='p-3 whitespace-nowrap'>
                  {g.estimatedCalls > 0 ? usd(g.estimatedUsd) : '—'}
                </td>
                <td className='p-3 whitespace-nowrap'>
                  {g.kind === 'model' ? (
                    <>
                      {(
                        g.inputTokens +
                        g.cacheReadTokens +
                        g.cacheWriteTokens
                      ).toLocaleString()}{' '}
                      / {g.outputTokens.toLocaleString()}
                      <div className='mt-1 text-xs text-muted-foreground'>
                        缓存命中 {g.cacheReadTokens.toLocaleString()}
                      </div>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className='p-3'>
                  <div className='min-w-32 space-y-1'>
                    {g.unknown > 0 && <p>{g.unknown} 次待核价</p>}
                    {g.quota > 0 && <p>{g.quota} 次使用平台配额</p>}
                    {g.free > 0 && <p>{g.free} 次无按次 API 费用</p>}
                    {g.subscription > 0 && (
                      <p>{g.subscription} 次订阅 / 套餐调用</p>
                    )}
                    {g.not_charged > 0 && <p>{g.not_charged} 次确认不收费</p>}
                    {!g.unknown &&
                      !g.quota &&
                      !g.free &&
                      !g.subscription &&
                      !g.not_charged && <p>已记录费用依据</p>}
                  </div>
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={6} className='p-3 text-muted-foreground'>
                暂无可核实的调用记录。
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
export function CollectionCostOverview({
  run,
  history,
}: {
  run: CollectionRun
  history: CollectionRun[]
}) {
  const [selected, setSelected] = useState('latest')
  const selectedRun =
    selected === 'latest'
      ? run
      : (history.find((r) => r.id === selected) ?? run)
  return (
    <section
      className='space-y-4 border-t border-foreground/10 pt-5'
      aria-label='执行费用概览'
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2 className='font-semibold'>执行费用与平台余额</h2>
          <p className='mt-1 text-sm text-muted-foreground'>
            汇总本轮采集、分析和翻译的调用，包含重试记录。
          </p>
        </div>
        <label className='flex items-center gap-2 text-sm'>
          查看轮次
          <select
            aria-label='查看费用的执行轮次'
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className='max-w-64 rounded-md border bg-background px-3 py-2'
          >
            <option value='latest'>本轮：{at(run.startedAt)}</option>
            {history
              .filter((r) => r.id && r.id !== run.id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {at(r.startedAt)}
                </option>
              ))}
          </select>
        </label>
      </div>
      <RunCosts
        key={selectedRun.id ?? selectedRun.startedAt}
        run={selectedRun}
      />
    </section>
  )
}
function RunCosts({ run }: { run: CollectionRun }) {
  const [loaded, setLoaded] = useState<RunBilling>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!run.billing)
  const [refreshing, setRefreshing] = useState(false)
  const [latest, setLatest] = useState<BalanceSnapshot[]>()
  const [entries, setEntries] = useState<CostEntry[]>([])
  const [cursor, setCursor] = useState<number>()
  const [details, setDetails] = useState(false)
  const [detailsBusy, setDetailsBusy] = useState(false)
  const root = `/api/collection-runs/${encodeURIComponent(run.id ?? '')}`
  const report =
    run.billing && (!loaded || run.billing.updatedAt >= loaded.updatedAt)
      ? run.billing
      : loaded
  useEffect(() => {
    let active = true
    if (!run.id) return
    void api<{ report: RunBilling }>(root + '/billing')
      .then((result) => {
        if (active) {
          setLoaded(result.report)
          setLoading(false)
        }
      })
      .catch((e) => {
        if (active) {
          setError(String(e))
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [root, run.id])
  async function refresh() {
    setRefreshing(true)
    setError('')
    try {
      const result = await post<{ balances: BalanceSnapshot[] }>(
        root + '/balances/refresh',
        {}
      )
      setLatest(result.balances)
    } catch (e) {
      setError(String(e))
    } finally {
      setRefreshing(false)
    }
  }
  async function loadDetails(next = 0) {
    setDetailsBusy(true)
    setError('')
    try {
      const result = await api<{
        report: RunBilling
        entries: CostEntry[]
        nextCursor?: number
      }>(root + `/billing?details=1&cursor=${next}`)
      setEntries((old) => (next ? [...old, ...result.entries] : result.entries))
      setCursor(result.nextCursor)
      setDetails(true)
    } catch (e) {
      setError(String(e))
    } finally {
      setDetailsBusy(false)
    }
  }
  if (loading && !report)
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        正在整理费用记录…
      </p>
    )
  if (!report)
    return (
      <p role='alert' className='text-sm text-destructive'>
        {error || '暂无费用记录。'}
      </p>
    )
  const known = report.actualUsd + report.estimatedUsd
  const actualCalls = report.groups.reduce(
    (sum, g) => sum + (g.actualCalls ?? 0),
    0
  )
  const estimatedCalls = report.groups.reduce(
    (sum, g) => sum + (g.estimatedCalls ?? 0),
    0
  )
  const incomplete = report.tracking === 'legacy' || report.unknown > 0
  const balanceProviders = [
    ...new Set([
      ...report.plannedProviders,
      ...report.before.map((b) => b.provider),
      ...report.after.map((b) => b.provider),
    ]),
  ]
  return (
    <div className='space-y-5'>
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      <p className='text-sm text-muted-foreground'>
        {at(run.startedAt)} ·{' '}
        {incomplete ? '费用统计不完整，以下为可核实部分' : '调用记录已汇总'}
        {report.note ? `。${report.note}` : ''}
      </p>
      <div className='grid gap-5 bg-muted/30 p-4 sm:grid-cols-3'>
        <div>
          <p className='text-sm text-muted-foreground'>
            已知费用合计{report.estimatedUsd > 0 ? '（含估算）' : ''}
          </p>
          <p className='mt-2 text-2xl font-semibold'>
            {actualCalls + estimatedCalls
              ? usd(known)
              : report.unknown
                ? '待核价'
                : report.calls
                  ? '无按次收费记录'
                  : '未记录'}
          </p>
          <p className='mt-1 text-sm text-muted-foreground'>
            {report.fx?.rateUsdCny && actualCalls + estimatedCalls > 0
              ? `约 ¥${(known * report.fx.rateUsdCny).toFixed(4)}`
              : '人民币换算暂不可用'}
          </p>
        </div>
        <div>
          <p className='text-sm text-muted-foreground'>
            平台返回实扣 / 按用量估算
          </p>
          <p className='mt-2 text-lg font-semibold'>
            {actualCalls ? usd(report.actualUsd) : '—'} /{' '}
            {estimatedCalls ? usd(report.estimatedUsd) : '—'}
          </p>
          <p className='mt-1 text-sm text-muted-foreground'>
            估算采用 token 或接口单价，最终以平台账单为准。
          </p>
        </div>
        <div>
          <p className='text-sm text-muted-foreground'>已记录调用 / 待核价</p>
          <p className='mt-2 text-2xl font-semibold'>
            {report.calls} / {report.unknown}
          </p>
          <p className='mt-1 text-sm text-muted-foreground'>
            未知费用未计入合计；余额查询也保留计费状态。
          </p>
        </div>
      </div>
      {report.fx?.rateUsdCny && (
        <p className='text-xs text-muted-foreground'>
          汇率：1 USD ≈ {report.fx.rateUsdCny} CNY；参考日期{' '}
          {report.fx.rateDate}；查询于 {at(report.fx.fetchedAt)}；来源{' '}
          {report.fx.source}。{report.fx.note}
        </p>
      )}
      <div>
        <h3 className='mb-2 text-sm font-semibold'>大模型费用明细</h3>
        <CostTable groups={report.groups.filter((g) => g.kind === 'model')} />
      </div>
      <div>
        <h3 className='mb-2 text-sm font-semibold'>第三方平台费用明细</h3>
        <CostTable
          groups={report.groups.filter((g) => g.kind === 'platform')}
        />
      </div>
      <div className='border-t border-foreground/10 pt-4'>
        <div className='mb-3 flex flex-wrap items-center justify-between gap-3'>
          <h3 className='text-sm font-semibold'>执行前后余额快照</h3>
          <Button
            size='sm'
            variant='outline'
            disabled={refreshing || !balanceProviders.length}
            onClick={() => void refresh()}
          >
            <RefreshCw
              className={`size-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
            />
            {refreshing ? '正在查询…' : '刷新当前余额'}
          </Button>
        </div>
        <div className='overflow-x-auto'>
          <table className='w-full text-left text-sm'>
            <thead className='text-muted-foreground'>
              <tr>
                {['平台', '开始执行前', '执行结束后', '余额变化'].map((s) => (
                  <th key={s} className='p-3 font-medium'>
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {balanceProviders.length ? (
                balanceProviders.map((id) => {
                  const before = report.before.find((b) => b.provider === id),
                    after = report.after.find((b) => b.provider === id)
                  return (
                    <tr key={id} className='hover:bg-muted/40'>
                      <td className='p-3 font-medium whitespace-nowrap'>
                        {provider(id)}
                      </td>
                      <td className='min-w-52 p-3'>
                        <BalanceValue snapshot={before} />
                      </td>
                      <td className='min-w-52 p-3'>
                        {!after &&
                        ['running', 'paused'].includes(run.status) ? (
                          '执行结束后自动查询'
                        ) : (
                          <BalanceValue snapshot={after} />
                        )}
                      </td>
                      <td className='min-w-44 p-3'>
                        <BalanceChange before={before} after={after} />
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={4} className='p-3 text-muted-foreground'>
                    本轮没有可查询的平台记录。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className='mt-2 text-sm text-muted-foreground'>
          余额变化用于核对，可能包含其他应用消费、充值或赠额变化。本轮费用以调用账本为准；手动刷新不会覆盖历史快照。TikHub
          付费余额与赠额分别显示。
        </p>
      </div>
      <Button
        size='sm'
        variant='outline'
        disabled={detailsBusy}
        onClick={() => void loadDetails()}
      >
        查看逐次调用明细
      </Button>
      <Dialog
        open={!!latest}
        onOpenChange={(open) => {
          if (!open) setLatest(undefined)
        }}
      >
        <DialogContent className='max-h-[80vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>平台当前余额</DialogTitle>
            <DialogDescription>
              本次实时查询结果；执行前后的历史快照保持不变。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-4'>
            {latest?.map((snapshot) => (
              <div key={snapshot.provider}>
                <h3 className='mb-1 text-sm font-semibold'>
                  {provider(snapshot.provider)}
                </h3>
                <div className='text-sm'>
                  <BalanceValue snapshot={snapshot} />
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={details} onOpenChange={setDetails}>
        <DialogContent className='max-h-[85vh] max-w-[95vw] overflow-auto sm:max-w-5xl'>
          <DialogHeader>
            <DialogTitle>本轮逐次调用明细</DialogTitle>
            <DialogDescription>
              含成功、失败和重试；按原币种记录，费用未知时标明待核价。
            </DialogDescription>
          </DialogHeader>
          <div className='overflow-x-auto'>
            <table className='w-full text-left text-sm'>
              <thead>
                <tr>
                  {[
                    '时间',
                    '平台 / 模型 / 接口',
                    '结果',
                    '计费依据',
                    '费用',
                  ].map((s) => (
                    <th key={s} className='p-2 font-medium whitespace-nowrap'>
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.map((e, index) => (
                  <tr key={e.id + index} className='hover:bg-muted/40'>
                    <td className='p-2 whitespace-nowrap'>{at(e.at)}</td>
                    <td className='max-w-96 p-2'>
                      <p>
                        {provider(e.provider)}
                        {e.model ? ` / ${e.model}` : ''}
                      </p>
                      <p className='mt-1 break-all font-mono text-xs text-muted-foreground'>
                        {e.endpoint ?? e.stage}
                      </p>
                      {e.note && (
                        <p className='mt-1 text-xs text-muted-foreground'>
                          {e.note}
                        </p>
                      )}
                    </td>
                    <td className='p-2'>
                      {e.status === 'succeeded' ? '成功' : '失败'}
                    </td>
                    <td className='max-w-72 p-2'>
                      <p>{basis[e.basis] ?? e.basis}</p>
                      {e.source && (
                        <p className='mt-1 break-words text-xs text-muted-foreground'>
                          {e.source}
                        </p>
                      )}
                    </td>
                    <td className='p-2 whitespace-nowrap'>
                      {e.basis === 'not_charged'
                        ? '不计费'
                        : (e.basis === 'reported' || e.basis === 'estimated') &&
                            typeof e.amountUsd === 'number'
                          ? usd(e.amountUsd)
                          : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cursor !== undefined && (
            <Button
              variant='outline'
              disabled={detailsBusy}
              onClick={() => void loadDetails(cursor)}
            >
              {detailsBusy ? '读取中…' : '加载更多'}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
