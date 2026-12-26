'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  SAVED_FLASH_MS,
  getSaveButtonState,
  isDirtyValue,
  shouldAcceptServerSync,
  type SaveButtonState,
} from '@/lib/dirty-state'

export interface UseDirtyStateOptions<T> {
  /** Hàm chuẩn hóa giá trị trước khi so sánh (ví dụ: trim, bỏ key tạm, sort mảng) */
  normalize?: (value: T) => unknown
  /** Thời gian nháy trạng thái `✓ Đã lưu` trước khi tự mờ lại (mặc định 1500ms) */
  savedDurationMs?: number
}

export interface UseDirtyStateReturn<T> {
  /** Bản mốc đang lưu trên server (null = chưa tải xong) */
  baseline: T | null
  /** Đã có dữ liệu mốc từ server chưa */
  hasBaseline: boolean
  /** Dữ liệu hiện tại có khác bản mốc trên server không */
  isDirty: boolean
  /** Đang lưu API */
  saving: boolean
  /** Vừa lưu xong (trong cửa sổ ~1,5s) */
  justSaved: boolean
  /** 4 trạng thái nút: clean | dirty | saving | saved */
  saveState: SaveButtonState
  /** Nút Lưu nên bị khóa khi chưa dirty, đang lưu hoặc vừa nháy Đã lưu */
  canSave: boolean
  setSaving: (next: boolean) => void
  /** Gán mốc server mới (dùng khi mở modal hoặc reset hoàn toàn) */
  setBaseline: (next: T | null) => void
  /**
   * Đồng bộ dữ liệu mới từ server (Realtime / refresh nền):
   * tự động chặn ghi đè khi người dùng đang sửa dở (`isDirty === true`), trừ khi `force: true`.
   */
  syncFromServer: (next: T, applyDraft: (value: T) => void, opts?: { force?: boolean }) => boolean
  /** Đánh dấu lưu thành công: cập nhật mốc mới + nháy `✓ Đã lưu` trong ~1,5s rồi tự mờ */
  markSaved: (savedSnapshot: T, opts?: { flash?: boolean }) => void
  /** Tắt sớm trạng thái nháy `✓ Đã lưu` */
  clearSavedFlash: () => void
}

/**
 * Hook quản lý Dirty-State + 4 trạng thái nút Lưu dùng chung cho các form cấu hình.
 *
 * Lưu ý:
 * - Trước khi gọi `setBaseline`/`syncFromServer`, `isDirty` luôn là `false` (không nháy sáng lúc tải).
 * - Nếu lưu lỗi (không gọi `markSaved`), `baseline` giữ nguyên nên nút Lưu vẫn sáng để thử lại.
 */
export function useDirtyState<T>(
  current: T,
  options?: UseDirtyStateOptions<T>
): UseDirtyStateReturn<T> {
  const savedDurationMs = options?.savedDurationMs ?? SAVED_FLASH_MS
  const normalizeRef = useRef(options?.normalize)
  normalizeRef.current = options?.normalize

  const [baseline, setBaselineState] = useState<T | null>(null)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearSavedFlash = useCallback(() => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current)
      flashTimerRef.current = null
    }
    setJustSaved(false)
  }, [])

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    }
  }, [])

  const hasBaseline = baseline !== null

  const isDirty = useMemo(
    () => isDirtyValue(baseline, current, normalizeRef.current),
    [baseline, current]
  )

  // Dùng ref để syncFromServer luôn đọc trạng thái dirty mới nhất mà không làm đổi callback ref
  const stateRef = useRef({ hasBaseline, isDirty })
  stateRef.current = { hasBaseline, isDirty }

  // Nếu người dùng sửa tiếp ngay trong lúc đang nháy `✓ Đã lưu` -> hủy nháy tức thì
  useEffect(() => {
    if (isDirty && justSaved) {
      clearSavedFlash()
    }
  }, [isDirty, justSaved, clearSavedFlash])

  const setBaseline = useCallback(
    (next: T | null) => {
      clearSavedFlash()
      setBaselineState(next)
    },
    [clearSavedFlash]
  )

  const syncFromServer = useCallback(
    (next: T, applyDraft: (value: T) => void, opts?: { force?: boolean }): boolean => {
      const accept = shouldAcceptServerSync({
        hasBaseline: stateRef.current.hasBaseline,
        isDirty: stateRef.current.isDirty,
        force: opts?.force,
      })
      if (!accept) return false
      clearSavedFlash()
      setBaselineState(next)
      applyDraft(next)
      return true
    },
    [clearSavedFlash]
  )

  const markSaved = useCallback(
    (savedSnapshot: T, opts?: { flash?: boolean }) => {
      setBaselineState(savedSnapshot)
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current)
        flashTimerRef.current = null
      }
      if (opts?.flash === false || savedDurationMs <= 0) {
        setJustSaved(false)
        return
      }
      setJustSaved(true)
      flashTimerRef.current = setTimeout(() => {
        flashTimerRef.current = null
        setJustSaved(false)
      }, savedDurationMs)
    },
    [savedDurationMs]
  )

  const saveState: SaveButtonState = getSaveButtonState({ isDirty, saving, justSaved })

  return {
    baseline,
    hasBaseline,
    isDirty,
    saving,
    justSaved,
    saveState,
    canSave: saveState === 'dirty',
    setSaving,
    setBaseline,
    syncFromServer,
    markSaved,
    clearSavedFlash,
  }
}
