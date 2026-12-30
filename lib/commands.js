/**
 * Curated Antigravity (agy) interactive slash commands with concise,
 * beginner-friendly explanations in Chinese and English.
 *
 * Every icon name is verified against DSH Go's 162-icon whitelist.
 */
export const AGY_COMMANDS = Object.freeze([
  {
    id: 'compact',
    command: '/compact',
    insertText: '/compact',
    needsArgs: false,
    icon: 'collapse',
    zh: {
      name: '压缩上下文',
      desc: '对话太长变卡或费额度时，浓缩历史记忆',
    },
    en: {
      name: 'Compact Context',
      desc: 'Summarize history to free context & save quota',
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
      desc: '复杂任务先列步骤给你确认，不贸然改代码',
    },
    en: {
      name: 'Step-by-Step Plan',
      desc: 'Draft an execution plan before editing files',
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
      desc: '多视角推演并严格验证，适合高难任务或排障',
    },
    en: {
      name: 'Deep Reasoning',
      desc: 'Multi-angle thinking & rigorous verification',
    },
  },
  {
    id: 'goal',
    command: '/goal',
    insertText: '/goal ',
    needsArgs: true,
    icon: 'goal',
    zh: {
      name: '死磕到底',
      desc: '长任务持续推进并自检，直到彻底达标才停',
    },
    en: {
      name: 'Run Until Done',
      desc: 'Keep working thoroughly until the goal is met',
    },
  },
  {
    id: 'grill-me',
    command: '/grill-me',
    insertText: '/grill-me ',
    needsArgs: true,
    icon: 'question',
    zh: {
      name: '追问理清需求',
      desc: '想法还模糊时，让 AI 提问帮你把细节定准',
    },
    en: {
      name: 'Clarify Requirements',
      desc: 'Interactive Q&A interview to align decisions',
    },
  },
  {
    id: 'learn',
    command: '/learn',
    insertText: '/learn ',
    needsArgs: true,
    icon: 'lightbulb',
    zh: {
      name: '记住偏好',
      desc: '把刚纠正的习惯或配置存成规则，下次不再犯',
    },
    en: {
      name: 'Persist Rule',
      desc: 'Save a correction or preference for future runs',
    },
  },
  {
    id: 'teamwork',
    command: '/teamwork',
    insertText: '/teamwork ',
    needsArgs: true,
    icon: 'team',
    zh: {
      name: '多代理组队',
      desc: '大工程自动拆分子任务，派多个 AI 并行分工',
    },
    en: {
      name: 'Agent Teamwork',
      desc: 'Coordinate multiple agents on large projects',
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
      desc: '派浏览器子代理检索网页资料或测试页面交互',
    },
    en: {
      name: 'Browser Subagent',
      desc: 'Search websites, read docs, or verify web UI',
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
      desc: '设置倒计时提醒或按周期重复执行的自动指令',
    },
    en: {
      name: 'Schedule Task',
      desc: 'Run an instruction on a timer or recurring schedule',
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
        ? (isEn ? `Inserted ${item.command} — add your prompt` : `已填入 ${item.command} ，请补充需求后发送`)
        : (isEn ? `Inserted ${item.command} — tap Send` : `已填入 ${item.command}（点发送即可执行）`)
      return {
        insert: item.insertText,
        copy: item.insertText,
        toast,
      }
    }
  }
  return handlers
}
