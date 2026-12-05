// 人设卡：鱼的语言风格与性格设定。
//
// 与角色数据（lib/fish-roles.mjs）的分工：
//  - fish-roles 管「名字 + 角色图片 + 置顶顺序」（$DSH_HOME/fish-world-roles/）；
//  - 这里管人设文本（说话方式、铁律、语料），体积大且要直接进提示词。
//    两边按同一个角色 id 对应，换角色 = 换 id，人设随之切换。
//
// 落盘：$DSH_HOME/fish-world-personas/<roleId>.md
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DSH_HOME } from './paths.mjs'

const PERSONA_DIR = join(DSH_HOME, 'fish-world-personas')
const MAX_PERSONA_BYTES = 64 * 1024
const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/

function safeRoleId(value) {
  const id = String(value || '').trim()
  return SAFE_ID.test(id) ? id : ''
}

export function createPersonaStore({ home = DSH_HOME } = {}) {
  const dir = home === DSH_HOME ? PERSONA_DIR : join(home, 'fish-world-personas')

  function ensureDir() {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    return dir
  }

  function fileFor(roleId) {
    const id = safeRoleId(roleId)
    if (!id) return ''
    return join(dir, `${id}.md`)
  }

  function get(roleId) {
    const file = fileFor(roleId)
    if (!file || !existsSync(file)) return null
    try {
      const text = readFileSync(file, 'utf8')
      return {
        roleId: safeRoleId(roleId),
        text,
        bytes: Buffer.byteLength(text),
      }
    } catch {
      return null
    }
  }

  /**
   * 三份拼接（A2 · 2026-12-05）：主文件 → rules → bans，按此顺序 '\n\n' 拼接。
   * ★ 缺哪份就跳过、不报错（向后兼容：删掉 rules.md 后行为与拆分前一致）。
   * ★ get() 保持只读主文件 —— 面板「编辑人设卡」仍写 default.md，别混。
   * 泛化：多角色时优先 <roleId>.rules.md / <roleId>.bans.md，没有再退回共用的 rules.md / bans.md。
   */
  function getParts(roleId) {
    const id = safeRoleId(roleId)
    if (!id) return null
    const base = get(id)
    if (!base) return null
    const readSide = (suffix) => {
      for (const p of [join(dir, `${id}.${suffix}.md`), join(dir, `${suffix}.md`)]) {
        if (existsSync(p)) {
          try { return readFileSync(p, 'utf8') } catch { return '' }
        }
      }
      return ''
    }
    const rules = readSide('rules')
    const bans = readSide('bans')
    const merged = [base.text, rules, bans]
      .map((s) => String(s || '').replace(/\r\n/g, '\n').trim())
      .filter(Boolean)
      .join('\n\n')
    return { roleId: id, merged, bytes: Buffer.byteLength(merged), parts: { base: base.text, rules, bans } }
  }

  function set(roleId, text) {
    const id = safeRoleId(roleId)
    if (!id) throw new Error('角色 id 只能包含字母、数字、下划线和短横线')
    const clean = String(text == null ? '' : text).replace(/\r\n/g, '\n').trim()
    if (!clean) throw new Error('人设内容不能为空')
    if (Buffer.byteLength(clean) > MAX_PERSONA_BYTES) throw new Error('人设卡超过 64KB，请精简后再保存')
    ensureDir()
    writeFileSync(join(dir, `${id}.md`), clean + '\n', 'utf8')
    return { ok: true, roleId: id, bytes: Buffer.byteLength(clean) }
  }

  function remove(roleId) {
    const file = fileFor(roleId)
    if (!file || !existsSync(file)) return { ok: false, error: '人设卡不存在' }
    try {
      writeFileSync(file, '', 'utf8')
      return { ok: true, roleId: safeRoleId(roleId) }
    } catch (error) {
      return { ok: false, error: String(error.message || error) }
    }
  }

  function list() {
    if (!existsSync(dir)) return []
    try {
      return readdirSync(dir)
        .filter((name) => name.endsWith('.md'))
        // ★ A2（2026-12-05）：rules.md / bans.md / <id>.rules.md / <id>.bans.md 是人设卡的**部件**，不是角色
        //   —— 不过滤的话面板角色列表会多出「rules」「bans」两个假角色。
        .filter((name) => !/(^|\.)(rules|bans)\.md$/i.test(name))
        .map((name) => {
          const roleId = name.slice(0, -3)
          const file = join(dir, name)
          let bytes = 0
          try { bytes = readFileSync(file).length } catch {}
          return { roleId, bytes }
        })
    } catch {
      return []
    }
  }

  return { dir: () => dir, get, getParts, set, remove, list }
}

// 去掉 Markdown 装饰，只留适合塞进提示词的纯文本。
export function personaForPrompt(text, { maxChars = 6000 } = {}) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim()
  if (!raw) return ''
  const plain = raw
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').replace(/\*\*/g, '').trimEnd())
    .filter((line, index, arr) => line.trim() || arr[index - 1]?.trim())
    .join('\n')
    .trim()
  return plain.length > maxChars ? plain.slice(0, maxChars) + '\n…（人设卡过长，已截断）' : plain
}
