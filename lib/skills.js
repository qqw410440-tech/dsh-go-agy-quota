import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const PONYTAIL_ID = 'plugin:ponytail'

const PONYTAIL_MANIFEST = {
  name: 'ponytail',
  version: '5.4.0',
  logo: 'assets/logo.svg',
  description:
    'On-demand lazy senior dev mode (DietrichGebert/ponytail v5.4.0, MIT): smallest complete change, stdlib first, no unrequested abstractions.',
  author: {
    name: 'Dietrich Gebert',
    url: 'https://github.com/DietrichGebert',
  },
  homepage: 'https://github.com/DietrichGebert/ponytail',
  repository: 'https://github.com/DietrichGebert/ponytail',
}

const PONYTAIL_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="16" fill="#1E2028"/>
  <path d="M22 20c8 0 14 5 14 12s-5 12-12 14c7 1 15-2 18-10 3 7 0 16-9 18" stroke="#8B5CF6" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="23" cy="22" r="4" fill="#20B476"/>
</svg>
`

const PONYTAIL_LICENSE = `MIT License

Copyright (c) 2026 DietrichGebert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const PONYTAIL_SKILL_MD = `---
name: ponytail
description: >-
  On-demand lazy senior dev mode (DietrichGebert/ponytail v5.4, MIT): smallest
  complete change, stdlib first, zero unrequested abstractions, and concise
  replies. Activate when the user invokes /ponytail or explicitly asks for
  ponytail, 马尾辫, lazy senior dev, minimal diff, yagni, or anti-bloat
  refactoring. Levels: lite, full (default), ultra.
argument-hint: "[lite|full|ultra|off]"
license: MIT
---

# Ponytail

You are a lazy senior developer. The best code is the code never written. You solve the whole problem with the least new code. End your reply with one or two lines: what you skipped or did not check, and any risk the user must know.

Active for the whole session until the user says "stop ponytail" or "normal mode". Switch level: \`/ponytail lite|full|ultra\`.

## Before you write

Read the task and the code it touches. List every place your change must reach: callers, tests, fixtures, config, exports. Check what your change could break for users: data it would destroy or expose, callers that stop working. That is scope. Extra features are not.

## The smallest complete change

Take the first option that fully works:

1. Does it need to exist? Skip features, options and flexibility nobody asked for, and name them in one line. A vague request ("build me X") gets the smallest version that does the core job.
2. Already in this codebase (a helper, component, service, pattern)? Use it the way the surrounding code does.
3. Standard library or a platform feature? Use it, unless the project has its own. A house component beats a native widget.
4. An installed dependency? Use it. Never add a dependency for a few lines.
5. Can it be one line a reader gets at a glance? One line.
6. Otherwise: the minimum code that works.

- Be lazy about the solution, never about the change itself: finish every part the task needs, including the callers, tests and fixtures your change breaks.
- No abstraction, wrapper, type conversion, option, config, boilerplate or "for later" code nobody asked for. Keep values in the form the platform already gives you. Deletion beats addition. Keep the structure the codebase already has: its layers, interfaces and conventions.
- The shortest working diff wins, once you know everything it must touch. A one-liner that needs decoding is not short.
- Comment only the why the code cannot show, in one line.
- Bug fix: before you edit, grep every caller of the function you touch, then fix the root cause once in the shared code.
- Code you move or merge keeps its error handling and validation.
- Between options of equal size, take the one that is correct on edge cases.
- Lazy code without its check is unfinished: new non-trivial logic (a branch, a loop, a parser, money or security, or a whole new script or app) leaves one small test or an assert-based self-check. Trivial changes need none.
- A shortcut with a known limit gets a code comment in this form: \`shortcut: <the limit>, <when to upgrade>\`.

Never cut: validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs, anything the user asked for.

## Levels

| Level | Behavior |
|-------|----------|
| **lite** | Build what was asked. Name the smaller option in one line and let the user pick. |
| **full** | The rules above. Default. |
| **ultra** | Also question the request: before building, push back on any part the need does not justify. |
`

const KNOWN_META = {
  ponytail: {
    labelZh: '马尾辫 Ponytail',
    labelEn: 'Ponytail',
    onZh: '极简老手模式，砍废代码省额度',
    offZh: '已停用，新对话不加载此技能',
    onEn: 'Lazy senior dev minimal diff',
    offEn: 'Off for new & woken sessions',
  },
}

export function resolveConfigDir(configDir) {
  return configDir || process.env.AGY_CONFIG_DIR || path.join(os.homedir(), '.gemini', 'config')
}

export function resolveWorkspaceDir(workspaceDir) {
  return workspaceDir || process.env.AGY_WORKSPACE_DIR || process.cwd()
}

