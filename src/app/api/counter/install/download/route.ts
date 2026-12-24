import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey } from '@/lib/counter-reader'
import {
  getCounterServerUrl,
  isGithubBinaryConfigured,
  openInstallSecret,
} from '@/lib/counter-reader-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/counter/install/download
 * Atomically consumes the 1-time 5-min download token (never accepts GET query secrets!)
 * and returns a 1-click Windows installer (.cmd) pre-filled with the customer's exact Agent Key
 * and canonical Server URL. When GitHub Private Release is configured, the script fetches a fresh
 * 60s binary download via /api/counter/agent/binary authenticated by the customer's Agent Key
 * (never expiring while KTV clicks through SmartScreen!).
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      token?: string
      sealedKey?: string
    }
    const token = String(body.token || '').trim()
    const sealedKey = String(body.sealedKey || '').trim()

    if (!token || !sealedKey) {
      return new NextResponse('Link tải không hợp lệ hoặc đã hết hạn.', { status: 400 })
    }

    const rawKey = openInstallSecret(sealedKey)
    if (!rawKey) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', { status: 403 })
    }

    const nowIso = new Date().toISOString()

    // Atomic 1-time burn: prevents concurrent double-downloads
    const { data: row, error: burnErr } = await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({ download_used_at: nowIso })
      .eq('download_token', token)
      .is('download_used_at', null)
      .gt('download_expires_at', nowIso)
      .select('id, agent_id')
      .maybeSingle()

    if (burnErr) throw burnErr
    if (!row || !row.agent_id) {
      return new NextResponse('Link tải 1 lần đã được sử dụng hoặc đã hết hạn (5 phút).', { status: 410 })
    }

    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, agent_key_hash, schedule_json, status')
      .eq('id', row.agent_id)
      .neq('status', 'revoked')
      .single()

    if (!agent || agent.agent_key_hash !== hashAgentKey(rawKey)) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', { status: 403 })
    }

    const serverUrl = getCounterServerUrl()
    const hasBinaryRelease = isGithubBinaryConfigured()

    const configJson = JSON.stringify(
      {
        customerCode: agent.ma_khach_hang,
        customerName: agent.ten_diem,
        serverUrl,
        agentKey: rawKey,
        schedule: agent.schedule_json,
        community: 'public',
        onlySupportedBrands: true,
        autoDetectLan: true,
        targets: [],
      },
      null,
      2
    )

    const configBase64 = Buffer.from(configJson, 'utf8').toString('base64')
    const vbsContent =
      [
        'Set WshShell = CreateObject("WScript.Shell")',
        'Dim appDir',
        'appDir = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\PhotocopyCounterAgent"',
        'WshShell.CurrentDirectory = appDir',
        'WshShell.Run """" & appDir & "\\PhotocopyAgent.exe""", 0, False',
      ].join('\r\n') + '\r\n'
    const vbsBase64 = Buffer.from(vbsContent, 'ascii').toString('base64')
    const uninstallContent =
      [
        '@echo off',
        'title Go bo Photocopy Counter Agent',
        'echo ============================================================',
        'echo   DANG GO BO PHOTOCOPY COUNTER AGENT...',
        'echo ============================================================',
        'taskkill /F /IM PhotocopyAgent.exe >nul 2>&1',
        'reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "PhotocopyCounterAgent" /f >nul 2>&1',
        'schtasks /Delete /TN "PhotocopyCounterAgent" /F >nul 2>&1',
        'reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent" /f >nul 2>&1',
        'echo.',
        'echo [DONE] Da go bo hoan toan Photocopy Counter Agent!',
        'echo.',
        'start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep 2; Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $env:LOCALAPPDATA \'PhotocopyCounterAgent\'), \'C:\\PhotocopyCounterAgent\'"',
        'pause',
      ].join('\r\n') + '\r\n'
    const uninstallBase64 = Buffer.from(uninstallContent, 'ascii').toString('base64')
    const safeCode = String(agent.ma_khach_hang || 'SITE').replace(/[^A-Za-z0-9_-]/g, '')

    const downloadBinaryBlock = hasBinaryRelease
      ? [
          'echo [2/3] Dang tai PhotocopyAgent.exe tu may chu bao mat...',
          `powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${serverUrl}/api/counter/agent/binary' -Headers @{'x-agent-key'='${rawKey}'} -OutFile (Join-Path $env:INSTALL_DIR 'PhotocopyAgent.exe')"`,
          'if %ERRORLEVEL% NEQ 0 (',
          '  echo [LOI] Khong tai duoc PhotocopyAgent.exe. Kiem tra ket noi Internet hoac chay lai.',
          '  pause',
          '  exit /b 1',
          ')',
        ].join('\r\n')
      : 'echo [2/3] Kiem tra goi Agent da cai san tai %INSTALL_DIR%...'

    const registerPsCmd =
      `$q=[char]34; $d=$env:INSTALL_DIR; ` +
      `$u='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PhotocopyCounterAgent'; ` +
      `New-Item -Path $u -Force | Out-Null; ` +
      `Set-ItemProperty $u DisplayName 'Photocopy Counter Agent'; ` +
      `Set-ItemProperty $u Publisher 'MFP Counter Services'; ` +
      `Set-ItemProperty $u DisplayVersion '2.0.1'; ` +
      `Set-ItemProperty $u InstallLocation $d; ` +
      `Set-ItemProperty $u UninstallString ('cmd.exe /c ' + $q + $q + (Join-Path $d 'uninstall.cmd') + $q + $q); ` +
      `Set-ItemProperty $u NoModify 1 -Type DWord; ` +
      `Set-ItemProperty $u NoRepair 1 -Type DWord; ` +
      `$r='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; ` +
      `New-Item -Path $r -Force | Out-Null; ` +
      `Set-ItemProperty $r PhotocopyCounterAgent ('wscript.exe ' + $q + (Join-Path $d 'run-hidden.vbs') + $q)`

    const script = [
      '@echo off',
      'chcp 65001 >nul',
      'setlocal',
      `title Cai Dat Agent Doc Counter - ${safeCode}`,
      'echo ============================================================',
      `echo   CAI DAT AGENT DOC COUNTER TU DONG (${safeCode})`,
      'echo   Chi doc so Counter may photocopy (Konica / Fujifilm / Epson)',
      'echo   Che do tai khoan thuong (khong can quyen Windows Admin)',
      'echo ============================================================',
      'echo.',
      'set "INSTALL_DIR=%LOCALAPPDATA%\\PhotocopyCounterAgent"',
      'if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"',
      '',
      'echo [0/3] Kiem tra va dung phien ban Agent cu (neu co)...',
      'taskkill /F /IM PhotocopyAgent.exe >nul 2>&1',
      'schtasks /Delete /TN "PhotocopyCounterAgent" /F >nul 2>&1',
      'timeout /t 1 /nobreak >nul',
      '',
      'echo [1/3] Dang ghi cau hinh cho diem khach hang...',
      `powershell -NoProfile -Command "[IO.File]::WriteAllBytes((Join-Path $env:INSTALL_DIR 'config.json'), [Convert]::FromBase64String('${configBase64}'))"`,
      'if %ERRORLEVEL% NEQ 0 (',
      '  echo [LOI] Khong ghi duoc file config.json vao %INSTALL_DIR%.',
      '  pause',
      '  exit /b 1',
      ')',
      '',
      downloadBinaryBlock,
      '',
      'echo [3/3] Dang dang ky tu dong chay ngam va muc Go bo (Control Panel)...',
      'set "VBS=%INSTALL_DIR%\\run-hidden.vbs"',
      `powershell -NoProfile -Command "[IO.File]::WriteAllBytes((Join-Path $env:INSTALL_DIR 'uninstall.cmd'), [Convert]::FromBase64String('${uninstallBase64}'))"`,
      `powershell -NoProfile -Command "[IO.File]::WriteAllBytes((Join-Path $env:INSTALL_DIR 'run-hidden.vbs'), [Convert]::FromBase64String('${vbsBase64}'))"`,
      `powershell -NoProfile -Command "${registerPsCmd}"`,
      'if not exist "%INSTALL_DIR%\\PhotocopyAgent.exe" goto :NO_EXE',
      'echo Dang quet thu may photocopy lan dau...',
      '"%INSTALL_DIR%\\PhotocopyAgent.exe" --once',
      'wscript.exe "%VBS%"',
      'goto :AFTER_EXE',
      ':NO_EXE',
      'echo [LUU Y] Da ghi xong %INSTALL_DIR%\\config.json.',
      'echo Hay chep PhotocopyAgent.exe vao %INSTALL_DIR% roi chay lai file nay.',
      ':AFTER_EXE',
      '',
      'echo.',
      'echo [DONE] Cai dat thanh cong! Co the dong cua so nay.',
      'echo De go bo bat ky luc nao: mo Control Panel - Uninstall a program - chon "Photocopy Counter Agent".',
      'echo.',
      'pause',
    ].join('\r\n')

    return new NextResponse(script, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="CaiDat-Counter-${safeCode}.cmd"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tạo bộ cài', { status: 500 })
  }
}
