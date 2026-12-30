/**
 * Curated Antigravity (agy) interactive slash commands with ultra-crisp,
 * single-line explanations (<= 14 Chinese chars) guaranteed not to truncate on mobile.
 */
export const AGY_COMMANDS = Object.freeze([
  {
    id: 'compact',
    command: '/compact',
    insertText: '/compact',
    needsArgs: false,
    icon: 'collapse',
    zh: {
      name: '压缩记忆',
      desc: '对话太长费额度时，浓缩上下文',
    },
    en: {
      name: 'Compact',
      desc: 'Summarize history to save quota',
    },
  },
  {
    id: 'plan',
    command: '/plan',
    insertText: '/plan ',
    needsArgs: true,
    icon: 'plan',
    zh: {
      name: '先出计划',
      desc: '先列步骤等你确认，不贸然改代码',
    },
    en: {
      name: 'Plan First',
      desc: 'Draft a plan before editing code',
    },
  },
  {
    id: 'boost',
    command: '/boost',
    insertText: '/boost ',
    needsArgs: true,
    icon: 'sparkle',
    zh: {
      name: '深度思考',
      desc: '多角度推演与验证，适合复杂难题',
    },
    en: {
      name: 'Deep Boost',
      desc: 'Multi-angle analysis & checking',
    },
  },
  {
    id: 'goal',
    command: '/goal',
    insertText: '/goal ',
    needsArgs: true,
    icon: 'goal',
    zh: {
      name: '持续到底',
      desc: '长任务自动推进自检，达标才停手',
    },
    en: {
      name: 'Goal Mode',
      desc: 'Run thoroughly until goal is met',
    },
  },
  {
    id: 'grill-me',
    command: '/grill-me',
    insertText: '/grill-me ',
    needsArgs: true,
    icon: 'question',
    zh: {
      name: '追问理清',
      desc: '需求模糊时，让AI追问帮你理清',
    },
    en: {
      name: 'Grill Me',
      desc: 'Q&A interview to clarify design',
    },
  },
  {
    id: 'learn',
    command: '/learn',
    insertText: '/learn ',
    needsArgs: true,
    icon: 'lightbulb',
    zh: {
      name: '记住习惯',
      desc: '把刚纠正的偏好存为长期规则',
    },
    en: {
      name: 'Learn Rule',
      desc: 'Save preference for future tasks',
    },
  },
  {
    id: 'teamwork',
    command: '/teamwork',
    insertText: '/teamwork ',
    needsArgs: true,
    icon: 'team',
    zh: {
      name: '多代理协作',
      desc: '拆分大项目，派多个子AI分工',
    },
    en: {
      name: 'Teamwork',
      desc: 'Parallel agents for big projects',
    },
  },
  {
    id: 'browser',
    command: '/browser',
    insertText: '/browser ',
    needsArgs: true,
    icon: 'browser',
    zh: {
      name: '网页助手',
      desc: '联网查资料，或打开网页测试交互',
    },
    en: {
      name: 'Browser',
      desc: 'Browse pages or verify web UI',
    },
  },
  {
    id: 'schedule',
    command: '/schedule',
    insertText: '/schedule ',
    needsArgs: true,
    icon: 'schedule',
    zh: {
      name: '定时任务',
      desc: '设倒计时提醒，或按周期自动执行',
    },
    en: {
      name: 'Schedule',
      desc: 'Timer or recurring instruction',
    },
  },
])

/**
 * Build panel action map (`cmd:<id>` -> handler returning `{ insert, copy, toast }`).
 */
export function buildCommandActionHandlers() {
  const handlers = {}
  for (const item of AGY_COMMANDS) {
    handlers[`cmd:${item.id}`] = (_scope, event) => {
      const isEn = event?.locale?.toLowerCase?.().startsWith('en')
      const toast = item.needsArgs
        ? (isEn ? `Inserted ${item.command} — add your task` : `已填入 ${item.command} ，请接着输入需求`)
        : (isEn ? `Inserted ${item.command} — tap Send` : `已填入 ${item.command}，点发送即可执行`)
      return {
        insert: item.insertText,
        copy: item.insertText,
        toast,
      }
    }
  }
  return handlers
}
