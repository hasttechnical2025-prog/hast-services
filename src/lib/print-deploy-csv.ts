// CSV Export helpers for Print & Scan SMB Deployment Sessions.
// Isolated in a single file so exact column headers / delimiters can be tuned
// in 1 minute once sample Address Book CSV exports from real Konica/Fujifilm machines are provided.

export interface ReportedMachineRow {
  displayName: string
  hostname: string
  ipAddress: string
  macAddress: string
  localScanPath: string
  shareName: string
  printOk: boolean
  scanOk: boolean
  errorNote?: string
}

export type ScanAddressMode = 'hostname' | 'ip'

function csvEscape(val: string): string {
  const s = String(val ?? '')
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function resolveTargetHost(row: ReportedMachineRow, mode: ScanAddressMode): string {
  if (mode === 'ip') return row.ipAddress || row.hostname
  return row.hostname || row.ipAddress
}

const UTF8_BOM = '\uFEFF'

/**
 * Konica Minolta Address Book (SMB) CSV template (PageScope Web Connection / NCDM).
 */
export function buildKonicaAddressBookCsv(
  rows: ReportedMachineRow[],
  scanUser: string,
  scanPass: string,
  addressMode: ScanAddressMode
): string {
  const header = ['Name', 'Type', 'HostAddress', 'FilePath', 'UserID', 'Password']
  const lines = [header.join(',')]
  for (const r of rows) {
    if (!r.scanOk && !r.shareName) continue
    lines.push(
      [
        r.displayName || r.hostname,
        'SMB',
        resolveTargetHost(r, addressMode),
        r.shareName || 'Scan',
        scanUser,
        scanPass,
      ]
        .map(csvEscape)
        .join(',')
    )
  }
  return UTF8_BOM + lines.join('\r\n') + '\r\n'
}

/**
 * Fujifilm Apeos Address Book (SMB) CSV template (CentreWare Internet Services - CWIS).
 */
export function buildFujifilmAddressBookCsv(
  rows: ReportedMachineRow[],
  scanUser: string,
  scanPass: string,
  addressMode: ScanAddressMode
): string {
  const header = [
    'EntryName',
    'TransferProtocol',
    'ServerName',
    'ShareName',
    'LoginName',
    'LoginPassword',
  ]
  const lines = [header.join(',')]
  for (const r of rows) {
    if (!r.scanOk && !r.shareName) continue
    lines.push(
      [
        r.displayName || r.hostname,
        'SMB',
        resolveTargetHost(r, addressMode),
        r.shareName || 'Scan',
        scanUser,
        scanPass,
      ]
        .map(csvEscape)
        .join(',')
    )
  }
  return UTF8_BOM + lines.join('\r\n') + '\r\n'
}

/**
 * IP - MAC Reservation table for Routers (useful when customer LAN cannot resolve Hostname).
 */
export function buildDhcpReservationCsv(rows: ReportedMachineRow[]): string {
  const header = ['DisplayName', 'Hostname', 'IPv4', 'MAC_Address', 'LocalScanPath', 'ShareName']
  const lines = [header.join(',')]
  for (const r of rows) {
    lines.push(
      [
        r.displayName || r.hostname,
        r.hostname,
        r.ipAddress,
        r.macAddress,
        r.localScanPath,
        r.shareName,
      ]
        .map(csvEscape)
        .join(',')
    )
  }
  return UTF8_BOM + lines.join('\r\n') + '\r\n'
}
