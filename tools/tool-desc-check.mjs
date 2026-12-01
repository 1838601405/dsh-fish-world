#!/usr/bin/env node
// tools/tool-desc-check.mjs —— 工具 description 体检（工单 F · 2026-12-01）
//
// 判据：每个工具 description 必须含三类信息 —— ① 何时用 ② 参数含义 ③ 边界。
//   缺任一 → 红（exit 1）。`--neg` 逐类造缺项，必须都红。
//
// ★ 为什么要有：工具描述是模型「会不会用、什么时候用、用错没」的唯一依据。
//   描述里没写「何时用」⇒ 该用时想不到；没写「边界」⇒ 乱用越界；参数没含义 ⇒ 传错参数。
//   这三类正是我在别处踩过的坑（描述写了但没说边界，结果被当成万能入口）。
//
// 「参数含义」用**结构**判：parameters.properties 里每个都有非空 description。
// 「何时用/边界」用**词表**判（中英混合的口语表述，无法结构判）——词表在下面，加词有据可查。
import { buildEcosystemTool } from '../lib/tool.mjs'
import { buildWhaleTaskTools } from '../lib/whale-task.mjs'

/** 何时用的线索词（描述里出现任一即算写了「什么时候该用」）。 */
export const WHEN_CUES = ['用于', '用来', '需要', '要查', '要看', '当你', '比如', '场景', '查看', '读取', '管理', '发送', '检查', '查询', '浏览', '调用', '执行', '时用', '时调用', '叫你', '让你', '想做', '想用']
/** 边界的线索词（描述里出现任一即算写了「不做什么/限制/默认」）。 */
export const BOUND_CUES = ['边界', '限制', '默认', '只', '仅', '禁止', '受', '不会', '别', '超过', '不许', '不算', '注意', '不']
/** 描述最短长度（太短基本不可能说清三件事）。 */
export const MIN_DESC = 40

/**
 * 校验单个工具的描述。返回 {ok, missing:[], name}。
 * @param {{name:string, description?:string, parameters?:object, input_schema?:object}} tool
 */
export function checkToolDescription(tool) {
  const name = String(tool?.name || '(无名)')
  const desc = String(tool?.description || '')
  const missing = []

  if (!desc.trim()) {
    return { ok: false, name, missing: ['description 为空'] }
  }
  if (desc.length < MIN_DESC) missing.push(`description 太短（${desc.length} < ${MIN_DESC}）`)
  if (!WHEN_CUES.some((w) => desc.includes(w))) missing.push('缺「何时用」')

  // 参数含义：结构判定
  const params = tool?.parameters || tool?.input_schema || {}
  const props = params && typeof params === 'object' ? params.properties || {} : {}
  const noDesc = Object.entries(props).filter(([, v]) => !v || !String(v.description || '').trim()).map(([k]) => k)
  if (noDesc.length) missing.push(`参数缺含义：${noDesc.slice(0, 5).join(',')}${noDesc.length > 5 ? '…' : ''}`)

  if (!BOUND_CUES.some((w) => desc.includes(w))) missing.push('缺「边界」')

  return { ok: missing.length === 0, name, missing }
}

/** 收集当前实际注册的工具（用空桩构建，不启宿主）。 */
export function collectTools() {
  const out = []
  try {
    out.push(buildEcosystemTool({
      loader: {}, qq: {}, roles: {}, world: {}, stickers: {}, links: {}, qzone: {},
      environment: {}, growth: {}, platforms: {}, astrbot: {}, activity: {}, records: {},
      personRecords: {}, sherlock: {}, knowledge: {}, qqagent: {}, media: {}, imageRefs: {}, memoryHome: '',
    }))
  } catch (e) {
    out.push({ name: '(fish_world 构建失败)', description: '', _err: String(e && e.message || e) })
  }
  try {
    out.push(...buildWhaleTaskTools({ task: { get() { return null } }, worldRoot: '' }))
  } catch { /* whale-task 没装就当没有 */ }
  return out
}

// ── CLI ────────────────────────────────────────────────────
const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('tools/tool-desc-check.mjs')
if (isMain) {
  const argv = new Set(process.argv.slice(2))

  if (argv.has('--neg')) {
    // 逐类造「缺一项」的反例 + 一个全好的正例，验证判据真能区分。
    const good = {
      name: 'good', description: '当主人让你查东西时用它：查看指定内容。边界：只读，不会修改；默认只查本机，不联网。',
      parameters: { properties: { q: { description: '要查的串' } } },
    }
    const cases = [
      { tag: '缺何时用', tool: { ...good, description: '本工具把数据交回给你，q 是输入串，r 是格式。边界：只读，不会修改，默认只查本机，不联网。' }, expect: /何时用/ },
      { tag: '缺边界', tool: { ...good, description: '当主人让你查东西时用它：查看指定内容并返回。参数 q 是查询串。' }, expect: /边界/ },
      { tag: '参数缺含义', tool: { name: 'badparam', description: '当主人让你查东西时用它查看内容。边界：只读，不修改，默认本机。', parameters: { properties: { q: {}, r: {} } } }, expect: /参数缺含义/ },
      { tag: '描述太短', tool: { name: 'tiny', description: '查。', parameters: { properties: {} } }, expect: /太短/ },
      { tag: '正例应过', tool: good, expect: null },
    ]
    let bad = 0
    for (const c of cases) {
      const r = checkToolDescription(c.tool)
      if (c.expect === null) {
        const ok = r.ok
        console.log(`  ${ok ? 'NEG-OK  ' : 'NEG-FAIL'} ${c.tag} 应通过，实际${ok ? '通过' : '缺 ' + r.missing.join('；')}`)
        if (!ok) bad++
      } else {
        const hit = !r.ok && r.missing.some((m) => c.expect.test(m))
        console.log(`  ${hit ? 'NEG-OK  ' : 'NEG-FAIL'} ${c.tag} 应红，实际${r.ok ? '没红' : '红了（' + r.missing.join('；') + '）'}`)
        if (!hit) bad++
      }
    }
    console.log('='.repeat(48))
    console.log(bad === 0 ? 'NEG OK：三缺必红、正例不红' : `NEG FAIL：${bad} 条不符`)
    process.exit(bad === 0 ? 0 : 1)
  }

  const tools = collectTools()
  let fail = 0
  console.log(`工具 description 体检：共 ${tools.length} 个工具\n`)
  for (const t of tools) {
    const r = checkToolDescription(t)
    if (r.ok) {
      console.log(`  OK    ${r.name}`)
    } else {
      fail++
      console.log(`  FAIL  ${r.name}  缺：${r.missing.join('；')}`)
    }
  }
  console.log('='.repeat(48))
  console.log(fail === 0 ? `工具描述齐全（${tools.length} 个）：何时用 / 参数含义 / 边界 都在` : `有 ${fail} 个工具描述缺项`)
  process.exit(fail === 0 ? 0 : 1)
}
