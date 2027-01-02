/**
 * Curated Antigravity (agy) slash commands & on-demand skill triggers.
 * Every Chinese subtitle stays <= 15 chars so mobile single-line rows never truncate.
 */
const COMMAND_ROWS = [
  ['compact', 'collapse', false, '压缩记忆', '对话太长费额度时，浓缩上下文', 'Compact', 'Summarize history to save quota'],
  ['ponytail', 'skill', true, '马尾辫极简', '唤醒马尾辫，用最少代码改到位', 'Ponytail Mode', 'Lazy senior dev minimal diff'],
  ['plan', 'plan', true, '先出计划', '先列步骤等你确认，不贸然改代码', 'Plan First', 'Draft a plan before editing code'],
  ['boost', 'sparkle', true, '深度思考', '多角度推演与验证，适合复杂难题', 'Deep Boost', 'Multi-angle analysis & checking'],
  ['goal', 'goal', true, '持续到底', '长任务自动推进自检，达标才停手', 'Goal Mode', 'Run thoroughly until goal is met'],
  ['grill-me', 'question', true, '追问理清', '需求模糊时，让AI追问帮你理清', 'Grill Me', 'Q&A interview to clarify design'],
  ['learn', 'lightbulb', true, '记住习惯', '把刚纠正的偏好存为长期规则', 'Learn Rule', 'Save preference for future tasks'],
  ['teamwork', 'team', true, '多代理协作', '拆分大项目，派多个子AI分工', 'Teamwork', 'Parallel agents for big projects'],
  ['browser', 'browser', true, '网页助手', '联网查资料，或打开网页测试交互', 'Browser', 'Browse pages or verify web UI'],
  ['schedule', 'schedule', true, '定时任务', '设倒计时提醒，或按周期自动执行', 'Schedule', 'Timer or recurring instruction'],
]

export const AGY_COMMANDS = Object.freeze(
  COMMAND_ROWS.map(([id, icon, needsArgs, zhName, zhDesc, enName, enDesc]) => {
    const command = `/${id}`
    return Object.freeze({
      id,
      command,
      insertText: needsArgs ? `${command} ` : command,
      needsArgs,
      icon,
      zh: Object.freeze({ name: zhName, desc: zhDesc }),
      en: Object.freeze({ name: enName, desc: enDesc }),
    })
  })
)

export function buildCommandActionHandlers({ onCommand } = {}) {
  const handlers = {}
  for (const item of AGY_COMMANDS) {
    handlers[`cmd:${item.id}`] = (_scope, event) => {
      const isEn = /^en/i.test(event?.locale ?? '')
      const customToast = onCommand?.(item, isEn)
      const toast = customToast || (item.needsArgs
        ? (isEn ? `Inserted ${item.command} — add your task` : `已填入 ${item.command} ，请接着输入需求`)
        : (isEn ? `Inserted ${item.command} — tap Send` : `已填入 ${item.command}，点发送即可执行`))
      return { insert: item.insertText, copy: item.insertText, toast }
    }
  }
  return handlers
}
