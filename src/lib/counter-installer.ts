import { normalizeSnmpCommunity, parseCrSchedule } from './counter-reader'

export const AGENT_DISPLAY_VERSION = '2.5.0'
export const NODE_WIN_X86_URL = 'https://nodejs.org/dist/v22.24.0/win-x86/node.exe'
export const NODE_WIN_X86_SHA256 =
  '028b5b7034737b404997f65a9f594100d8cd39e0f138e0aaa56f2c991d16909d'

export const ALLOWED_BINARY_ASSETS = new Set(['agent.cjs', 'PhotocopyAgent.exe'])

export interface CounterInstallScriptParams {
  customerCode: string
  customerName: string
  serverUrl: string
  agentKey: string
  schedule: unknown
  hasBinaryRelease: boolean
}

export function sanitizeInstallCode(customerCode: string): string {
  return String(customerCode || 'SITE').replace(/[^A-Za-z0-9_-]/g, '') || 'SITE'
}

export function buildAgentConfigJson(params: CounterInstallScriptParams): string {
  const parsedSchedule = parseCrSchedule(params.schedule)
  const targets = parsedSchedule.targets || []
  return JSON.stringify(
    {
      customerCode: params.customerCode,
      customerName: params.customerName,
      serverUrl: params.serverUrl,
      agentKey: params.agentKey,
      schedule: params.schedule,
      community: normalizeSnmpCommunity(parsedSchedule.community),
      onlySupportedBrands: true,
      autoDetectLan: !parsedSchedule.onlyCustomTargets,
      onlyCustomTargets: Boolean(parsedSchedule.onlyCustomTargets && targets.length > 0),
      targets,
    },
    null,
    2
  )
}

/**
 * Clean PowerShell uninstaller invoked from Control Panel (no .cmd/.vbs needed on Win 11 SAC).
 * Stops legacy PhotocopyAgent.exe + exact agent.pid + ONLY node.exe inside %LOCALAPPDATA%\PhotocopyCounterAgent.
 */
export function buildUninstallPs1(): string {
  return (
    [
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$Host.UI.RawUI.WindowTitle = 'Go bo Photocopy Counter Agent'",
      "Write-Host '============================================================'",
      "Write-Host '  DANG GO BO PHOTOCOPY COUNTER AGENT...'",
      "Write-Host '============================================================'",
      "$installDir = Join-Path $env:LOCALAPPDATA 'PhotocopyCounterAgent'",
      "$nodeExe = Join-Path $installDir 'node.exe'",
      "$pidFile = Join-Path $installDir 'agent.pid'",
      '',
      '# 1. Dung ban cu PhotocopyAgent.exe (neu co)',
      "Get-Process -Name 'PhotocopyAgent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
      '',
      '# 2. Dung dung PID trong agent.pid (neu co)',
      'if (Test-Path $pidFile) {',
      '  $rawPid = (Get-Content -Raw $pidFile -ErrorAction SilentlyContinue)',
      '  if ($rawPid -and ($rawPid.Trim() -match "^\\d+$")) {',
      '    $p = Get-Process -Id ([int]$rawPid.Trim()) -ErrorAction SilentlyContinue',
      '    if ($p -and $p.ProcessName -match "^(node|PhotocopyAgent)$") {',
      '      Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue',
      '    }',
      '  }',
      '}',
      '',
      '# 3. Dung dung node.exe thuoc thu muc PhotocopyCounterAgent (khong dung vao Node khac cua may)',
      'try {',
      '  $procs = Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" -ErrorAction Stop',
      '  foreach ($pr in $procs) {',
      '    if (($pr.ExecutablePath -and $pr.ExecutablePath.Equals($nodeExe, [StringComparison]::OrdinalIgnoreCase)) -or ($pr.CommandLine -and $pr.CommandLine -like "*PhotocopyCounterAgent*")) {',
      '      Stop-Process -Id $pr.ProcessId -Force -ErrorAction SilentlyContinue',
      '    }',
      '  }',
      '} catch {}',
      '',
      '# 4. Xoa khoi dong cung Windows, tac vu cu va muc Control Panel',
      "Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'PhotocopyCounterAgent' -Force -ErrorAction SilentlyContinue",
      "try { Get-ScheduledTask -TaskName 'PhotocopyCounterAgent' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue } catch {}",
      "Remove-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent' -Force -Recurse -ErrorAction SilentlyContinue",
      '',
      "Write-Host ''",
      "Write-Host '[DONE] Da go bo hoan toan Photocopy Counter Agent!' -ForegroundColor Green",
      "Write-Host ''",
      '',
      '# 5. Tu xoa thu muc cai dat sau 2 giay',
      "$cleanup = \"Start-Sleep -Seconds 2; Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path `$env:LOCALAPPDATA 'PhotocopyCounterAgent'), 'C:\\PhotocopyCounterAgent'\"",
      "Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-WindowStyle', 'Hidden', '-Command', $cleanup) -WindowStyle Hidden",
      "Read-Host 'Nhan Enter de dong cua so nay'",
    ].join('\r\n') + '\r\n'
  )
}

