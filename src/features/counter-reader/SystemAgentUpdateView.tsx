'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  FlaskConical,
  Globe,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, StatCard, StatRow, useToast } from '@/ui'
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

function SystemAgentUpdateContent() {
  const { me, dashboard, dashLoading, loadDashboard } = useCrSession()
  const { notify, toastNode } = useToast()

  const [release, setRelease] = useState<CrAgentReleaseConfig>(DEFAULT_CR_AGENT_RELEASE)
  const [lastActiveScope, setLastActiveScope] = useState<'canary' | 'all'>('canary')
  const [canaryInput, setCanaryInput] = useState('99999')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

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
          setRelease(rel)
          if (rel.scope === 'canary' || rel.scope === 'all') setLastActiveScope(rel.scope)
          setCanaryInput((rel.canaryCodes || ['99999']).join(', '))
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (release.scope !== 'off') {
      if (!verOk) {
        notify('error', 'Phiên bản mục tiêu phải đúng định dạng X.Y.Z (VD: 2.3.0).')
        return
      }
      if (!shaOk) {
        notify('error', 'Mã SHA-256 phải gồm đúng 64 ký tự hex (0-9, a-f).')
        return
      }
      if (release.scope === 'canary' && parsedCanaryCodes.length === 0) {
        notify('error', 'Cần nhập ít nhất 1 mã trạm thử nghiệm (VD: 99999).')
        return
      }
    }

    setSaving(true)
    try {
      const res = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentRelease: {
            scope: release.scope,
            version: normalizeSemver(release.version),
            sha256: shaClean,
            canaryCodes: parsedCanaryCodes.length > 0 ? parsedCanaryCodes : ['99999'],
            notes: release.notes,
          },
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu cấu hình phát hành')
      setRelease((prev) => ({
        ...prev,
        version: normalizeSemver(prev.version),
        sha256: shaClean,
        canaryCodes: parsedCanaryCodes.length > 0 ? parsedCanaryCodes : ['99999'],
        updatedAt: new Date().toISOString(),
        updatedBy: me.user.full_name,
      }))
      notify('success', 'Đã lưu cấu hình Auto-Update Agent.')
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Lỗi lưu cấu hình')
    } finally {
      setSaving(false)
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2 items-stretch">
        {/* Form cấu hình Auto-Update */}
        <form
          onSubmit={handleSave}
          className="xl:col-span-7 h-full flex flex-col bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-900">Đẩy cập nhật Agent từ xa (Auto-Update)</h2>
                <Badge tone={meta.tone}>{meta.label}</Badge>
              </div>
              <p className="t2 text-slate-500 mt-0.5">
                Agent tự kiểm tra SHA-256 + <code>--version</code> và tự rollback nếu lỗi. Chỉ nâng bản cao hơn, không hạ bản.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (release.scope === 'off') {
                  setRelease((r) => ({ ...r, scope: lastActiveScope }))
                } else {
                  setLastActiveScope(release.scope)
                  setRelease((r) => ({ ...r, scope: 'off' }))
                }
              }}
              className={[
                'relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer shrink-0 mt-0.5',
                release.scope !== 'off' ? 'bg-blue-600' : 'bg-slate-300',
              ].join(' ')}
              aria-label="Bật tắt Auto-Update"
              title={release.scope !== 'off' ? 'Đang bật Auto-Update — bấm để tắt' : 'Đang tắt — bấm để bật'}
            >
              <span
                className={[
                  'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
                  release.scope !== 'off' ? 'translate-x-4' : 'translate-x-0.5',
                ].join(' ')}
              />
            </button>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400">Đang tải cấu hình…</p>
          ) : (
            <>
              {release.scope === 'off' ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-500">
                  Đang tắt tự động cập nhật. Các trạm Agent sẽ giữ nguyên phiên bản hiện tại — gạt công tắc góc trên bên phải khi sẵn sàng đẩy bản mới.
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600">Phạm vi áp dụng</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLastActiveScope('canary')
                        setRelease((r) => ({ ...r, scope: 'canary' }))
                      }}
                      className={[
                        'rounded-lg border p-3 text-left transition cursor-pointer flex items-start gap-2.5',
                        release.scope === 'canary'
                          ? 'border-amber-400 bg-amber-50/60 ring-1 ring-amber-300/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50',
                      ].join(' ')}
                    >
                      <span
                        className={[
                          'mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                          release.scope === 'canary' ? 'border-amber-500' : 'border-slate-300',
                        ].join(' ')}
                      >
                        {release.scope === 'canary' && <span className="w-2 h-2 rounded-full bg-amber-500" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <FlaskConical className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Chỉ trạm thử nghiệm</span>
                        </div>
                        <p className="t3 text-slate-500 mt-0.5">
                          Đẩy trước cho trạm test (99999) để kiểm tra an toàn
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setLastActiveScope('all')
                        setRelease((r) => ({ ...r, scope: 'all' }))
                      }}
                      className={[
                        'rounded-lg border p-3 text-left transition cursor-pointer flex items-start gap-2.5',
                        release.scope === 'all'
                          ? 'border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-300/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50',
                      ].join(' ')}
                    >
                      <span
                        className={[
                          'mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                          release.scope === 'all' ? 'border-emerald-600' : 'border-slate-300',
                        ].join(' ')}
                      >
                        {release.scope === 'all' && <span className="w-2 h-2 rounded-full bg-emerald-600" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                          <Globe className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>Toàn bộ trạm</span>
                        </div>
                        <p className="t3 text-slate-500 mt-0.5">
                          Đồng loạt cập nhật mọi trạm sau khi thử nghiệm ổn
                        </p>
                      </div>
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Phiên bản mục tiêu
                  </label>
                  <input
                    value={release.version}
                    onChange={(e) => setRelease((r) => ({ ...r, version: e.target.value }))}
                    placeholder="VD: 2.3.0"
                    className={[
                      'h-9 w-full px-2.5 rounded-md border text-xs outline-none font-mono',
                      verOk ? 'border-slate-300 focus:border-blue-500' : 'border-rose-300 focus:border-rose-500',
                    ].join(' ')}
                  />
                </div>
                <div className="sm:col-span-8">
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
              </div>

              {release.scope === 'canary' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Mã trạm thử nghiệm (cách nhau bởi dấu phẩy)
                  </label>
                  <input
                    value={canaryInput}
                    onChange={(e) => setCanaryInput(e.target.value)}
                    placeholder="VD: 99999"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500 font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ghi chú bản phát hành (tùy chọn)
                </label>
                <input
                  value={release.notes}
                  onChange={(e) => setRelease((r) => ({ ...r, notes: e.target.value }))}
                  placeholder="VD: Bổ sung đọc mực Ricoh, tối ưu tốc độ quét SNMP"
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>

              {release.scope === 'all' && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Chế độ <strong>Toàn bộ trạm</strong> sẽ đẩy bản <strong>v{normalizeSemver(release.version)}</strong> cho mọi máy chạy Agent v2.2.0+ ở lần Heartbeat tiếp theo (≤15p). Hãy chắc chắn đã upload file lên GitHub Release và kiểm thử ổn trên trạm <code>99999</code> trước.
                  </span>
                </div>
              )}

              <div className="mt-auto pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                {(normalizeSemver(release.version) !== DEFAULT_CR_AGENT_RELEASE.version ||
                  shaClean !== DEFAULT_CR_AGENT_RELEASE.sha256) ? (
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
                ) : (
                  <span />
                )}
                <Button type="submit" className="gap-1.5" disabled={saving}>
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu…' : 'Lưu cấu hình'}</span>
                </Button>
              </div>
            </>
          )}
        </form>

        {/* Hướng dẫn quy trình phát hành an toàn */}
        <div className="xl:col-span-5 h-full flex flex-col bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Quy trình nâng cấp an toàn 3 bước</h3>
          </div>
          <ol className="space-y-2.5 t1 text-slate-700 list-decimal pl-4 leading-relaxed">
            <li>
              Build bản mới (<code>agent.cjs</code> ~355 KB), lấy mã <strong>SHA-256</strong> và upload lên{' '}
              <strong>GitHub Private Release</strong> (Latest).
            </li>
            <li>
              Nhập phiên bản + SHA-256 bên trái, chọn <strong>Thử nghiệm (Canary: 99999)</strong> và bấm Lưu. Chờ tối đa 15 phút để trạm <code>99999</code> tự tải, kiểm tra 2 lớp và báo lại phiên bản mới ở bảng dưới.
            </li>
            <li>
              Sau khi trạm <code>99999</code> lên bản mới và đọc counter bình thường → chuyển sang{' '}
              <strong>Toàn bộ trạm</strong> để đồng loạt cập nhật.
            </li>
          </ol>
          <div className="mt-auto pt-3 border-t border-slate-100 t2 text-slate-500">
            Lưu ý: Trạm đang ở bản <strong>v2.0.1</strong> (trước v2.2.0) chưa có bộ tự cập nhật, cần chạy lại file <code>.cmd</code> 1 lần duy nhất; từ <strong>v2.2.0</strong> trở đi tự cập nhật 100% từ xa.
          </div>
        </div>
      </div>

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