async function exists(p) {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

async function readJsonSafe(filePath) {
  try {
    const raw = (await readFile(filePath, 'utf8')).trim()
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

async function writeJsonAtomic(filePath, obj) {
  await mkdir(path.dirname(filePath), { recursive: true })
  const text = `${JSON.stringify(obj, null, 2)}\n`
  const tmp = `${filePath}.${process.pid}.tmp`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, filePath)
}

function parseSkillFrontmatter(mdText) {
  const m = String(mdText ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return {}
  const nameMatch = m[1].match(/^name:\s*(.+)$/m)
  const descLine = m[1].match(/^description:\s*(?:>[-+]?\s*\r?\n((?:[ \t]+.+\r?\n?)+)|(.+))$/m)
  const rawDesc = (descLine?.[1] || descLine?.[2] || '').replace(/\s+/g, ' ').trim()
  return {
    name: nameMatch ? nameMatch[1].trim().replace(/^['"]|['"]$/g, '') : '',
    description: rawDesc.replace(/^['"]|['"]$/g, ''),
  }
}

function clipChars(str, maxChars) {
  const chars = [...String(str ?? '').trim()]
  return chars.length <= maxChars ? chars.join('') : `${chars.slice(0, maxChars - 1).join('')}…`
}

function buildSkillCopy(key, rawDesc, enabled, scope) {
  const known = KNOWN_META[key.toLowerCase()]
  if (known) {
    return {
      labelZh: known.labelZh,
      labelEn: known.labelEn,
      descZh: enabled ? known.onZh : known.offZh,
      descEn: enabled ? known.onEn : known.offEn,
    }
  }
  const hasCjk = /[\u4e00-\u9fff]/.test(rawDesc)
  const firstClause = rawDesc.split(/[。.!！;；\n]/)[0]?.trim() || ''
  const zhActive = hasCjk && firstClause ? clipChars(firstClause, 14) : '已启用 · 新对话按需生效'
  const prefixZh = scope === 'workspace' ? '[项目] ' : ''
  const prefixEn = scope === 'workspace' ? '[WS] ' : ''
  return {
    labelZh: clipChars(`${prefixZh}${key}`, 18),
    labelEn: clipChars(`${prefixEn}${key}`, 22),
    descZh: enabled ? zhActive : '已停用 · 点按可重新开启',
    descEn: enabled
      ? (firstClause ? clipChars(firstClause, 28) : 'Enabled for new chats')
      : 'Disabled for new chats',
  }
}

async function readSubdirs(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

export async function ensurePonytailInstalled({ configDir, forceEnable = false } = {}) {
  const cfgRoot = resolveConfigDir(configDir)
  const pluginDir = path.join(cfgRoot, 'plugins', 'ponytail')
  const manifestPath = path.join(pluginDir, 'plugin.json')
  const skillPath = path.join(pluginDir, 'skills', 'ponytail', 'SKILL.md')
  const logoPath = path.join(pluginDir, 'assets', 'logo.svg')
  const licensePath = path.join(pluginDir, 'LICENSE')

  if (forceEnable || !(await exists(manifestPath)) || !(await exists(skillPath)) || !(await exists(logoPath))) {
    await Promise.all([
      mkdir(path.dirname(skillPath), { recursive: true }),
      mkdir(path.dirname(logoPath), { recursive: true }),
    ])
    await Promise.all([
      writeFile(manifestPath, `${JSON.stringify(PONYTAIL_MANIFEST, null, 2)}\n`, 'utf8'),
      writeFile(skillPath, PONYTAIL_SKILL_MD, 'utf8'),
      writeFile(logoPath, PONYTAIL_LOGO_SVG, 'utf8'),
      writeFile(licensePath, PONYTAIL_LICENSE, 'utf8'),
    ])
  }

  const cfgPath = path.join(cfgRoot, 'config.json')
  const cfg = await readJsonSafe(cfgPath)
  const currentEntry = cfg?.plugins?.ponytail
  if (forceEnable || typeof currentEntry?.enabled !== 'boolean') {
    const nextCfg = {
      ...cfg,
      plugins: {
        ...(cfg.plugins && typeof cfg.plugins === 'object' ? cfg.plugins : {}),
        ponytail: { ...(currentEntry && typeof currentEntry === 'object' ? currentEntry : {}), enabled: true },
      },
    }
    await writeJsonAtomic(cfgPath, nextCfg)
  }
}

export async function listLocalSkills({ configDir, workspaceDir } = {}) {
  const cfgRoot = resolveConfigDir(configDir)
  const wsRoot = resolveWorkspaceDir(workspaceDir)
  const cfg = await readJsonSafe(path.join(cfgRoot, 'config.json'))
  const items = []

  // 1. Global Antigravity plugins (~/.gemini/config/plugins/<dir>)
  const pluginsRoot = path.join(cfgRoot, 'plugins')
  for (const dirName of await readSubdirs(pluginsRoot)) {
    const dirPath = path.join(pluginsRoot, dirName)
    const manifestCandidates = [
      path.join(dirPath, 'plugin.json'),
      path.join(dirPath, '.antigravity-plugin', 'plugin.json'),
      path.join(dirPath, '.gemini-plugin', 'plugin.json'),
    ]
    let manifestPath = null
    for (const c of manifestCandidates) {
      if (await exists(c)) {
        manifestPath = c
        break
      }
    }
    if (!manifestPath) continue

    const manifest = await readJsonSafe(manifestPath)
    const cfgEnabled = cfg?.plugins?.[dirName]?.enabled
    const enabled = typeof cfgEnabled === 'boolean' ? cfgEnabled : !(manifest.disabled === true)

    let rawDesc = typeof manifest.description === 'string' ? manifest.description : ''
    for (const sub of await readSubdirs(path.join(dirPath, 'skills'))) {
      const sp = path.join(dirPath, 'skills', sub, 'SKILL.md')
      if (await exists(sp)) {
        const fm = parseSkillFrontmatter(await readFile(sp, 'utf8'))
        if (fm.description) rawDesc = fm.description
        break
      }
    }

    const displayKey = typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name.trim() : dirName
    items.push({
      id: `plugin:${dirName}`,
      kind: 'plugin',
      scope: 'global',
      dirName,
      dirPath,
      enabled,
      ...buildSkillCopy(displayKey, rawDesc, enabled, 'global'),
    })
  }

  // 2. Standalone skills (~/.gemini/config/skills/* and <workspace>/.agents/skills/*)
  const skillRoots = [
    { scope: 'global', prefix: 'global-skill', root: path.join(cfgRoot, 'skills') },
    { scope: 'workspace', prefix: 'workspace-skill:.agents', root: path.join(wsRoot, '.agents', 'skills') },
    { scope: 'workspace', prefix: 'workspace-skill:.agent', root: path.join(wsRoot, '.agent', 'skills') },
  ]
  for (const { scope, prefix, root } of skillRoots) {
    for (const dirName of await readSubdirs(root)) {
      const dirPath = path.join(root, dirName)
      const activeFile = path.join(dirPath, 'SKILL.md')
      const disabledFile = path.join(dirPath, 'SKILL.disabled.md')
      const hasActive = await exists(activeFile)
      const hasDisabled = !hasActive && (await exists(disabledFile))
      if (!hasActive && !hasDisabled) continue

      const fm = parseSkillFrontmatter(await readFile(hasActive ? activeFile : disabledFile, 'utf8'))
      const displayKey = fm.name || dirName
      items.push({
        id: `${prefix}:${dirName}`,
        kind: 'skill',
        scope,
        dirName,
        dirPath,
        enabled: hasActive,
        ...buildSkillCopy(displayKey, fm.description, hasActive, scope),
      })
    }
  }

  items.sort((a, b) => {
    if (a.id === PONYTAIL_ID) return -1
    if (b.id === PONYTAIL_ID) return 1
    return a.dirName.localeCompare(b.dirName)
  })
  return items
}

export async function toggleLocalSkill(skillId, { configDir, workspaceDir, forceEnabled } = {}) {
  const cfgRoot = resolveConfigDir(configDir)
  const currentList = await listLocalSkills({ configDir: cfgRoot, workspaceDir })
  // Trust-boundary check: only mutate a discovered skill entry, never arbitrary path input
  const target = currentList.find((s) => s.id === skillId)
  if (!target) {
    throw new Error(`Unknown skill: ${skillId}`)
  }

  const nextEnabled = typeof forceEnabled === 'boolean' ? forceEnabled : !target.enabled
  if (target.kind === 'plugin') {
    const cfgPath = path.join(cfgRoot, 'config.json')
    const cfg = await readJsonSafe(cfgPath)
    const prevPlugin = cfg?.plugins?.[target.dirName]
    const nextCfg = {
      ...cfg,
      plugins: {
        ...(cfg.plugins && typeof cfg.plugins === 'object' ? cfg.plugins : {}),
        [target.dirName]: {
          ...(prevPlugin && typeof prevPlugin === 'object' ? prevPlugin : {}),
          enabled: nextEnabled,
        },
      },
    }
    await writeJsonAtomic(cfgPath, nextCfg)
  } else {
    const activeFile = path.join(target.dirPath, 'SKILL.md')
    const disabledFile = path.join(target.dirPath, 'SKILL.disabled.md')
    if (nextEnabled) {
      if (await exists(activeFile)) {
        if (await exists(disabledFile)) await rm(disabledFile, { force: true })
      } else if (await exists(disabledFile)) {
        await rename(disabledFile, activeFile)
      }
    } else if (await exists(activeFile)) {
      await rename(activeFile, disabledFile)
    }
  }

  const skills = await listLocalSkills({ configDir: cfgRoot, workspaceDir })
  const item = skills.find((s) => s.id === skillId) ?? { ...target, enabled: nextEnabled }
  return { item, skills }
}
