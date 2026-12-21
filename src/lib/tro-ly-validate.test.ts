import { describe, it, expect } from 'vitest'
import {
  isValidTroLyTool,
  normAliasText,
  validateAliasInput,
  extractAliasHint,
} from './tro-ly-validate'

describe('tro-ly-validate', () => {
  it('validates known assistant tool names', () => {
    expect(isValidTroLyTool('tonKho')).toBe(true)
    expect(isValidTroLyTool('none')).toBe(true)
    expect(isValidTroLyTool('unknownTool')).toBe(false)
    expect(isValidTroLyTool('toString')).toBe(false)
  })

  it('normalizes Vietnamese text with diacritics and extra spaces', () => {
    expect(normAliasText('  Đơn   Vị  TCCB ')).toBe('don vi tccb')
  })

  it('accepts valid abbreviation -> expansion aliases and rejects reverse/equal length', () => {
    expect(validateAliasInput('  TCCB ', ' Tổ chức cán bộ ')).toEqual({
      ok: true,
      tu_khoa: 'tccb',
      mo_rong: 'Tổ chức cán bộ',
    })
    expect(validateAliasInput('trung ương', 'tw').ok).toBe(false)
    expect(validateAliasInput('tccb', 'TCCB').ok).toBe(false)
    expect(validateAliasInput('', 'Tổ chức cán bộ').ok).toBe(false)
  })

  it('extracts normalized hint from tham_so JSON safely', () => {
    expect(extractAliasHint('{"khach":"PV06"}')).toBe('pv06')
    expect(extractAliasHint('{"dia_chi":"Cầu Giấy"}')).toBe('cau giay')
    expect(extractAliasHint('not-json')).toBe('')
    expect(extractAliasHint(null)).toBe('')
  })
})
