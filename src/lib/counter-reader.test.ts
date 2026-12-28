import { describe, it, expect } from 'vitest'
import {
  ALLOWED_BINARY_ASSETS,
  AGENT_DISPLAY_VERSION,
  NODE_WIN_X86_SHA256,
  NODE_WIN_X86_URL,
  buildAgentConfigJson,
  buildInstallCmd,
  buildInstallPs1,
  buildOneLinePsCommand,
  buildUninstallPs1,
} from './counter-installer'
import {
  compareSemver,
  computeMonthUsage,
  evaluateConsumableAlerts,
  extractConsumableAlertKey,
  formatScheduleSummary,
  getNextMonthFirstDate,
  getPrevMonthKey,
  hashAgentKey,
  isScheduleDueNow,
  isValidCrTarget,
  isValidPrinterSerial,
  isValidSemver,
  isValidSha256,
  parseCrAgentRelease,
  parseCrExcludedMachines,
  parseCrSchedule,
  parseCrTargets,
  parseCrTelegramConfig,
  resolveAgentUpdatePayload,
  resolveCrPermissions,
  scheduleFromChotSo,
  shortenModelName,
  type CrSchedule,
} from './counter-reader'

describe('counter-reader helpers', () => {
  it('shortens vendor prefixes cleanly', () => {
    expect(shortenModelName('KONICA MINOLTA bizhub 550i')).toBe('bizhub 550i')
    expect(shortenModelName('FUJI XEROX ApeosPort C3060 Multifunction Printer')).toBe('ApeosPort C3060')
    expect(shortenModelName('EPSON EM-C8100 Series')).toBe('EM-C8100 Series')
  })

  it('computes monthly usage using previous month end baseline', () => {
    const res = computeMonthUsage(
      [
        { reading_date: '2026-11-28', total: 1000, bw: 800, color: 200 },
        { reading_date: '2026-12-10', total: 1150, bw: 900, color: 250 },
        { reading_date: '2026-12-25', total: 1400, bw: 1100, color: 300, synced_sct_month: '2026-12' },
      ],
      '2026-12'
    )
    expect(res.hasData).toBe(true)
    expect(res.usedTotal).toBe(400)
    expect(res.usedBw).toBe(300)
    expect(res.usedColor).toBe(100)
    expect(res.syncedToSct).toBe(true)
  })

  it('evaluates dynamic role permissions and always keeps admin full', () => {
    expect(resolveCrPermissions('admin', '{}').viewCounters).toBe(true)
    expect(resolveCrPermissions('tech_admin', '{}').viewCounters).toBe(false)
    expect(resolveCrPermissions('staff', '{}').viewCounters).toBe(false)
    // KTV chưa bật can_counter_reader -> khóa hoàn toàn kể cả khi saved có bật
    expect(resolveCrPermissions('ktv', '{}', false).viewCounters).toBe(false)
    expect(resolveCrPermissions('ktv', JSON.stringify({ ktv: { viewCounters: true, closePeriod: true } }), false).viewCounters).toBe(false)
    // KTV đã bật can_counter_reader -> nhận quyền KTV mặc định + overrides
    expect(resolveCrPermissions('ktv', '{}', true).viewCounters).toBe(true)
    expect(resolveCrPermissions('ktv', '{}', true).downloadAgentConfig).toBe(true)
    expect(resolveCrPermissions('ktv', '{}', true).closePeriod).toBe(false)

    const saved = JSON.stringify({ staff: { exportCsv: false, downloadAgentConfig: true }, ktv: { closePeriod: true } })
    expect(resolveCrPermissions('admin', saved).configSystem).toBe(true)
    expect(resolveCrPermissions('staff', saved).exportCsv).toBe(false)
    expect(resolveCrPermissions('staff', saved).downloadAgentConfig).toBe(true)
    expect(resolveCrPermissions('staff', saved).configSystem).toBe(false)
    expect(resolveCrPermissions('ktv', saved, true).closePeriod).toBe(true)
  })

  it('triggers schedule on fixed date/time and shifts weekend to Friday', () => {
    const schedule: CrSchedule = {
      recurring: [{ day: 27, time: '16:30' }], // 27/12/2026 is Sunday -> shifts to Friday 25/12/2026
      specificDates: [{ date: '2026-12-29', time: '10:00' }],
      catchUpMissed: true,
      shiftWeekendToFriday: true,
    }
    expect(formatScheduleSummary(schedule)).toContain('Ngày 27 · 16:30')

    // Friday 25/12/2026 16:35 VN = 09:35 UTC -> due!
    const friAfter = new Date('2026-12-25T09:35:00Z')
    expect(isScheduleDueNow(schedule, '2026-12-20T09:00:00Z', friAfter).due).toBe(true)
    // Already synced at 16:31 VN -> not due!
    expect(isScheduleDueNow(schedule, '2026-12-25T09:31:00Z', friAfter).due).toBe(false)
    // Specific date 29/12/2026 10:05 VN = 03:05 UTC -> due!
    const specAfter = new Date('2026-12-29T03:05:00Z')
    expect(isScheduleDueNow(schedule, '2026-12-25T09:31:00Z', specAfter).due).toBe(true)
  })

  it('hashes agent keys deterministically', () => {
    expect(hashAgentKey('ak_test123')).toBe(hashAgentKey(' ak_test123 '))
    expect(hashAgentKey('ak_test123')).toHaveLength(64)
  })

  it('validates printer serial strictly and rejects PostgREST filter injection', () => {
    expect(isValidPrinterSerial('AAJ7090-12345')).toBe(true)
    expect(isValidPrinterSerial('TC101122.01')).toBe(true)
    expect(isValidPrinterSerial('ab')).toBe(false)
    expect(isValidPrinterSerial('123,serial.ilike.%')).toBe(false)
    expect(isValidPrinterSerial('abc(def)')).toBe(false)
    expect(isValidPrinterSerial('abc def')).toBe(false)
  })

  it('computes next and previous month keys cleanly including year rollover', () => {
    expect(getNextMonthFirstDate('2026-04')).toBe('2026-05-01')
    expect(getNextMonthFirstDate('2026-12')).toBe('2027-01-01')
    expect(getPrevMonthKey('2026-12')).toBe('2026-11')
    expect(getPrevMonthKey('2026-01')).toBe('2025-12')
  })

  it('derives default counter schedule from soct_khach_hang chot_so fields', () => {
    expect(scheduleFromChotSo(15, false).recurring).toEqual([{ day: 15, time: '16:30' }])
    expect(scheduleFromChotSo(25, true).recurring).toEqual([{ day: 'last', time: '16:30' }])
    expect(scheduleFromChotSo(null, false).recurring).toEqual([{ day: 25, time: '16:30' }])
  })

  it('parses excluded machines config safely', () => {
    expect(parseCrExcludedMachines(null)).toEqual({})
    expect(parseCrExcludedMachines('bad-json')).toEqual({})
    const parsed = parseCrExcludedMachines(
      JSON.stringify({
        'kh-1': { reason: 'IT khách không cho cài', at: '2026-12-24T01:00:00Z', by: 'Admin' },
        'kh-2': 'Đã lấy qua Email',
      })
    )
    expect(parsed['kh-1']?.reason).toBe('IT khách không cho cài')
    expect(parsed['kh-2']?.reason).toBe('Đã lấy qua Email')
  })

  it('evaluates consumable alerts with custom toner threshold, waste rules, and hysteresis', () => {
    const details = {
      toner: {
        k: { percent: 18, status: 'ok', name: 'Black Toner' },
        c: { percent: 0, status: 'empty', name: 'Cyan Toner' },
        m: { percent: null, status: 'low', name: 'Magenta Toner' }, // Fuji Xerox style
        y: { percent: 60, status: 'ok', name: 'Yellow Toner' },
      },
      supplies: [
        { category: 'waste', color: null, name: 'Waste Toner Box', percent: 10, status: 'low' },
        { category: 'drum', color: 'k', name: 'Drum K', percent: 8, status: 'low' }, // ignored unless empty
        { category: 'developer', color: 'k', name: 'Dev K', percent: 0, status: 'empty' }, // alerted (empty)
      ],
    }

    // Default threshold 15%: k (18%) is neither active nor healthy (within 15..25 hysteresis band)
    const r15 = evaluateConsumableAlerts(details, 15, 10)
    expect(r15.active.map((a) => `${a.key}:${a.severity}`)).toEqual([
      'Mực Xanh (C):rose',
      'Mực Đỏ (M):amber',
      'Hộp mực thải:amber',
      'Cụm từ — Dev K:rose',
    ])
    expect(r15.healthyKeys.has('Mực Vàng (Y)')).toBe(true)
    expect(r15.healthyKeys.has('Mực Đen (K)')).toBe(false)

    // Raised threshold 20%: k (18%) triggers amber low_toner
    const r20 = evaluateConsumableAlerts(details, 20, 10)
    expect(r20.active.some((a) => a.key === 'Mực Đen (K)' && a.severity === 'amber')).toBe(true)

    // With hysteresis = 0 at threshold 15%: k (18%) is marked healthy so stale alerts auto-resolve
    const r15Zero = evaluateConsumableAlerts(details, 15, 0)
    expect(r15Zero.healthyKeys.has('Mực Đen (K)')).toBe(true)
    expect(extractConsumableAlertKey('Mực Đen (K): còn 12% (≤ ngưỡng 15%)')).toBe('Mực Đen (K)')
  })

  it('validates semver, sha256, and resolves Agent Auto-Update safely without downgrade', () => {
    const validSha = 'cc540d48c1f6c807d91f681013d9a82510d705961f1aff63561ae98a23f60235'
    expect(isValidSemver('2.3.0')).toBe(true)
    expect(isValidSemver('v2.3.0')).toBe(true)
    expect(isValidSemver('2.3')).toBe(false)
    expect(isValidSha256(validSha)).toBe(true)
    expect(isValidSha256('abc')).toBe(false)
    expect(compareSemver('2.3.0', '2.2.0')).toBe(1)
    expect(compareSemver('2.2.0', '2.2.0')).toBe(0)
    expect(compareSemver('2.1.9', '2.2.0')).toBe(-1)

    const canaryCfg = parseCrAgentRelease(
      JSON.stringify({ scope: 'canary', version: '2.3.0', sha256: validSha, canaryCodes: ['99999'] })
    )
    expect(resolveAgentUpdatePayload(canaryCfg, '99999', '2.2.0')).toEqual({
      version: '2.3.0',
      sha256: validSha,
    })
    // Non-canary station blocked
    expect(resolveAgentUpdatePayload(canaryCfg, '36288', '2.2.0')).toBeNull()
    // Already up-to-date or newer -> never downgrade
    expect(resolveAgentUpdatePayload(canaryCfg, '99999', '2.3.0')).toBeNull()
    expect(resolveAgentUpdatePayload(canaryCfg, '99999', '2.4.0')).toBeNull()

    // Rollout all -> any station < 2.3.0 gets update
    const allCfg = { ...canaryCfg, scope: 'all' as const }
    expect(resolveAgentUpdatePayload(allCfg, '36288', '2.2.0')).toEqual({
      version: '2.3.0',
      sha256: validSha,
    })

    // Off -> nobody gets update
    expect(resolveAgentUpdatePayload({ ...canaryCfg, scope: 'off' }, '99999', '2.2.0')).toBeNull()

    // Telegram config clamps tonerAlertThreshold cleanly
    expect(parseCrTelegramConfig(JSON.stringify({ tonerAlertThreshold: 22 })).tonerAlertThreshold).toBe(22)
    expect(parseCrTelegramConfig(JSON.stringify({ tonerAlertThreshold: 99 })).tonerAlertThreshold).toBe(50)
    expect(parseCrTelegramConfig(JSON.stringify({ tonerAlertThreshold: 1 })).tonerAlertThreshold).toBe(5)
  })

  it('builds Win 11 SAC-safe PowerShell + CMD installers using signed node.exe, --use-system-ca, and v2.5.0 exit-code guard', () => {
    expect(AGENT_DISPLAY_VERSION).toBe('2.5.0')
    expect(ALLOWED_BINARY_ASSETS.has('agent.cjs')).toBe(true)
    expect(ALLOWED_BINARY_ASSETS.has('PhotocopyAgent.exe')).toBe(true)
    expect(ALLOWED_BINARY_ASSETS.has('../secret.env')).toBe(false)

    const oneLiner = buildOneLinePsCommand('https://setup.hasttech.app', '123456789012345678901234')
    expect(oneLiner.length).toBeLessThan(150)
    expect(oneLiner).not.toContain('powershell -NoProfile') // tránh bị ClickFix chặn khi gọi đẻ powershell.exe
    expect(oneLiner).toContain('SecurityProtocol=3072')
    expect(oneLiner).toContain('/api/counter/install/ps?t=123456789012345678901234')

    const params = {
      customerCode: '99999',
      customerName: 'TEST Counter',
      serverUrl: 'https://setup.hasttech.app',
      agentKey: 'ak_test_key_123456',
      schedule: { recurring: [{ day: 25, time: '16:30' }], specificDates: [], catchUpMissed: true, shiftWeekendToFriday: true },
      hasBinaryRelease: true,
    }

    const ps1 = buildInstallPs1(params)
    expect(ps1).toContain('[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12')
    expect(ps1).toContain(NODE_WIN_X86_URL)
    expect(ps1).toContain(NODE_WIN_X86_SHA256)
    expect(ps1).toContain('/api/counter/agent/binary?asset=agent.cjs')
    expect(ps1).toContain(`'${AGENT_DISPLAY_VERSION}'`)
    expect(ps1).toContain('uninstall.ps1')
    // --use-system-ca present on --once, Start-Process, and HKCU Run
    expect(ps1).toContain("& $nodePath '--use-system-ca' $agentPath '--once'")
    expect(ps1).toContain("@('--use-system-ca', 'agent.cjs')")
    expect(ps1).toContain("''--use-system-ca'',''agent.cjs''")
    // Runs --once BEFORE registering Control Panel / Run and stops on non-zero exit code
    expect(ps1.indexOf("'--once'")).toBeLessThan(ps1.indexOf("'DisplayVersion'"))
    expect(ps1).toContain('$onceExit = $LASTEXITCODE')
    expect(ps1).toContain('if ($onceExit -ne 0)')
    expect(ps1).toContain('if ($onceExit -eq 2)')
    expect(ps1).toContain('Cai dat bi dung & da tu dong go bo do chinh sach mang/IT khach hang chan ket noi.')
    expect(ps1).not.toContain('wscript.exe')
    expect(ps1).not.toMatch(/taskkill.*node\.exe/i)

    const cmd = buildInstallCmd(params)
    expect(cmd).toContain('SecurityProtocolType]::Tls12')
    expect(cmd).toContain(NODE_WIN_X86_URL)
    expect(cmd).toContain(NODE_WIN_X86_SHA256)
    expect(cmd).toContain('/api/counter/agent/binary?asset=agent.cjs')
    expect(cmd).toContain(`DisplayVersion '${AGENT_DISPLAY_VERSION}'`)
    expect(cmd).toContain('uninstall.ps1')
    expect(cmd).toContain('--use-system-ca "%INSTALL_DIR%\\agent.cjs" --once')
    expect(cmd).toContain("''--use-system-ca'',''agent.cjs''")
    expect(cmd).toContain("-ArgumentList '--use-system-ca','agent.cjs'")
    expect(cmd.indexOf('--once')).toBeLessThan(cmd.indexOf("DisplayVersion '2.5.0'"))
    expect(cmd).toContain('set "ONCE_ERR=%ERRORLEVEL%"')
    expect(cmd).toContain('if "%ONCE_ERR%" NEQ "0" goto :ONCE_FAILED')
    expect(cmd).toContain('if "%ONCE_ERR%"=="2"')
    expect(cmd).toContain('Cai dat bi dung ^& da tu dong go bo do chinh sach mang/IT khach hang chan ket noi.')
    expect(cmd).not.toContain('wscript.exe')
    expect(cmd).not.toMatch(/taskkill.*node\.exe/i)

    const uninst = buildUninstallPs1()
    expect(uninst).toContain('agent.pid')
    expect(uninst).toContain('PhotocopyCounterAgent')
    expect(uninst).not.toMatch(/taskkill.*node\.exe/i)
  })

  it('validates and preserves remote IP/subnet targets (/22-/24), SNMP community, and onlyCustomTargets', () => {
    expect(isValidCrTarget('192.168.20.50')).toBe(true)
    expect(isValidCrTarget('192.168.20.0/24')).toBe(true)
    expect(isValidCrTarget('192.168.20.0/23')).toBe(true)
    expect(isValidCrTarget('192.168.20.0/22')).toBe(true)
    expect(isValidCrTarget('192.168.20.0/16')).toBe(false)
    expect(isValidCrTarget('192.168.2.10-254')).toBe(true)
    expect(isValidCrTarget('192.168.999.1')).toBe(false)
    expect(isValidCrTarget('192.168.2.50-10')).toBe(false)
    expect(isValidCrTarget('evil;rm -rf')).toBe(false)

    expect(parseCrTargets('192.168.20.50, 192.168.20.0/23; bad-ip, 192.168.20.50')).toEqual([
      '192.168.20.50',
      '192.168.20.0/23',
    ])

    const sched = parseCrSchedule({
      recurring: [{ day: 25, time: '16:30' }],
      targets: ['192.168.20.50', '192.168.20.0/22', 'invalid'],
      community: '  mirai_ro  ',
      onlyCustomTargets: true,
    })
    expect(sched.targets).toEqual(['192.168.20.50', '192.168.20.0/22'])
    expect(sched.community).toBe('mirai_ro')
    expect(sched.onlyCustomTargets).toBe(true)

    // onlyCustomTargets is ignored if targets is empty
    const emptyTargetsSched = parseCrSchedule({ recurring: [{ day: 25, time: '16:30' }], onlyCustomTargets: true })
    expect(emptyTargetsSched.onlyCustomTargets).toBeUndefined()

    const cfgJson = JSON.parse(
      buildAgentConfigJson({
        customerCode: '36288',
        customerName: 'Mirai',
        serverUrl: 'https://setup.hasttech.app',
        agentKey: 'ak_123',
        schedule: sched,
        hasBinaryRelease: true,
      })
    )
    expect(cfgJson.targets).toEqual(['192.168.20.50', '192.168.20.0/22'])
    expect(cfgJson.community).toBe('mirai_ro')
    expect(cfgJson.onlyCustomTargets).toBe(true)
    expect(cfgJson.autoDetectLan).toBe(false)
  })
})
