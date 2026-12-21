const names = {
  screen: '00-YouTube简介预筛选.md',
  classify: '01-中文总结与内容判定.md',
  score: '02-内容分析与评分.md',
  translate: '03-英文内容意译.md',
  summary: '04-AIHOT长文总结.md',
  xTranslate: '05-AIHOT-X帖子翻译.md',
  short: '06-AIHOT-X短帖.md',
  long: '06-AIHOT-X长帖.md',
  shortQuote: '06-AIHOT-X短帖引用.md',
  longQuote: '06-AIHOT-X长帖引用.md',
  repair: '07-AIHOT-X措辞修订.md',
  video: '08-视频金字塔摘要.md',
}

export function PromptWorkflow({
  selected,
  onSelect,
}: {
  selected?: string
  onSelect: (name: string) => void
}) {
  const nodes = [
    {
      title: '01 扫描已开启信源',
      lines: ['按时间窗口分页获取列表', '支持增量采集与断点继续'],
      files: [],
    },
    {
      title: '02 去重与采集范围',
      lines: ['识别已完成内容，避免重复分析', '媒体开关排除项 → 未处理'],
      files: [],
    },
    {
      title: '03 保存待分析任务',
      lines: ['记录作品及列表原始数据', '保留进度，进入分析队列'],
      files: [],
    },
    {
      title: '04 YouTube 预筛选',
      lines: ['按标题、简介与用户画像判断', '明显无关 → 未处理；不确定保留'],
      files: [names.screen],
    },
    {
      title: '05 获取完整材料',
      lines: ['获取正文、文章或视频字幕', '缺字幕等无法处理项 → 未处理'],
      files: [],
    },
    {
      title: '06 分类与垃圾判断',
      lines: ['分类、主题与关键词', '垃圾 → 垃圾列表，停止后续分析'],
      files: [names.classify],
    },
    {
      title: '07 中文摘要',
      lines: ['非 X 长文 → 长文总结', '视频 → 金字塔摘要；短文跳过'],
      files: [names.summary, names.video],
    },
    {
      title: '08 内容分析与评分',
      lines: ['结合实质信息评估阅读价值', '生成 0–100 分，保存分析结果'],
      files: [names.score],
    },
    {
      title: '09 X 中文文案',
      lines: ['高于 50 分优先理解总结', '其他按长短、引用上下文生成'],
      files: [names.summary, names.short, names.long],
    },
    {
      title: '10 引用与措辞检查',
      lines: ['引用片段按长短拼接到文案', '文案有问题 → 修订；无需则跳过'],
      files: [names.shortQuote, names.longQuote, names.repair],
    },
    {
      title: '11 按条件全文翻译',
      lines: ['英文、非垃圾且符合翻译条件', '分段翻译，保留翻译进度'],
      files: [names.xTranslate, names.translate],
    },
    {
      title: '12 保存与完成',
      lines: ['保存正文、摘要、评分和日志', '未翻译项保留原因，可手动处理'],
      files: [],
    },
  ].map((node, index) => {
    const row = Math.floor(index / 4)
    const column = row % 2 === 0 ? index % 4 : 3 - (index % 4)
    return { ...node, x: 12 + column * 238, y: 16 + row * 188 }
  })
  return (
    <section
      aria-labelledby='workflow-title'
      className='border-b border-foreground/10 pb-5'
    >
      <div className='mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1'>
        <h2 id='workflow-title' className='font-semibold'>
          从采集到入库的执行流程
        </h2>
        <p className='text-sm text-muted-foreground'>
          按箭头阅读，点击文件可直接编辑对应提示词。
        </p>
      </div>
      <div className='overflow-x-auto rounded-[6px] bg-muted/30'>
        <svg
          viewBox='0 0 960 604'
          className='w-full min-w-[900px]'
          role='group'
          aria-label='采集执行流程图'
        >
          <defs>
            <marker
              id='prompt-arrow'
              markerWidth='7'
              markerHeight='7'
              refX='6'
              refY='3.5'
              orient='auto'
            >
              <path d='M0 0L7 3.5L0 7' fill='currentColor' />
            </marker>
          </defs>
          <g
            fill='none'
            stroke='currentColor'
            className='text-muted-foreground/60'
            strokeWidth='1.3'
            markerEnd='url(#prompt-arrow)'
          >
            {nodes.slice(0, -1).map((node, index) => {
              const next = nodes[index + 1]!
              const d =
                node.y !== next.y
                  ? `M${node.x + 100} ${node.y + 164}V${next.y - 3}`
                  : next.x > node.x
                    ? `M${node.x + 204} ${node.y + 72}H${next.x - 4}`
                    : `M${node.x} ${node.y + 72}H${next.x + 208}`
              return <path key={node.title} d={d} />
            })}
          </g>
          {nodes.map((node) => (
            <foreignObject
              key={node.title}
              x={node.x}
              y={node.y}
              width='204'
              height='178'
            >
              <div className='h-full px-3 py-3'>
                <h3 className='mb-2 text-[13px] font-semibold'>{node.title}</h3>
                {node.lines.map((line) => (
                  <p
                    key={line}
                    className='text-xs leading-5 text-muted-foreground'
                  >
                    {line}
                  </p>
                ))}
                <div className='mt-2 flex flex-col items-start gap-1'>
                  {node.files.map((name) => (
                    <button
                      key={name}
                      type='button'
                      onClick={() => onSelect(name)}
                      aria-label={`编辑 ${name}`}
                      aria-pressed={selected === name}
                      className={`max-w-full truncate rounded-sm px-1 text-left text-xs leading-5 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring ${selected === name ? 'bg-primary/10 font-medium text-primary' : 'text-primary'}`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            </foreignObject>
          ))}
          <text x='24' y='592' className='fill-muted-foreground text-xs'>
            X 文案环节仅用于 X 短帖与图片帖；非 X 内容直接进入翻译判断。
          </text>
        </svg>
      </div>
      <div className='mt-3 grid gap-3 text-sm text-muted-foreground md:grid-cols-3'>
        <p>
          <span className='font-medium text-foreground'>筛选分支：</span>
          重复内容跳过；范围排除、明显无关或缺少材料进入未处理；垃圾停止后续分析。
        </p>
        <p>
          <span className='font-medium text-foreground'>翻译分支：</span>
          非英文或不满足条件则跳过。字幕视频还受评分和时长限制，可在内容详情手动处理。
        </p>
        <p>
          <span className='font-medium text-foreground'>失败处理：</span>
          临时模型错误自动重试；凭证、余额或持续失败时暂停采集，修复后继续，进度保留。
        </p>
      </div>
    </section>
  )
}
