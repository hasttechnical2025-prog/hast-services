'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  DownloadCloud,
  Info,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, StatCard, StatRow, useDirtyState, useToast } from '@/ui'
import { normDirtyCodeList, normDirtyText } from '@/lib/dirty-state'
import {
  DEFAULT_CR_AGENT_RELEASE,
  compareSemver,
  isValidSemver,
  isValidSha256,
  normalizeSemver,
  type CrAgentReleaseConfig,
  type CrAgentReleaseScope,
} from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'
import { fmtCrDateTime, type CrAgentRow } from './types'

const MIN_AUTO_UPDATE_VERSION = '2.2.0'
const HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000
const UPDATE_APPLY_GRACE_MS = 60 * 1000

function scopeMeta(scope: CrAgentReleaseScope): { label: string; tone: 'slate' | 'amber' | 'emerald' } {
  if (scope === 'canary') return { label: 'Thử nghiệm (Canary)', tone: 'amber' }
  if (scope === 'all') return { label: 'Toàn bộ trạm', tone: 'emerald' }
  return { label: 'Đang tắt', tone: 'slate' }
}

function formatPendingUpdateLabel(agent: CrAgentRow, nowMs: number, isCanary: boolean): {
  label: string
  tone: 'sky' | 'amber'
  isOnlinePending: boolean
} {
  if (agent.agentStatus === 'offline') {
    return {
      label: isCanary ? 'Chờ máy bật (Canary)' : 'Chờ máy bật để cập nhật',
      tone: 'amber',
      isOnlinePending: false,
    }
  }
  const baseIso = agent.lastHeartbeatAt || agent.lastSyncAt
  const baseMs = baseIso ? new Date(baseIso).getTime() : 0
  if (!baseMs || !Number.isFinite(baseMs)) {
    return {
      label: isCanary ? 'Chờ cập nhật (Canary)' : 'Chờ cập nhật',
      tone: 'sky',
      isOnlinePending: true,
    }
  }

  let nextMs = baseMs + HEARTBEAT_INTERVAL_MS
  if (nowMs >= nextMs && nowMs - nextMs <= UPDATE_APPLY_GRACE_MS) {
    return { label: 'Đang cập nhật…', tone: 'sky', isOnlinePending: true }
  }
  while (nextMs <= nowMs) nextMs += HEARTBEAT_INTERVAL_MS
  const remSec = Math.max(0, Math.ceil((nextMs - nowMs) / 1000))
  const mm = String(Math.floor(remSec / 60)).padStart(2, '0')
  const ss = String(remSec % 60).padStart(2, '0')
  return {
    label: `Chờ cập nhật · ~${mm}:${ss}`,
    tone: 'sky',
    isOnlinePending: true,
  }
}

function getAgentUpdateState(
  agent: CrAgentRow,
  release: CrAgentReleaseConfig,
  nowMs: number
): { label: string; tone: 'emerald' | 'sky' | 'amber' | 'slate'; isOnlinePending?: boolean } {
  if (agent.agentStatus === 'not_installed' || !agent.agentVersion) {
    return { label: 'Chưa cài / chưa báo bản', tone: 'slate' }
  }
  const cur = normalizeSemver(agent.agentVersion)
  const target = normalizeSemver(release.version)
  if (!isValidSemver(cur)) {
    return { label: 'Phiên bản không rõ', tone: 'slate' }
  }
  if (compareSemver(cur, MIN_AUTO_UPDATE_VERSION) < 0) {
    return { label: 'Cần cài đè .cmd 1 lần', tone: 'amber' }
  }
  if (isValidSemver(target) && compareSemver(cur, target) >= 0) {
    return { label: 'Đã lên bản mục tiêu', tone: 'emerald' }
  }
  if (release.scope === 'off') {
    return { label: 'Sẵn sàng tự cập nhật', tone: 'slate' }
  }
  if (release.scope === 'canary') {
    const code = agent.customerCode.trim().toLowerCase()
    const inCanary = release.canaryCodes.some((c) => c.trim().toLowerCase() === code)
    return inCanary
      ? formatPendingUpdateLabel(agent, nowMs, true)
      : { label: 'Ngoài phạm vi thử nghiệm', tone: 'slate' }
  }
  return formatPendingUpdateLabel(agent, nowMs, false)
}

