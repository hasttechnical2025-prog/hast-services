// Logic tìm kiếm hàng hóa không dấu cho KTV (thuần, không I/O).
// Hỗ trợ: khớp mã chính xác, mã tương đương (ma_thay_the), tên hàng, model, hãng;
// bỏ từ thừa, xử lý "c227i" ↔ "227i", "im2500" ↔ "IM 2500".

export type KhoSearchItem = {
  ma_hang: string
  ten_hang: string | null
  model: string | null
  hang: string | null
  ton_kho: number
  ngung_su_dung: boolean
  ma_thay_the: string | null
}

const STOPWORDS = new Set([
  'tra', 'cuu', 'ma', 'cho', 'may', 'cua', 'loai', 'tim', 'kiem', 'can', 'xem',
  'con', 'hoi', 'giup', 'la', 'bao', 'nhieu', 'dung', 'voi', 'va', 'oi', 'hang',
  'cai', 'chiec', 'hop', 'the', 'gi', 'bo', 'cum', 'o',
])

export function normText(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
}

export function tokenizeKhoQuery(raw: string): string[] {
  const parts = normText(raw).split(/[^a-z0-9]+/).filter(Boolean)
  const filtered = parts.filter(t => t.length >= 2 && !STOPWORDS.has(t))
  return filtered.length > 0 ? filtered : parts
}

function tokenMatches(hay: string, hayNS: string, tok: string): boolean {
  if (hay.includes(tok) || hayNS.includes(tok)) return true
  // Model Konica thường gõ kèm "c" (c301i) nhưng kho lưu "301i"
  if (/^c\d/.test(tok)) {
    const bare = tok.slice(1)
    if (hay.includes(bare) || hayNS.includes(bare)) return true
  }
  return false
}

export function filterKhoItems<T extends KhoSearchItem>(items: T[], query: string, limit = 30): T[] {
  const raw = (query || '').trim()
  if (!raw) return []
  const rawNorm = normText(raw)
  const rawNS = rawNorm.replace(/[^a-z0-9]+/g, '')
  const tokens = tokenizeKhoQuery(raw)
  if (!tokens.length) return []

  const scored: { item: T; score: number }[] = []

  for (const it of items) {
    const maNorm = normText(it.ma_hang)
    const maNS = maNorm.replace(/[^a-z0-9]+/g, '')
    const hay = `${maNorm} ${normText(it.ten_hang)} ${normText(it.model)} ${normText(it.hang)} ${normText(it.ma_thay_the)}`
    const hayNS = hay.replace(/[^a-z0-9]+/g, '')

    const exactMa = maNorm === rawNorm || (rawNS.length >= 2 && maNS === rawNS)
    if (!exactMa && !tokens.every(t => tokenMatches(hay, hayNS, t))) continue

    // Xếp hạng: khớp chính xác mã > bắt đầu bằng mã > khớp trong mã tương đương > khớp chung;
    // hàng đang dùng ưu tiên trước hàng ngưng sử dụng.
    let score = 0
    if (exactMa) score += 100
    else if (maNorm.startsWith(rawNorm) || (rawNS.length >= 2 && maNS.startsWith(rawNS))) score += 50
    else if (normText(it.ma_thay_the).includes(rawNorm)) score += 30
    if (!it.ngung_su_dung) score += 10
    if ((Number(it.ton_kho) || 0) > 0) score += 5

    scored.push({ item: it, score })
  }

  scored.sort((a, b) =>
    b.score - a.score ||
    a.item.ma_hang.localeCompare(b.item.ma_hang, 'vi', { numeric: true, sensitivity: 'base' }),
  )

  return scored.slice(0, limit).map(s => s.item)
}
