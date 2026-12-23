#!/usr/bin/env node
// ───────────────────────────────────────────────────────────────────────────
// check-ui.mjs — Hàng rào kỹ thuật cho chuẩn UI/UX (xem docs/design-system.md).
// Chạy: `npm run check:ui` (hoặc `npm run verify` = tsc + test + check:ui).
// Mục đích: chặn lệch chuẩn UI ngay tại máy / CI, để CC và GA không drift qua lại.
//
// Cửa thoát cho NGOẠI LỆ hợp lệ: thêm `ui-check-ignore` vào CHÍNH dòng đó hoặc
// dòng ngay trên (thường là 1 comment giải thích). Ví dụ:
//   {/* ui-check-ignore: native date chỉ là trigger opacity-0, không lộ locale */}
//
// Thêm luật mới: bổ sung vào mảng RULES bên dưới + ghi vào docs/design-system.md.
// ───────────────────────────────────────────────────────────────────────────
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ROOT = process.cwd()
const SCAN_DIRS = ['src']
const EXT = new Set(['.ts', '.tsx', '.js', '.jsx'])

// Luật: mỗi luật { id, test(line)->bool, msg, skipFile?(relPath)->bool }
const bareRounded = /\brounded(?!-)/            // 'rounded' nhưng KHÔNG phải rounded-full/md/lg…
const interactive = /hover:|onClick|type=["']button["']|<button|cursor-pointer|role=["']tab/

const RULES = [
  {
    id: 'no-raw-date-input',
    msg: 'Dùng <DateField /> (DD/MM/YYYY) thay cho <input type="date"> trần (hiện theo locale trình duyệt). Xem docs/design-system.md §Ngày.',
    test: (l) => /type=["']date["']/.test(l),
    // DateField.tsx là component gốc — chính nó bọc native date input.
    skipFile: (p) => p.endsWith(`components${sep}DateField.tsx`),
  },
  {
    id: 'no-window-confirm',
    msg: 'Dùng useConfirm() + ConfirmDialog thay window.confirm (popup trình duyệt). Xem docs/design-system.md §Modal.',
    test: (l) => /window\.confirm\s*\(/.test(l),
  },
  {
    id: 'badge-must-be-pill',
    msg: 'Badge phải pill (rounded-full), không "rounded" vuông. Nếu là phần tử tương tác thì đó là Chip — thêm hover/onClick. Xem docs/design-system.md §Badge.',
    // Shape badge chuẩn: px-2/px-2.5 + py-0.5 + border + text-[11px] + bare rounded, KHÔNG tương tác.
    test: (l) =>
      bareRounded.test(l) &&
      /text-\[11px\]/.test(l) &&
      /\bborder\b/.test(l) &&
      /\bpy-0\.5\b/.test(l) &&
      /\bpx-2(\.5)?\b/.test(l) &&
      !interactive.test(l),
  },
]

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '.git') continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (EXT.has(full.slice(full.lastIndexOf('.')))) out.push(full)
  }
}

const files = []
for (const d of SCAN_DIRS) {
  try { walk(join(ROOT, d), files) } catch { /* thư mục không tồn tại — bỏ qua */ }
}

const findings = []
for (const file of files) {
  const rel = relative(ROOT, file)
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Cửa thoát: `ui-check-ignore` ở chính dòng này hoặc tối đa 2 dòng ngay trên
    // (vì thẻ JSX hay tách <input / type=... nhiều dòng).
    const ctx = line + '\n' + (lines[i - 1] || '') + '\n' + (lines[i - 2] || '')
    if (/ui-check-ignore/.test(ctx)) continue
    for (const rule of RULES) {
      if (rule.skipFile && rule.skipFile(rel)) continue
      if (rule.test(line)) findings.push({ rel, line: i + 1, id: rule.id, msg: rule.msg, src: line.trim() })
    }
  }
}

if (findings.length === 0) {
  console.log('✓ check-ui: không phát hiện lệch chuẩn UI.')
  process.exit(0)
}

// Gom theo luật cho dễ đọc
const byRule = new Map()
for (const f of findings) {
  if (!byRule.has(f.id)) byRule.set(f.id, [])
  byRule.get(f.id).push(f)
}
console.error(`✗ check-ui: phát hiện ${findings.length} điểm lệch chuẩn UI:\n`)
for (const [id, list] of byRule) {
  console.error(`  [${id}] ${list[0].msg}`)
  for (const f of list) {
    console.error(`    ${f.rel}:${f.line}  →  ${f.src.slice(0, 100)}`)
  }
  console.error('')
}
console.error('Sửa theo docs/design-system.md, hoặc nếu là NGOẠI LỆ hợp lệ thì thêm `ui-check-ignore` (kèm lý do) ở dòng đó / dòng trên.')
process.exit(1)
