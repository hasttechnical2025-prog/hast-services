import { describe, expect, it } from 'vitest'
import {
  BUILTIN_DRIVER_PACKAGES,
  FUJIFILM_APEOS_MODELS,
  findFujifilmModel,
} from './print-deploy-catalog'
import {
  PRINT_DEPLOY_CLIENT_VERSION,
  buildDeployCmd,
  buildDeployPs1,
  buildShortPsCommand,
} from './print-deploy-script'
import {
  buildDhcpReservationCsv,
  buildFujifilmAddressBookCsv,
  buildKonicaAddressBookCsv,
} from './print-deploy-csv'
import {
  buildZaloDeployMessage,
  formatRelativeMinutes,
  getSessionLastActivityIso,
  isSessionLikelyStale,
  isValidIpv4,
  normalizeShortCode,
  parsePdRolePermissions,
  resolvePdPermissions,
  validatePrintersInput,
  validateScanConfigInput,
} from './print-deploy'

describe('print-deploy catalog & script helpers', () => {
  it('loads 59 Fujifilm models, driver packages, and client v1.6.0', () => {
    expect(PRINT_DEPLOY_CLIENT_VERSION).toBe('1.6.0')
    expect(FUJIFILM_APEOS_MODELS.length).toBe(59)
    expect(findFujifilmModel('Apeos C3070')?.infFile).toBe('FFSOBPCLA.INF')
    expect(BUILTIN_DRIVER_PACKAGES.km_x64.sha256).toHaveLength(64)
    expect(BUILTIN_DRIVER_PACKAGES.ff_x64.sha256).toHaveLength(64)
  })

  it('builds short command, ps1 payload, and cmd wrapper cleanly', () => {
    expect(buildShortPsCommand('https://setup.hasttech.app/', '8429')).toBe('irm https://setup.hasttech.app/8429|iex')
    const ps1 = buildDeployPs1({
      shortCode: '8429',
      serverUrl: 'https://setup.hasttech.app',
      reportSecret: 'sec123',
      printers: [
        {
          brand: 'konica',
          driverPkg: 'km_x64',
          assetName: BUILTIN_DRIVER_PACKAGES.km_x64.assetName,
          sha256: BUILTIN_DRIVER_PACKAGES.km_x64.sha256,
          downloadUrl: 'https://setup.hasttech.app/api/deploy/driver?c=8429&pkg=km_x64',
          certFile: null,
          infFile: 'KOAWOJ__.inf',
          driverName: 'KONICA MINOLTA Universal PCL',
          ip: '192.168.1.250',
          printerName: 'Konica Color',
          isColor: true,
          defaultA4: true,
          defaultDuplex: true,
          defaultMonoOnColor: true,
          setAsDefault: true,
        },
      ],
      scanConfig: {
        enabled: true,
        locationMode: 'auto_data',
        shareName: 'Scan',
        scanUser: 'scanuser',
        scanPass: 'Pass@1234',
        hideUserFromLogin: true,
      },
    })
    expect(ps1).toContain('Start-Process')
    expect(ps1).toContain("'-File', (& $q $tmpScript)")
    expect(ps1).toContain('$cfgB64 = ')
    expect(ps1).not.toContain('Pass@1234') // base64 encoded, not raw literal

    const cmd = buildDeployCmd('https://setup.hasttech.app', '8429')
    expect(cmd).toContain('SecurityProtocol=3072')
    expect(cmd).toContain('/api/deploy/ps?c=8429')
  })

  it('builds UTF-8 BOM CSV files for Konica, Fujifilm, and IP-MAC DHCP', () => {
    const rows = [
      {
        displayName: 'Lan - Kế toán',
        hostname: 'PC-KETOAN01',
        ipAddress: '192.168.1.102',
        macAddress: 'B4-2E-99-1A-44-01',
        localScanPath: 'D:\\Scan',
        shareName: 'Scan',
        printOk: true,
        scanOk: true,
      },
      {
        displayName: 'May Khong Scan',
        hostname: 'PC-NO-SCAN',
        ipAddress: '192.168.1.105',
        macAddress: '00-11-22-33-44-55',
        localScanPath: '',
        shareName: '',
        printOk: true,
        scanOk: false,
      },
    ]

    const km = buildKonicaAddressBookCsv(rows, 'scanuser', 'Pw!1', 'hostname')
    expect(km.startsWith('\uFEFFName,Type,HostAddress,FilePath,UserID,Password')).toBe(true)
    expect(km).toContain('Lan - Kế toán,SMB,PC-KETOAN01,Scan,scanuser,Pw!1')
    expect(km).not.toContain('PC-NO-SCAN')

    const ff = buildFujifilmAddressBookCsv(rows, 'scanuser', 'Pw!1', 'ip')
    expect(ff.startsWith('\uFEFFEntryName,TransferProtocol,ServerName,ShareName,LoginName,LoginPassword')).toBe(true)
    expect(ff).toContain('Lan - Kế toán,SMB,192.168.1.102,Scan,scanuser,Pw!1')

    const dhcp = buildDhcpReservationCsv(rows)
    expect(dhcp.startsWith('\uFEFFDisplayName,Hostname,IPv4,MAC_Address,LocalScanPath,ShareName')).toBe(true)
    expect(dhcp).toContain('PC-NO-SCAN')
  })
})