type AgentReleaseDraft = {
  scope: CrAgentReleaseScope
  version: string
  sha256: string
  notes: string
  canaryInput: string
}

function normalizeAgentReleaseDraft(d: AgentReleaseDraft) {
  return {
    scope: d.scope,
    version: normalizeSemver(d.version),
    sha256: d.sha256.trim().toLowerCase(),
    notes: normDirtyText(d.notes),
    canaryCodes:
      d.scope === 'canary'
        ? normDirtyCodeList(d.canaryInput, { lowerCase: true, sort: true })
        : [],
  }
}

function SystemAgentUpdateContent() {
  const { me, dashboard, dashLoading, loadDashboard } = useCrSession()
  const { notify, toastNode } = useToast()

  const [release, setRelease] = useState<CrAgentReleaseConfig>(DEFAULT_CR_AGENT_RELEASE)
  const [savedScope, setSavedScope] = useState<CrAgentReleaseScope>('off')
  const [lastActiveScope, setLastActiveScope] = useState<'canary' | 'all'>('canary')
  const [canaryInput, setCanaryInput] = useState('99999')
  const [guideOpen, setGuideOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const releaseDraft = useMemo<AgentReleaseDraft>(
    () => ({
      scope: release.scope,
      version: release.version,
      sha256: release.sha256,
      notes: release.notes,
      canaryInput,
    }),
    [release.scope, release.version, release.sha256, release.notes, canaryInput]
  )

  const dirty = useDirtyState(releaseDraft, { normalize: normalizeAgentReleaseDraft })
  const { saving, setSaving } = dirty

  useEffect(() => {
    if (me?.user.role !== 'admin') {
      setLoading(false)
      return
    }
    loadDashboard({ silent: Boolean(dashboard) })
    fetch('/api/counter/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j.data?.agentRelease) {
          const rel = j.data.agentRelease as CrAgentReleaseConfig
          const loadedCanary = (rel.canaryCodes || ['99999']).join(', ')
          const snap: AgentReleaseDraft = {
            scope: rel.scope,
            version: rel.version,
            sha256: rel.sha256,
            notes: rel.notes,
            canaryInput: loadedCanary,
          }
          dirty.syncFromServer(snap, () => {
            setRelease(rel)
            setSavedScope(rel.scope)
            if (rel.scope === 'canary' || rel.scope === 'all') setLastActiveScope(rel.scope)
            setCanaryInput(loadedCanary)
          })
        }
      })
      .finally(() => setLoading(false))
  }, [me?.user.role]) // eslint-disable-line react-hooks/exhaustive-deps

  const activeAgents = useMemo(
    () => (dashboard?.agents || []).filter((a) => a.status === 'active'),
    [dashboard?.agents]
  )

  const installedAgents = useMemo(
    () => activeAgents.filter((a) => a.agentStatus !== 'not_installed'),
    [activeAgents]
  )

  const parsedCanaryCodes = useMemo(
    () =>
      Array.from(
        new Set(
          canaryInput
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ),
    [canaryInput]
  )

  const liveReleasePreview: CrAgentReleaseConfig = useMemo(
    () => ({
      ...release,
      canaryCodes: parsedCanaryCodes.length > 0 ? parsedCanaryCodes : ['99999'],
    }),
    [release, parsedCanaryCodes]
  )

  const upToDateCount = useMemo(() => {
    const target = normalizeSemver(release.version)
    if (!isValidSemver(target)) return 0
    return installedAgents.filter(
      (a) => a.agentVersion && compareSemver(a.agentVersion, target) >= 0
    ).length
  }, [installedAgents, release.version])

  const legacyCount = useMemo(
    () =>
      installedAgents.filter(
        (a) => a.agentVersion && isValidSemver(a.agentVersion) && compareSemver(a.agentVersion, MIN_AUTO_UPDATE_VERSION) < 0
      ).length,
    [installedAgents]
  )

  const hasPendingOnlineUpdate = useMemo(
    () => activeAgents.some((a) => Boolean(getAgentUpdateState(a, liveReleasePreview, nowMs).isOnlinePending)),
    [activeAgents, liveReleasePreview, nowMs]
  )

  // Đếm ngược thuần phía trình duyệt (0 egress / 0 API request) khi có trạm Online đang chờ cập nhật
  useEffect(() => {
    if (!hasPendingOnlineUpdate) return
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasPendingOnlineUpdate])

  if (me?.user.role !== 'admin') {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2 max-w-lg mx-auto mt-8">
        <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
        <h2 className="text-sm font-semibold text-slate-900">Chỉ dành cho Quản trị viên (Admin)</h2>
      </div>
    )
  }

  const shaClean = release.sha256.trim().toLowerCase()
  const shaLen = shaClean.length
  const shaOk = isValidSha256(shaClean)
  const verOk = isValidSemver(release.version)
  const meta = scopeMeta(release.scope)

  const persistRelease = async (targetScope: CrAgentReleaseScope) => {
    if (targetScope !== 'off') {
      if (!verOk) {
        notify('error', 'Phiên bản mục tiêu phải đúng định dạng X.Y.Z (VD: 2.4.0).')
        return
      }
      if (!shaOk) {
        notify('error', 'Mã SHA-256 phải gồm đúng 64 ký tự hex (0-9, a-f).')
        return
      }
      if (targetScope === 'canary' && parsedCanaryCodes.length === 0) {
        notify('error', 'Cần nhập ít nhất 1 mã trạm thử nghiệm (VD: 99999).')
        return
      }
    }

    setSaving(true)
    try {
      const cleanVer = normalizeSemver(release.version)
      const cleanNotes = release.notes.trim()
      const codes = parsedCanaryCodes.length > 0 ? parsedCanaryCodes : ['99999']
      const savedCanaryStr = codes.join(', ')
      const res = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentRelease: {
            scope: targetScope,
            version: cleanVer,
            sha256: shaClean,
            canaryCodes: codes,
            notes: cleanNotes,
          },
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi cập nhật trạng thái Auto-Update')
      const savedSnap: AgentReleaseDraft = {
        scope: targetScope,
        version: cleanVer,
        sha256: shaClean,
        notes: cleanNotes,
        canaryInput: savedCanaryStr,
      }
      setSavedScope(targetScope)
      setCanaryInput(savedCanaryStr)
      setRelease((prev) => ({
        ...prev,
        scope: targetScope,
        version: cleanVer,
        sha256: shaClean,
        canaryCodes: codes,
        notes: cleanNotes,
        updatedAt: new Date().toISOString(),
        updatedBy: me.user.full_name,
      }))
      dirty.markSaved(savedSnap, { flash: targetScope !== 'off' })
      notify(
        'success',
        targetScope === 'off'
          ? 'Đã tắt tự động cập nhật Agent.'
          : targetScope === 'canary'
            ? `Đã kích hoạt đẩy v${cleanVer} tới trạm thử nghiệm (${codes.join(', ')}).`
            : `Đã kích hoạt đẩy v${cleanVer} tới toàn bộ trạm Agent.`
      )
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Lỗi lưu cấu hình')
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dirty.canSave) return
    await persistRelease(release.scope)
  }

  const handleMasterToggle = async () => {
    if (saving) return
    if (release.scope === 'off') {
      // Mở form lên để Admin kiểm tra thông số trước (chưa đẩy vội)
      setRelease((r) => ({ ...r, scope: lastActiveScope }))
      return
    }
    setLastActiveScope(release.scope)
    if (savedScope !== 'off') {
      // Đang bật thật trên server -> lưu tắt ngay lập tức và thu gọn sạch form
      await persistRelease('off')
    } else {
      // Mới mở nháp xem thử -> đóng gọn ngay không cần gọi API
      setRelease((r) => ({ ...r, scope: 'off' }))
    }
  }

  return (
    <>
      {toastNode}

      <StatRow>
        <StatCard
          label="Trạm Agent đang hoạt động"
          value={installedAgents.length}
          sub={`${activeAgents.filter((a) => a.agentStatus === 'online').length} Online · ${legacyCount} bản cũ (< v2.2.0)`}
          icon={Cpu}
          tone="blue"
        />
        <StatCard
          label={`Đã lên v${normalizeSemver(release.version) || '—'}`}
          value={`${upToDateCount} / ${installedAgents.length}`}
          sub="Tự đối chiếu theo Heartbeat 15 phút"
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          label="Chế độ phát hành"
          value={meta.label}
          sub={
            release.updatedAt
              ? `Cập nhật: ${fmtCrDateTime(release.updatedAt)} · ${release.updatedBy}`
              : 'Chưa kích hoạt đẩy tự động'
          }
          icon={DownloadCloud}
          tone={release.scope === 'all' ? 'emerald' : release.scope === 'canary' ? 'amber' : 'slate'}
        />
      </StatRow>

      {/* Thẻ Đẩy cập nhật Agent từ xa — Bố cục 2 hàng ngang thẳng tắp (thu gọn 1 thanh khi Tắt) */}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
      >
        {/* Header 1 dòng gọn (không lặp badge chế độ vì KPI ngay trên đã hiển thị) */}
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">Đẩy cập nhật Agent từ xa (Auto-Update)</h2>
            <p className="t2 text-slate-500 mt-0.5">
              {release.scope === 'off'
                ? `Đang tắt tự động cập nhật — các trạm giữ nguyên phiên bản hiện tại (bản gần nhất: v${normalizeSemver(release.version) || '—'}). Gạt công tắc để đẩy bản mới.`
                : 'Agent tự kiểm tra SHA-256 + --version và tự rollback nếu lỗi. Chỉ nâng bản cao hơn, không hạ bản.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setGuideOpen((o) => !o)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-600 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Info className="w-3.5 h-3.5 text-slate-400" />
              <span>Quy trình 3 bước</span>
              {guideOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleMasterToggle}
              className={[
                'relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer shrink-0 disabled:opacity-50',
                release.scope !== 'off' ? 'bg-blue-600' : 'bg-slate-300',
              ].join(' ')}
              aria-label="Bật tắt Auto-Update"
              title={release.scope !== 'off' ? 'Đang bật — bấm để tắt ngay' : 'Đang tắt — bấm để mở bảng đẩy cập nhật'}
            >
              <span
                className={[
                  'inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform',
                  release.scope !== 'off' ? 'translate-x-5' : 'translate-x-0.5',
                ].join(' ')}
              />
            </button>
          </div>
        </div>

        {/* Ngăn hướng dẫn Quy trình 3 bước đóng/mở gọn dạng 3 cột ngang */}
        {guideOpen && (
          <div className="px-4 pb-3">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Quy trình nâng cấp an toàn 3 bước</span>
                </div>
                <span className="t3 text-slate-400">
                  Trạm v2.2.0+ tự cập nhật 100% từ xa · bản cũ hơn cần cài đè 1 lần
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg bg-white border border-slate-200/80 p-2.5">
                  <div className="font-semibold text-blue-700 mb-0.5">1. Đẩy file lên GitHub Release</div>
                  <div className="text-slate-600 leading-relaxed">
                    Build <code>agent.cjs</code> (~360 KB), lấy mã <strong>SHA-256</strong> và upload lên bản Latest.
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-slate-200/80 p-2.5">
                  <div className="font-semibold text-amber-700 mb-0.5">2. Thử nghiệm trên trạm 99999</div>
                  <div className="text-slate-600 leading-relaxed">
                    Bật Auto-Update → chọn <strong>Chỉ trạm thử nghiệm</strong> → bấm đẩy và chờ ≤15p lên bản mới.
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-slate-200/80 p-2.5">
                  <div className="font-semibold text-emerald-700 mb-0.5">3. Mở đồng loạt toàn bộ trạm</div>
                  <div className="text-slate-600 leading-relaxed">
                    Sau khi trạm <code>99999</code> đọc counter ổn định → chuyển sang <strong>Toàn bộ trạm</strong>.
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <p className="px-4 pb-3 text-xs text-slate-400">Đang tải cấu hình…</p>
        ) : release.scope !== 'off' ? (
          <div className="border-t border-slate-100">
            {/* HÀNG 1: Thông tin bản phát hành (3 ô thẳng 1 hàng, cùng chiều cao h-9, độ rộng khớp dữ liệu) */}
            <div className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-end gap-3">
              <div className="w-full lg:w-[116px] shrink-0">
                <label className="block text-xs font-medium text-slate-600 mb-1">Phiên bản</label>
                <input
                  value={release.version}
                  onChange={(e) => setRelease((r) => ({ ...r, version: e.target.value }))}
                  placeholder="2.4.0"
                  className={[
                    'h-9 w-full px-2.5 rounded-md border text-xs outline-none font-mono font-semibold',
                    verOk ? 'border-slate-300 focus:border-blue-500' : 'border-rose-300 focus:border-rose-500',
                  ].join(' ')}
                />
              </div>

              <div className="w-full lg:w-[500px] shrink-0">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-600">
                    Mã SHA-256 của <code>agent.cjs</code>
                  </label>
                  <span className={`t3 tabular-nums ${shaOk ? 'text-emerald-600' : 'text-slate-400'}`}>
                    {shaLen}/64 hex
                  </span>
                </div>
                <input
                  value={release.sha256}
                  onChange={(e) => setRelease((r) => ({ ...r, sha256: e.target.value }))}
                  placeholder="Dán chuỗi 64 ký tự SHA-256 khi build bản mới"
                  className={[
                    'h-9 w-full px-2.5 rounded-md border text-xs outline-none font-mono',
                    shaLen === 0 || shaOk
                      ? 'border-slate-300 focus:border-blue-500'
                      : 'border-rose-300 focus:border-rose-500',
                  ].join(' ')}
                />
              </div>

              <div className="flex-1 min-w-0">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ghi chú bản cập nhật (tùy chọn)
                </label>
                <input
                  value={release.notes}
                  onChange={(e) => setRelease((r) => ({ ...r, notes: e.target.value }))}
                  placeholder="VD: Tự đọc IP Printer Ports, hỗ trợ /23 & /22"
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* HÀNG 2: Thanh Phạm vi & Thực thi (1 trục ngang duy nhất, căn giữa tuyệt đối) */}
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center gap-3">
              {/* Chọn phạm vi: 2 nút liền khối sạch sẽ */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setLastActiveScope('canary')
                    setRelease((r) => ({ ...r, scope: 'canary' }))
                  }}
                  className={[
                    'h-8 px-3 rounded-md text-xs font-semibold transition cursor-pointer',
                    release.scope === 'canary'
                      ? 'bg-amber-50 text-amber-700'
                      : 'text-slate-500 hover:text-slate-800',
                  ].join(' ')}
                >
                  Chỉ trạm thử nghiệm
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLastActiveScope('all')
                    setRelease((r) => ({ ...r, scope: 'all' }))
                  }}
                  className={[
                    'h-8 px-3 rounded-md text-xs font-semibold transition cursor-pointer',
                    release.scope === 'all'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'text-slate-500 hover:text-slate-800',
                  ].join(' ')}
                >
                  Toàn bộ trạm
                </button>
              </div>

              {/* Phần giữa: Ô Mã trạm ngắn gọn (Canary) HOẶC lưu ý 1 dòng (Toàn bộ) */}
              {release.scope === 'canary' ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="text-xs font-medium text-slate-600 shrink-0">Mã trạm:</label>
                  <input
                    value={canaryInput}
                    onChange={(e) => setCanaryInput(e.target.value)}
                    placeholder="VD: 99999"
                    className="h-9 w-[176px] px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500 font-mono"
                  />
                  <span className="t2 text-slate-400">Nhiều mã cách nhau bởi dấu phẩy</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    Sẽ đẩy <strong>v{normalizeSemver(release.version)}</strong> cho toàn bộ trạm ở nhịp Heartbeat tiếp
                    theo (≤15p). Hãy thử ổn trên <code>99999</code> trước.
                  </span>
                </div>
              )}

              {/* Nhóm nút hành động sát mép phải */}
              <div className="ml-auto flex items-center gap-2 shrink-0">
                {(normalizeSemver(release.version) !== DEFAULT_CR_AGENT_RELEASE.version ||
                  shaClean !== DEFAULT_CR_AGENT_RELEASE.sha256) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setRelease((r) => ({
                        ...r,
                        version: DEFAULT_CR_AGENT_RELEASE.version,
                        sha256: DEFAULT_CR_AGENT_RELEASE.sha256,
                        notes: DEFAULT_CR_AGENT_RELEASE.notes,
                      }))
                    }
                  >
                    Điền nhanh v{DEFAULT_CR_AGENT_RELEASE.version}
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={!dirty.canSave}
                  className={`gap-1.5 ${
                    dirty.saveState === 'saved'
                      ? 'bg-emerald-600 hover:bg-emerald-600 text-white disabled:opacity-95'
                      : release.scope === 'all'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : ''
                  }`}
                >
                  {dirty.saveState === 'saving' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : dirty.saveState === 'saved' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {dirty.saveState === 'saving'
                      ? 'Đang gửi lệnh…'
                      : dirty.saveState === 'saved'
                        ? 'Đã đẩy'
                        : release.scope === 'all'
                          ? 'Đẩy cập nhật toàn bộ'
                          : 'Đẩy cập nhật thử nghiệm'}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </form>

      {/* Bảng tiến độ phiên bản các trạm Agent */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Tiến độ phiên bản các trạm Agent</h3>
            <p className="t2 text-slate-500">
              Cập nhật tự động theo header <code>x-agent-version</code> mỗi chu kỳ Heartbeat 15 phút.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={dashLoading}
            onClick={() => loadDashboard({ silent: false })}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dashLoading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã máy</th>
                <th className="px-3 py-2 text-left font-semibold">Điểm đặt Agent</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Phiên bản</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Kết nối</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Trạng thái cập nhật</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Heartbeat cuối</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {activeAgents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-400">
                    Chưa có trạm Agent nào đang theo dõi.
                  </td>
                </tr>
              ) : (
                activeAgents.map((a) => {
                  const st = getAgentUpdateState(a, liveReleasePreview, nowMs)
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap font-mono">
                        {a.customerCode}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">{a.name}</div>
                        {a.lastHost && <div className="t2 text-slate-400">PC: {a.lastHost}</div>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-mono text-xs text-slate-700">
                        {a.agentVersion ? `v${normalizeSemver(a.agentVersion)}` : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge
                          tone={
                            a.agentStatus === 'online'
                              ? 'emerald'
                              : a.agentStatus === 'offline'
                                ? 'rose'
                                : 'slate'
                          }
                        >
                          {a.agentStatus === 'online'
                            ? 'Online'
                            : a.agentStatus === 'offline'
                              ? 'Offline'
                              : 'Chưa cài'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge tone={st.tone} className="tabular-nums">
                          {st.label}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap t2 text-slate-500">
                        {fmtCrDateTime(a.lastHeartbeatAt || a.lastSyncAt)}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}

export function SystemAgentUpdateView() {
  return <SystemAgentUpdateContent />
}