/**
 * 1-line PowerShell installer script (Windows 11 Smart App Control safe:
 * uses Microsoft/OpenJS-signed node.exe + pure JS agent.cjs, zero .cmd/.vbs needed).
 */
export function buildInstallPs1(params: CounterInstallScriptParams): string {
  const safeCode = sanitizeInstallCode(params.customerCode)
  const configBase64 = Buffer.from(buildAgentConfigJson(params), 'utf8').toString('base64')
  const uninstallBase64 = Buffer.from(buildUninstallPs1(), 'utf8').toString('base64')
  const safeServerUrl = params.serverUrl.replace(/'/g, "''")
  const safeAgentKey = params.agentKey.replace(/'/g, "''")

  const downloadAgentLines = params.hasBinaryRelease
    ? [
        "  Write-Host '[3/4] Dang tai agent.cjs (v" + AGENT_DISPLAY_VERSION + ") tu may chu bao mat...'",
        "  $agentPath = Join-Path $installDir 'agent.cjs'",
        "  $agentTmp = Join-Path $installDir 'agent.cjs.tmp'",
        `  Invoke-WebRequest -UseBasicParsing -Uri '${safeServerUrl}/api/counter/agent/binary?asset=agent.cjs' -Headers @{'x-agent-key'='${safeAgentKey}'} -OutFile $agentTmp`,
        '  if (-not (Test-Path $agentTmp) -or (Get-Item $agentTmp).Length -lt 1024) {',
        "    throw 'File agent.cjs tai ve bi rong hoac khong hop le.'",
        '  }',
        '  Move-Item -Force $agentTmp $agentPath',
      ]
    : [
        "  Write-Host '[3/4] Kiem tra goi agent.cjs da co san tai thu muc cai dat...'",
        "  $agentPath = Join-Path $installDir 'agent.cjs'",
      ]

  const runCmdValue =
    'powershell.exe -NoProfile -WindowStyle Hidden -Command "$d=Join-Path $env:LOCALAPPDATA \'PhotocopyCounterAgent\'; Start-Process -FilePath (Join-Path $d \'node.exe\') -ArgumentList \'--use-system-ca\',\'agent.cjs\' -WorkingDirectory $d -WindowStyle Hidden"'

  const registerBlock = [
    "  Write-Host 'Dang dang ky tu dong chay ngam va muc Go bo (Control Panel)...'",
    "  $uninstKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent'",
    '  New-Item -Path $uninstKey -Force | Out-Null',
    "  Set-ItemProperty -Path $uninstKey -Name 'DisplayName' -Value 'Photocopy Counter Agent'",
    "  Set-ItemProperty -Path $uninstKey -Name 'Publisher' -Value 'MFP Counter Services'",
    `  Set-ItemProperty -Path $uninstKey -Name 'DisplayVersion' -Value '${AGENT_DISPLAY_VERSION}'`,
    "  Set-ItemProperty -Path $uninstKey -Name 'InstallLocation' -Value $installDir",
    "  $uninstCmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"' + (Join-Path $installDir 'uninstall.ps1') + '\"'",
    "  Set-ItemProperty -Path $uninstKey -Name 'UninstallString' -Value $uninstCmd",
    "  Set-ItemProperty -Path $uninstKey -Name 'NoModify' -Value 1 -Type DWord",
    "  Set-ItemProperty -Path $uninstKey -Name 'NoRepair' -Value 1 -Type DWord",
    '',
    "  $runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'",
    '  New-Item -Path $runKey -Force | Out-Null',
    `  Set-ItemProperty -Path $runKey -Name 'PhotocopyCounterAgent' -Value '${runCmdValue.replace(/'/g, "''")}'`,
  ]

  return (
    [
      "$ErrorActionPreference = 'Stop'",
      '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
      "$ProgressPreference = 'SilentlyContinue'",
      `$Host.UI.RawUI.WindowTitle = 'Cai Dat Agent Doc Counter - ${safeCode}'`,
      '',
      'try {',
      "  Write-Host '============================================================'",
      `  Write-Host '  CAI DAT AGENT DOC COUNTER TU DONG (${safeCode}) - v${AGENT_DISPLAY_VERSION}'`,
      "  Write-Host '  Chi doc so Counter may photocopy (Konica / Fujifilm / Epson)'",
      "  Write-Host '  Tuong thich Windows 10 & Windows 11 (khong can quyen Admin)'",
      "  Write-Host '============================================================'",
      "  Write-Host ''",
      '',
      "  $installDir = Join-Path $env:LOCALAPPDATA 'PhotocopyCounterAgent'",
      '  if (-not (Test-Path $installDir)) { New-Item -ItemType Directory -Path $installDir -Force | Out-Null }',
      "  $nodePath = Join-Path $installDir 'node.exe'",
      "  $pidFile = Join-Path $installDir 'agent.pid'",
      '',
      "  Write-Host '[0/4] Kiem tra va dung phien ban Agent cu (neu co)...'",
      "  Get-Process -Name 'PhotocopyAgent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
      '  if (Test-Path $pidFile) {',
      '    $rawPid = Get-Content -Raw $pidFile -ErrorAction SilentlyContinue',
      '    if ($rawPid -and ($rawPid.Trim() -match "^\\d+$")) {',
      '      $p = Get-Process -Id ([int]$rawPid.Trim()) -ErrorAction SilentlyContinue',
      '      if ($p -and $p.ProcessName -match "^(node|PhotocopyAgent)$") {',
      '        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue',
      '      }',
      '    }',
      '  }',
      '  try {',
      '    $procs = Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" -ErrorAction Stop',
      '    foreach ($pr in $procs) {',
      '      if (($pr.ExecutablePath -and $pr.ExecutablePath.Equals($nodePath, [StringComparison]::OrdinalIgnoreCase)) -or ($pr.CommandLine -and $pr.CommandLine -like "*PhotocopyCounterAgent*")) {',
      '        Stop-Process -Id $pr.ProcessId -Force -ErrorAction SilentlyContinue',
      '      }',
      '    }',
      '  } catch {}',
      '  try {',
      "    $ErrorActionPreference = 'SilentlyContinue'",
      "    Get-ScheduledTask -TaskName 'PhotocopyCounterAgent' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue",
      '  } catch {}',
      "  $ErrorActionPreference = 'Stop'",
      '  Start-Sleep -Seconds 1',
      '',
      "  Write-Host '[1/4] Dang ghi cau hinh va trinh go bo...'",
      `  [IO.File]::WriteAllBytes((Join-Path $installDir 'config.json'), [Convert]::FromBase64String('${configBase64}'))`,
      `  [IO.File]::WriteAllBytes((Join-Path $installDir 'uninstall.ps1'), [Convert]::FromBase64String('${uninstallBase64}'))`,
      "  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $installDir 'run-hidden.vbs'), (Join-Path $installDir 'uninstall.cmd')",
      '',
      `  $expectedNodeSha = '${NODE_WIN_X86_SHA256}'`,
      '  $needNode = $true',
      '  if (Test-Path $nodePath) {',
      '    $curSha = (Get-FileHash -Algorithm SHA256 -Path $nodePath).Hash.ToLower()',
      '    if ($curSha -eq $expectedNodeSha) { $needNode = $false }',
      '  }',
      '  if ($needNode) {',
      "    Write-Host '[2/4] Dang tai Node.js 32-bit chinh chu (nodejs.org, co chu ky so)...'",
      "    $nodeTmp = Join-Path $installDir 'node.exe.tmp'",
      `    Invoke-WebRequest -UseBasicParsing -Uri '${NODE_WIN_X86_URL}' -OutFile $nodeTmp`,
      '    $dlSha = (Get-FileHash -Algorithm SHA256 -Path $nodeTmp).Hash.ToLower()',
      '    if ($dlSha -ne $expectedNodeSha) {',
      '      Remove-Item -Force -ErrorAction SilentlyContinue $nodeTmp',
      '      throw ("Loi kiem tra SHA-256 node.exe (nhan: " + $dlSha + "). Vui long thu lai.")',
      '    }',
      '    Move-Item -Force $nodeTmp $nodePath',
      '  } else {',
      "    Write-Host '[2/4] Da co san node.exe chinh chu hop le (bo qua tai lai).'",
      '  }',
      '',
      ...downloadAgentLines,
      '',
      '  if (Test-Path $agentPath) {',
      "    Write-Host '[4/4] Dang quet thu may photocopy lan dau va kiem tra ket noi may chu...'",
      '    $onceExit = 0',
      '    Push-Location $installDir',
      '    try {',
      "      $ErrorActionPreference = 'Continue'",
      "      & $nodePath '--use-system-ca' $agentPath '--once'",
      '      $onceExit = $LASTEXITCODE',
      '    } finally {',
      "      $ErrorActionPreference = 'Stop'",
      '      Pop-Location',
      '    }',
      '    if ($onceExit -ne 0) {',
      "      Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'PhotocopyCounterAgent' -Force -ErrorAction SilentlyContinue",
      "      Remove-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent' -Force -Recurse -ErrorAction SilentlyContinue",
      "      Write-Host ''",
      '      if ($onceExit -eq 2) {',
      "        Write-Host '[BI CHAN] Cai dat bi dung & da tu dong go bo do chinh sach mang/IT khach hang chan ket noi.' -ForegroundColor Red",
      "        Write-Host 'Vui long lien he bo phan ky thuat (HAST) de duoc ho tro phuong an khac.' -ForegroundColor Yellow",
      '      } else {',
      "        Write-Host ('[LOI] Quet thu lan dau that bai (ma loi: ' + $onceExit + '). Da dung cai dat va KHONG chay ngam.') -ForegroundColor Red",
      "        Write-Host 'Vui long kiem tra ket noi mang/may chu hoac thu cai lai.' -ForegroundColor Yellow",
      '      }',
      '      return',
      '    }',
      ...registerBlock,
      "    Start-Process -FilePath $nodePath -ArgumentList @('--use-system-ca', 'agent.cjs') -WorkingDirectory $installDir -WindowStyle Hidden",
      '  } else {',
      ...registerBlock,
      "    Write-Host '[LUU Y] Da ghi xong config.json. Hay chep agent.cjs vao thu muc cai dat roi chay lai.' -ForegroundColor Yellow",
      '  }',
      '',
      "  Write-Host ''",
      "  Write-Host '[DONE] Cai dat thanh cong! Co the dong cua so nay.' -ForegroundColor Green",
      "  Write-Host 'De go bo bat ky luc nao: mo Control Panel -> Uninstall a program -> chon \"Photocopy Counter Agent\".'",
      '} catch {',
      "  Write-Host ''",
      "  Write-Host ('[LOI] ' + $_.Exception.Message) -ForegroundColor Red",
      "  Write-Host 'Vui long kiem tra ket noi Internet hoac thu lai voi ma OTP moi.' -ForegroundColor Yellow",
      '} finally {',
      "  Write-Host ''",
      "  Read-Host 'Nhan Enter de dong cua so nay'",
      '}',
    ].join('\r\n') + '\r\n'
  )
}

/**
 * Backup Windows 10 .cmd installer: shares the exact same node.exe + agent.cjs + uninstall.ps1 architecture,
 * zero .vbs, TLS 1.2 enforced, safe PID/path process stop.
 */
export function buildInstallCmd(params: CounterInstallScriptParams): string {
  const safeCode = sanitizeInstallCode(params.customerCode)
  const configBase64 = Buffer.from(buildAgentConfigJson(params), 'utf8').toString('base64')
  const uninstallBase64 = Buffer.from(buildUninstallPs1(), 'utf8').toString('base64')
  const safeServerUrl = params.serverUrl.replace(/'/g, "''")
  const safeAgentKey = params.agentKey.replace(/'/g, "''")

  const stopOldPs =
    "$d=$env:INSTALL_DIR; $n=Join-Path $d 'node.exe'; $pf=Join-Path $d 'agent.pid'; " +
    "Get-Process -Name 'PhotocopyAgent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " +
    'if(Test-Path $pf){$rp=(Get-Content -Raw $pf -ErrorAction SilentlyContinue); if($rp -and $rp.Trim() -match \'^\\d+$\'){$p=Get-Process -Id ([int]$rp.Trim()) -ErrorAction SilentlyContinue; if($p -and $p.ProcessName -match \'^(node|PhotocopyAgent)$\'){Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue}}}; ' +
    "try{Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" -ErrorAction Stop | Where-Object {($_.ExecutablePath -and $_.ExecutablePath.Equals($n,[StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -like '*PhotocopyCounterAgent*')} | ForEach-Object {Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue}}catch{}"

  const downloadNodePs =
    `[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'; ` +
    `$d=$env:INSTALL_DIR; $n=Join-Path $d 'node.exe'; $sha='${NODE_WIN_X86_SHA256}'; ` +
    `$need=$true; if(Test-Path $n){if(((Get-FileHash -Algorithm SHA256 $n).Hash.ToLower()) -eq $sha){$need=$false}}; ` +
    `if($need){$t=Join-Path $d 'node.exe.tmp'; Invoke-WebRequest -UseBasicParsing -Uri '${NODE_WIN_X86_URL}' -OutFile $t; ` +
    `if(((Get-FileHash -Algorithm SHA256 $t).Hash.ToLower()) -ne $sha){Remove-Item -Force -ErrorAction SilentlyContinue $t; exit 2}; Move-Item -Force $t $n}`

  const downloadAgentBlock = params.hasBinaryRelease
    ? [
        `echo [3/4] Dang tai agent.cjs (v${AGENT_DISPLAY_VERSION}) tu may chu bao mat...`,
        `powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'; $t=Join-Path $env:INSTALL_DIR 'agent.cjs.tmp'; Invoke-WebRequest -UseBasicParsing -Uri '${safeServerUrl}/api/counter/agent/binary?asset=agent.cjs' -Headers @{'x-agent-key'='${safeAgentKey}'} -OutFile $t; if((Get-Item $t).Length -lt 1024){exit 2}; Move-Item -Force $t (Join-Path $env:INSTALL_DIR 'agent.cjs')"`,
        'if %ERRORLEVEL% NEQ 0 (',
        '  echo [LOI] Khong tai duoc agent.cjs. Kiem tra ket noi Internet hoac chay lai.',
        '  pause',
        '  exit /b 1',
        ')',
      ].join('\r\n')
    : 'echo [3/4] Kiem tra goi agent.cjs da cai san tai %INSTALL_DIR%...'

  const runCmdPsExpr =
    `'powershell.exe -NoProfile -WindowStyle Hidden -Command ' + $q + '$d=Join-Path $env:LOCALAPPDATA ''PhotocopyCounterAgent''; Start-Process -FilePath (Join-Path $d ''node.exe'') -ArgumentList ''--use-system-ca'',''agent.cjs'' -WorkingDirectory $d -WindowStyle Hidden' + $q`

  const registerPsCmd =
    `$q=[char]34; $d=$env:INSTALL_DIR; ` +
    `Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $d 'run-hidden.vbs'), (Join-Path $d 'uninstall.cmd'); ` +
    `$u='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent'; ` +
    `New-Item -Path $u -Force | Out-Null; ` +
    `Set-ItemProperty $u DisplayName 'Photocopy Counter Agent'; ` +
    `Set-ItemProperty $u Publisher 'MFP Counter Services'; ` +
    `Set-ItemProperty $u DisplayVersion '${AGENT_DISPLAY_VERSION}'; ` +
    `Set-ItemProperty $u InstallLocation $d; ` +
    `Set-ItemProperty $u UninstallString ('powershell.exe -NoProfile -ExecutionPolicy Bypass -File ' + $q + (Join-Path $d 'uninstall.ps1') + $q); ` +
    `Set-ItemProperty $u NoModify 1 -Type DWord; ` +
    `Set-ItemProperty $u NoRepair 1 -Type DWord; ` +
    `$r='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; ` +
    `New-Item -Path $r -Force | Out-Null; ` +
    `Set-ItemProperty $r PhotocopyCounterAgent (${runCmdPsExpr})`

  return [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    `title Cai Dat Agent Doc Counter - ${safeCode}`,
    'echo ============================================================',
    `echo   CAI DAT AGENT DOC COUNTER TU DONG (${safeCode}) - v${AGENT_DISPLAY_VERSION}`,
    'echo   Chi doc so Counter may photocopy (Konica / Fujifilm / Epson)',
    'echo   Che do tai khoan thuong (khong can quyen Windows Admin)',
    'echo ============================================================',
    'echo.',
    'set "INSTALL_DIR=%LOCALAPPDATA%\\PhotocopyCounterAgent"',
    'if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"',
    '',
    'echo [0/4] Kiem tra va dung phien ban Agent cu (neu co)...',
    `powershell -NoProfile -Command "${stopOldPs.replace(/"/g, '\\"')}"`,
    'schtasks /Delete /TN "PhotocopyCounterAgent" /F >nul 2>&1',
    'timeout /t 1 /nobreak >nul',
    '',
    'echo [1/4] Dang ghi cau hinh va trinh go bo...',
    `powershell -NoProfile -Command "[IO.File]::WriteAllBytes((Join-Path $env:INSTALL_DIR 'config.json'), [Convert]::FromBase64String('${configBase64}'))"`,
    'if %ERRORLEVEL% NEQ 0 (',
    '  echo [LOI] Khong ghi duoc file config.json vao %INSTALL_DIR%.',
    '  pause',
    '  exit /b 1',
    ')',
    `powershell -NoProfile -Command "[IO.File]::WriteAllBytes((Join-Path $env:INSTALL_DIR 'uninstall.ps1'), [Convert]::FromBase64String('${uninstallBase64}'))"`,
    '',
    'echo [2/4] Kiem tra va tai Node.js 32-bit chinh chu (nodejs.org)...',
    `powershell -NoProfile -Command "${downloadNodePs}"`,
    'if %ERRORLEVEL% NEQ 0 (',
    '  echo [LOI] Khong tai hoac xac thuc duoc node.exe chinh chu. Kiem tra ket noi Internet.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    downloadAgentBlock,
    '',
    'if not exist "%INSTALL_DIR%\\agent.cjs" goto :NO_AGENT',
    'echo [4/4] Dang quet thu may photocopy lan dau va kiem tra ket noi may chu...',
    'pushd "%INSTALL_DIR%"',
    '"%INSTALL_DIR%\\node.exe" --use-system-ca "%INSTALL_DIR%\\agent.cjs" --once',
    'set "ONCE_ERR=%ERRORLEVEL%"',
    'popd',
    'if "%ONCE_ERR%" NEQ "0" goto :ONCE_FAILED',
    'echo Dang dang ky tu dong chay ngam va muc Go bo (Control Panel)...',
    `powershell -NoProfile -Command "${registerPsCmd}"`,
    'powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath (Join-Path $env:INSTALL_DIR \'node.exe\') -ArgumentList \'--use-system-ca\',\'agent.cjs\' -WorkingDirectory $env:INSTALL_DIR -WindowStyle Hidden"',
    'goto :AFTER_AGENT',
    ':ONCE_FAILED',
    'reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "PhotocopyCounterAgent" /f >nul 2>&1',
    'reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent" /f >nul 2>&1',
    'echo.',
    'if "%ONCE_ERR%"=="2" (',
    '  echo [BI CHAN] Cai dat bi dung ^& da tu dong go bo do chinh sach mang/IT khach hang chan ket noi.',
    '  echo Vui long lien he bo phan ky thuat ^(HAST^) de duoc ho tro phuong an khac.',
    ') else (',
    '  echo [LOI] Quet thu lan dau that bai ^(ma loi: %ONCE_ERR%^). Da dung cai dat va KHONG chay ngam.',
    '  echo Vui long kiem tra ket noi mang/may chu hoac thu cai lai.',
    ')',
    'echo.',
    'pause',
    'exit /b %ONCE_ERR%',
    ':NO_AGENT',
    'echo [4/4] Dang dang ky tu dong chay ngam va muc Go bo (Control Panel)...',
    `powershell -NoProfile -Command "${registerPsCmd}"`,
    'echo [LUU Y] Da ghi xong %INSTALL_DIR%\\config.json.',
    'echo Hay chep agent.cjs vao %INSTALL_DIR% roi chay lai file nay.',
    ':AFTER_AGENT',
    '',
    'echo.',
    'echo [DONE] Cai dat thanh cong! Co the dong cua so nay.',
    'echo De go bo bat ky luc nao: mo Control Panel - Uninstall a program - chon "Photocopy Counter Agent".',
    'echo.',
    'pause',
  ].join('\r\n')
}

export function buildOneLinePsCommand(serverUrl: string, downloadToken: string): string {
  const base = serverUrl.replace(/\/+$/, '')
  return `[Net.ServicePointManager]::SecurityProtocol=3072; irm '${base}/api/counter/install/ps?t=${downloadToken}' | iex`
}