describe('print-deploy validation & permissions', () => {
  it('enforces Chốt #1 & #2 role permissions strictly', () => {
    expect(resolvePdPermissions('admin', undefined, false).managePermissions).toBe(true)
    // staff always locked out even if saved JSON had true
    const malicious = JSON.stringify({
      staff: { createSession: true, viewAllSessions: true },
      ktv: { createSession: true, viewAllSessions: true, managePermissions: true },
      tech_admin: { createSession: true, managePermissions: true },
    })
    expect(resolvePdPermissions('staff', malicious, true).createSession).toBe(false)
    expect(resolvePdPermissions('kthc', malicious, true).createSession).toBe(false)
    expect(resolvePdPermissions('kinh_doanh', malicious, true).createSession).toBe(false)

    // tech_admin defaults off; when enabled managePermissions stays false
    expect(resolvePdPermissions('tech_admin', undefined, false).createSession).toBe(false)
    const techOn = resolvePdPermissions('tech_admin', malicious, false)
    expect(techOn.createSession).toBe(true)
    expect(techOn.managePermissions).toBe(false)

    // ktv requires per-user flag AND never gets viewAllSessions or managePermissions
    expect(resolvePdPermissions('ktv', malicious, false).createSession).toBe(false)
    const ktvOn = resolvePdPermissions('ktv', malicious, true)
    expect(ktvOn.createSession).toBe(true)
    expect(ktvOn.viewAllSessions).toBe(false)
    expect(ktvOn.managePermissions).toBe(false)

    const parsed = parsePdRolePermissions(malicious)
    expect(parsed.ktv.viewAllSessions).toBe(false)
    expect(parsed.ktv.managePermissions).toBe(false)
  })

  it('validates IPv4, short codes, printers, and scan config', () => {
    expect(isValidIpv4('192.168.1.250')).toBe(true)
    expect(isValidIpv4('999.1.1.1')).toBe(false)
    expect(isValidIpv4('0.0.0.0')).toBe(false)

    expect(normalizeShortCode('84-29')).toBe('8429')
    expect(normalizeShortCode('123')).toBe('')

    const pRes = validatePrintersInput([
      { brand: 'konica', modelId: 'km-upd-color', ip: '192.168.1.250', setAsDefault: true },
      { brand: 'fujifilm', modelId: 'apeos-c3070', ip: '192.168.1.251', setAsDefault: true },
    ])
    expect(pRes.ok).toBe(true)
    if (pRes.ok) {
      expect(pRes.printers).toHaveLength(2)
      expect(pRes.printers[0].setAsDefault).toBe(true)
      expect(pRes.printers[1].setAsDefault).toBe(false) // deduplicated default
    }

    const sBad = validateScanConfigInput({ enabled: true, locationMode: 'custom', customPath: 'not-a-path', scanPass: '12345' })
    expect(sBad.ok).toBe(false)

    const sOk = validateScanConfigInput({ enabled: true, locationMode: 'auto_data', shareName: 'Scan', scanUser: 'scanuser', scanPass: 'Abcd@123' })
    expect(sOk.ok).toBe(true)

    const zalo = buildZaloDeployMessage({
      installHost: 'setup.hasttech.app',
      shortCode: '8429',
      siteLabel: 'Tầng 3',
      expiresAt: '2026-12-27T04:00:00.000Z',
    })
    expect(zalo).toContain('https://setup.hasttech.app/8429')
    expect(zalo).toContain('irm https://setup.hasttech.app/8429|iex')
  })

  it('detects stale/idle sessions and formats relative activity time', () => {
    const now = Date.parse('2026-12-30T05:00:00.000Z')
    const activeRecent = {
      createdAt: '2026-12-30T03:00:00.000Z',
      machines: [
        { reportedAt: '2026-12-30T04:10:00.000Z' },
        { reportedAt: '2026-12-30T04:50:00.000Z' },
      ] as never[],
    }
    expect(getSessionLastActivityIso(activeRecent)).toBe('2026-12-30T04:50:00.000Z')
    expect(isSessionLikelyStale(activeRecent, now)).toBe(false)
    expect(formatRelativeMinutes('2026-12-30T04:50:00.000Z', now)).toBe('10 phút trước')

    const idleDone = {
      createdAt: '2026-12-30T03:00:00.000Z',
      machines: [{ reportedAt: '2026-12-30T04:15:00.000Z' }] as never[],
    }
    expect(isSessionLikelyStale(idleDone, now)).toBe(true)
    expect(formatRelativeMinutes('2026-12-30T04:15:00.000Z', now)).toBe('45 phút trước')

    const emptyAbandoned = {
      createdAt: '2026-12-30T04:00:00.000Z',
      machines: [],
    }
    expect(isSessionLikelyStale(emptyAbandoned, now)).toBe(true)
    expect(formatRelativeMinutes('2026-12-30T04:00:00.000Z', now)).toBe('1 giờ trước')
    expect(formatRelativeMinutes('2026-12-30T04:59:45.000Z', now)).toBe('Vừa xong')
  })
})
