import { describe, it, expect } from 'vitest'
import {
  parseVatConfig,
  resolveDefaultVat,
  resolveThueCpcVat,
  validateVatConfigFields,
} from './vat-config'

describe('vat-config', () => {
  it('mặc định trả về 8% khi chưa cấu hình', () => {
    expect(parseVatConfig({})).toEqual({ currentVat: 8, nextVat: null, effectiveFrom: '' })
    expect(resolveDefaultVat({}, '2026-12-27')).toBe(8)
    expect(resolveDefaultVat(null, '2027-01-01')).toBe(8)
  })

  it('tự động chuyển từ 8% sang 10% đúng ngày áp dụng 2027-01-01', () => {
    const cfg = { vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '2027-01-01' }
    expect(resolveDefaultVat(cfg, '2026-12-27')).toBe(8)
    expect(resolveDefaultVat(cfg, '2026-12-31')).toBe(8)
    expect(resolveDefaultVat(cfg, '2027-01-01')).toBe(10)
    expect(resolveDefaultVat(cfg, '2027-02-15')).toBe(10)
  })

  it('hỗ trợ kỳ bảng kê YYYY-MM: 2026-12 nhận 8%, 2027-01 nhận 10%', () => {
    const cfg = { vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '2027-01-01' }
    expect(resolveDefaultVat(cfg, '2026-12')).toBe(8)
    expect(resolveDefaultVat(cfg, '2027-01')).toBe(10)
  })

  it('Cách A Thuê/CPC: null theo mặc định hệ thống, có số riêng thì ưu tiên số riêng (kể cả 0%)', () => {
    const cfg = { vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '2027-01-01' }
    expect(resolveThueCpcVat(null, cfg, '2026-12')).toBe(8)
    expect(resolveThueCpcVat(null, cfg, '2027-01')).toBe(10)
    expect(resolveThueCpcVat(undefined, cfg, '2027-01')).toBe(10)
    expect(resolveThueCpcVat(0, cfg, '2027-01')).toBe(0)
    expect(resolveThueCpcVat(5, cfg, '2027-01')).toBe(5)
    expect(resolveThueCpcVat(8, cfg, '2027-01')).toBe(8)
  })

  it('validateVatConfigFields kiểm tra đủ cặp vat_moi + vat_ap_dung_tu và giới hạn 0–100', () => {
    expect(
      validateVatConfigFields({ vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '2027-01-01' }).values,
    ).toEqual({ vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '2027-01-01' })

    expect(
      validateVatConfigFields({ vat_mac_dinh: '10', vat_moi: '', vat_ap_dung_tu: '' }).values,
    ).toEqual({ vat_mac_dinh: '10', vat_moi: '', vat_ap_dung_tu: '' })

    expect(
      validateVatConfigFields({ vat_mac_dinh: '8', vat_moi: '10', vat_ap_dung_tu: '' }).error,
    ).toBeTruthy()
    expect(
      validateVatConfigFields({ vat_mac_dinh: '8', vat_moi: '', vat_ap_dung_tu: '2027-01-01' }).error,
    ).toBeTruthy()
    expect(
      validateVatConfigFields({ vat_mac_dinh: '120', vat_moi: '', vat_ap_dung_tu: '' }).error,
    ).toBeTruthy()
  })
})
