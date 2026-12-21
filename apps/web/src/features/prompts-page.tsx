import { useCallback, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FileText, History, Save } from 'lucide-react'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { api, post, put } from '@/lib/api'
import { navigate } from '@/lib/navigation'
import { PromptWorkflow } from './prompt-workflow'

interface PromptItem {
  name: string
  label: string
  stage: string
  revision: string
  customized: boolean
  variables: string[]
  updatedAt: string | null
}
interface PromptFile extends PromptItem {
  content: string
  versions: {
    id: string
    createdAt: string
    action: string
    revision: string
  }[]
}
const endpoint = (name: string) => `/api/prompts/${encodeURIComponent(name)}`
const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { hour12: false })

export function PromptsPage() {
  const [items, setItems] = useState<PromptItem[]>([])
  const [file, setFile] = useState<PromptFile>()
  const [draft, setDraft] = useState('')
  const [view, setView] = useState<'edit' | 'preview'>('preview')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [history, setHistory] = useState(false)
  const [restoreId, setRestoreId] = useState<string>()
  const [discard, setDiscard] = useState(false)
  const pending = useRef<(() => void) | null>(null)
  const allowNavigation = useRef(false)
  const sequence = useRef(0)
  const mounted = useRef(false)
  const dirty = !!file && draft !== file.content

  const open = useCallback(async (name: string) => {
    const current = ++sequence.current
    setLoading(true)
    setError('')
    setMessage('')
    try {
      const value = await api<PromptFile>(endpoint(name))
      if (current !== sequence.current || !mounted.current) return
      setFile(value)
      setDraft(value.content)
      setView('preview')
    } catch (e) {
      if (current === sequence.current && mounted.current) setError(String(e))
    } finally {
      if (current === sequence.current && mounted.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    let active = true
    void api<{ items: PromptItem[] }>('/api/prompts')
      .then(({ items: list }) => {
        if (!active) return
        setItems(list)
        if (list[0]) void open(list[0].name)
        else setLoading(false)
      })
      .catch((e) => {
        if (active) {
          setError(String(e))
          setLoading(false)
        }
      })
    return () => {
      active = false
      mounted.current = false
    }
  }, [open])
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault()
    }
    const leaving = (event: Event) => {
      if (allowNavigation.current) {
        allowNavigation.current = false
        return
      }
      if (!dirty) return
      event.preventDefault()
      const { url, replace } = (
        event as CustomEvent<{ url: string; replace: boolean }>
      ).detail
      pending.current = () => {
        allowNavigation.current = true
        navigate(url, replace)
      }
      setDiscard(true)
    }
    window.addEventListener('beforeunload', unload)
    window.addEventListener('airadar:before-navigate', leaving)
    return () => {
      window.removeEventListener('beforeunload', unload)
      window.removeEventListener('airadar:before-navigate', leaving)
    }
  }, [dirty])
  function select(name: string) {
    if (busy || name === file?.name) return
    if (dirty) {
      pending.current = () => {
        void open(name)
      }
      setDiscard(true)
    } else void open(name)
  }
  function apply(value: PromptFile) {
    setFile(value)
    setDraft(value.content)
    setItems((list) =>
      list.map((item) => (item.name === value.name ? value : item))
    )
  }
  async function save() {
    if (!file || !dirty || busy || loading) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      apply(
        await put<PromptFile>(endpoint(file.name), {
          content: draft,
          revision: file.revision,
        })
      )
      setMessage(
        '已校验并保存。下次执行使用新版本，正在执行的任务继续使用原版本。'
      )
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  async function restore() {
    if (!file || !restoreId || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      apply(
        await post<PromptFile>(endpoint(file.name) + '/restore', {
          versionId: restoreId,
          revision: file.revision,
        })
      )
      setRestoreId(undefined)
      setHistory(false)
      setMessage('历史版本已恢复并保存，下次执行生效。恢复前的版本仍保留。')
    } catch (e) {
      setError(String(e))
      setRestoreId(undefined)
      setHistory(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <PageHeader
        title='流程与提示词'
        description='查看完整执行流程，编辑每个环节实际使用的提示词。'
      />
      <div className='min-h-0 flex-1 overflow-y-auto p-4 pb-24 md:p-6 lg:pb-6'>
        <div className='mx-auto max-w-[1600px] space-y-5'>
          <PromptWorkflow selected={file?.name} onSelect={select} />
          <div className='flex flex-col gap-5 md:flex-row md:gap-0'>
            <aside
              aria-label='提示词文件'
              className='shrink-0 md:w-72 md:pr-5 lg:w-80'
            >
              <h2 className='mb-2 font-semibold'>
                提示词文件{' '}
                <span className='ml-1 font-mono text-sm text-muted-foreground'>
                  {items.length || ''}
                </span>
              </h2>
              <p className='mb-3 text-sm text-muted-foreground'>
                按执行环节排列，引用片段也可单独编辑。
              </p>
              <nav
                aria-label='选择提示词文件'
                className='max-h-64 space-y-1 overflow-y-auto md:max-h-[760px]'
              >
                {items.map((item) => (
                  <button
                    type='button'
                    key={item.name}
                    disabled={busy}
                    onClick={() => select(item.name)}
                    aria-current={item.name === file?.name ? 'true' : undefined}
                    className={`flex w-full items-start gap-2 rounded-md p-3 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 ${item.name === file?.name ? 'bg-primary/10 text-primary' : 'hover:bg-muted/60'}`}
                  >
                    <FileText className='mt-0.5 size-4 shrink-0' />
                    <span className='min-w-0'>
                      <span className='block text-sm font-medium'>
                        {item.label}
                      </span>
                      <span className='mt-1 block break-all font-mono text-xs text-muted-foreground'>
                        {item.name}
                      </span>
                      <span className='mt-1 block text-xs text-muted-foreground'>
                        {item.stage}
                        {item.customized ? ' · 已自定义' : ' · 默认版本'}
                      </span>
                    </span>
                  </button>
                ))}
              </nav>
            </aside>
            <section
              aria-label='Markdown 提示词编辑器'
              aria-busy={loading || busy}
              className='min-w-0 flex-1 md:border-l md:border-foreground/10 md:pl-5'
            >
              <div className='mb-3 flex flex-wrap items-start justify-between gap-3'>
                <div className='min-w-0'>
                  <h2 className='break-all font-semibold'>
                    {file?.label ?? '选择提示词文件'}
                  </h2>
                  {file && (
                    <p className='mt-1 break-all font-mono text-xs text-muted-foreground'>
                      {file.name}
                    </p>
                  )}
                </div>
                <div className='flex items-center gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={!file || busy || loading}
                    onClick={() => setHistory(true)}
                  >
                    <History className='size-4' />
                    历史版本
                  </Button>
                  <Button
                    size='sm'
                    disabled={!dirty || busy || loading}
                    onClick={() => void save()}
                  >
                    <Save className='size-4' />
                    {busy ? '保存中…' : '校验并保存'}
                  </Button>
                </div>
              </div>
              <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
                <div
                  className='flex gap-1'
                  role='group'
                  aria-label='编辑器显示方式'
                >
                  <Button
                    size='sm'
                    variant={view === 'edit' ? 'secondary' : 'ghost'}
                    aria-pressed={view === 'edit'}
                    onClick={() => setView('edit')}
                  >
                    Markdown 编辑
                  </Button>
                  <Button
                    size='sm'
                    variant={view === 'preview' ? 'secondary' : 'ghost'}
                    aria-pressed={view === 'preview'}
                    onClick={() => setView('preview')}
                  >
                    预览
                  </Button>
                </div>
                <span className='text-sm text-muted-foreground'>
                  {dirty
                    ? '有未保存的修改'
                    : file?.updatedAt
                      ? `保存于 ${date(file.updatedAt)}`
                      : '正在使用默认版本'}
                </span>
              </div>
              {error && (
                <p
                  role='alert'
                  className='mb-3 border-l-2 border-destructive bg-destructive/5 p-3 text-sm text-destructive'
                >
                  {error}
                </p>
              )}
              {message && (
                <p
                  role='status'
                  className='mb-3 border-l-2 border-primary bg-primary/5 p-3 text-sm'
                >
                  {message}
                </p>
              )}
              {loading ? (
                <p
                  role='status'
                  className='py-12 text-sm text-muted-foreground'
                >
                  正在读取提示词…
                </p>
              ) : file ? (
                <>
                  {view === 'edit' ? (
                    <Textarea
                      aria-label='Markdown 提示词内容'
                      spellCheck={false}
                      disabled={busy}
                      value={draft}
                      onChange={(e) => {
                        setDraft(e.target.value)
                        setMessage('')
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                          e.preventDefault()
                          void save()
                        }
                      }}
                      className='min-h-[560px] resize-y rounded-[6px] bg-muted/20 p-4 font-mono text-sm leading-7 md:min-h-[660px]'
                    />
                  ) : (
                    <div className='min-h-[560px] overflow-x-auto rounded-[6px] bg-muted/20 p-5 text-sm leading-7 [&_h1]:my-5 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:my-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:my-3 [&_h3]:font-semibold [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-[6px] [&_pre]:bg-muted [&_pre]:p-4 [&_code]:font-mono [&_a]:text-primary [&_a]:underline [&_table]:w-full [&_td]:p-2 [&_th]:p-2'>
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {draft}
                      </ReactMarkdown>
                    </div>
                  )}
                  <p className='mt-3 text-sm text-muted-foreground'>
                    保存前会检查必要标题、模板变量和输出字段。保存后下次执行生效，修改不会随程序升级丢失。
                  </p>
                  {file.variables.length > 0 && (
                    <p className='mt-2 break-words text-xs leading-6 text-muted-foreground'>
                      需保留的变量：
                      {file.variables.map((v) => `{{${v}}}`).join('、')}
                    </p>
                  )}
                </>
              ) : (
                <Button
                  variant='outline'
                  onClick={() => window.location.reload()}
                >
                  重新加载
                </Button>
              )}
            </section>
          </div>
        </div>
      </div>
      <Dialog
        open={discard}
        onOpenChange={(value) => {
          setDiscard(value)
          if (!value) pending.current = null
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>还有未保存的修改</DialogTitle>
            <DialogDescription>
              离开后，这次修改将丢失。你可以先返回编辑器保存。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => {
                pending.current = null
                setDiscard(false)
              }}
            >
              返回编辑
            </Button>
            <Button
              variant='destructive'
              onClick={() => {
                const action = pending.current
                pending.current = null
                setDiscard(false)
                action?.()
              }}
            >
              放弃修改并继续
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={history} onOpenChange={setHistory}>
        <DialogContent className='max-h-[80vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>历史版本</DialogTitle>
            <DialogDescription>
              {file?.name}。恢复会新增一条版本记录，保留已有历史。
            </DialogDescription>
          </DialogHeader>
          {file?.versions.length ? (
            <div className='space-y-2'>
              {[...file.versions].reverse().map((v, index) => (
                <div
                  key={v.id}
                  className='flex items-center justify-between gap-3 rounded-md bg-muted/30 p-3'
                >
                  <div>
                    <p className='text-sm font-medium'>
                      {v.action}
                      {index === 0 ? ' · 当前版本' : ''}
                    </p>
                    <p className='mt-1 text-xs text-muted-foreground'>
                      {date(v.createdAt)}
                    </p>
                  </div>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busy || index === 0}
                    onClick={() => setRestoreId(v.id)}
                  >
                    恢复
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className='py-6 text-sm text-muted-foreground'>
              尚无修改记录。首次保存时会同时保留初始版本。
            </p>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!restoreId}
        onOpenChange={(value) => {
          if (!value && !busy) setRestoreId(undefined)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>恢复这个历史版本？</DialogTitle>
            <DialogDescription>
              恢复后下次执行生效。
              {dirty
                ? '编辑器中尚未保存的修改将被替换。'
                : '当前已保存的版本仍可在历史记录中找到。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant='outline'
              disabled={busy}
              onClick={() => setRestoreId(undefined)}
            >
              取消
            </Button>
            <Button disabled={busy} onClick={() => void restore()}>
              {busy ? '恢复中…' : '确认恢复'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
