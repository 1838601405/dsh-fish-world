// C3/C4 真实链路接线（2026-12-03 继续执行工单 §一.2 深度要求：纯函数层不算完成）
// 能红：把接入行删掉 → 这里读源码断言失败。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const LIB = join(import.meta.dirname, '..', 'lib')
const read = (f) => readFileSync(join(LIB, f), 'utf8')

test('C3 接进真实任务入口：tickQzoneDiaryReminder 投外发前过 checkTaskAction', () => {
  const src = read('index.js')
  // 找到定时日记提醒函数体
  const i = src.indexOf('async function tickQzoneDiaryReminder')
  assert.ok(i > 0, '找不到 tickQzoneDiaryReminder')
  const body = src.slice(i, i + 3000)
  assert.ok(body.includes("checkTaskAction({ action: 'qzone-post'"), '自动外发任务没接 checkTaskAction（C3 未真实生效）')
  assert.ok(body.includes('外发授权'), '缺授权判据')
  assert.ok(/taskGuard\.ok/.test(body), '缺拦截分支')
})

test('C4 接进真实外部内容进 prompt 处：补转发/补引用用 wrapExternal 包块', () => {
  const src = read('qq-inbox.mjs')
  assert.ok(/wrapExternal\(转发文本\(/.test(src), '补转发没包外部数据块')
  assert.ok(/wrapExternal\(`〔\$\{who\} 之前说的是/.test(src), '补引用没包外部数据块')
  assert.ok(src.includes("from './external-content.mjs'"), '没引入 external-content')
})
