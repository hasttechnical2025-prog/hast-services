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
    const safeCode = String(agent.ma_khach_hang || 'SITE').replace(/[^A-Za-z0-9_-]/g, '')

    const downloadBinaryBlock = hasBinaryRelease
      ? [
          'echo [2/3] Dang tai PhotocopyAgent.exe tu may chu bao mat...',
          `powershell -NoProfile -Command "Invoke-WebRequest -Uri '${serverUrl}/api/counter/agent/binary' -Headers @{'x-agent-key'='${rawKey}'} -OutFile '%INSTALL_DIR%\\PhotocopyAgent.exe'"`,
          'if %ERRORLEVEL% NEQ 0 (',
          '  echo [LOI] Khong tai duoc PhotocopyAgent.exe. Kiem tra ket noi Internet hoac chay lai.',
          '  pause',
          '  exit /b 1',
          ')',
        ].join('\r\n')
      : 'echo [2/3] Kiem tra goi Agent da cai san tai C:\\PhotocopyCounterAgent...'

    const script = [
      '@echo off',
      'chcp 65001 >nul',
      'setlocal',
      `title Cai Dat Agent Doc Counter - ${safeCode}`,
      'echo ============================================================',
      `echo   CAI DAT AGENT DOC COUNTER TU DONG (${safeCode})`,
      'echo   Chi doc so Counter may photocopy (Konica / Fujifilm / Epson)',
      'echo ============================================================',
      'echo.',
      'set "INSTALL_DIR=C:\\PhotocopyCounterAgent"',
      'if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"',
      '',
      'echo [1/3] Dang ghi cau hinh cho diem khach hang...',
      `powershell -NoProfile -Command "[IO.File]::WriteAllBytes('%INSTALL_DIR%\\config.json', [Convert]::FromBase64String('${configBase64}'))"`,
      'if %ERRORLEVEL% NEQ 0 (',
      '  echo [LOI] Khong ghi duoc file config.json vao C:\\PhotocopyCounterAgent.',
      '  pause',
      '  exit /b 1',
      ')',
      '',
      downloadBinaryBlock,
      '',
      'echo [3/3] Dang dang ky tu dong chay ngam cung Windows...',
      'set "VBS=%INSTALL_DIR%\\run-hidden.vbs"',
      'if exist "%INSTALL_DIR%\\PhotocopyAgent.exe" (',
      '  echo Set WshShell = CreateObject("WScript.Shell") > "%VBS%"',
      '  echo WshShell.CurrentDirectory = "C:\\PhotocopyCounterAgent" >> "%VBS%"',
      '  echo WshShell.Run "C:\\PhotocopyCounterAgent\\PhotocopyAgent.exe", 0, False >> "%VBS%"',
      '  schtasks /Create /TN "PhotocopyCounterAgent" /TR "wscript.exe \\"%VBS%\\"" /SC ONLOGON /F >nul 2>&1',
      '  echo Dang quet thu may photocopy lan dau...',
      '  "%INSTALL_DIR%\\PhotocopyAgent.exe" --once',
      '  wscript.exe "%VBS%"',
      ') else (',
      '  echo [LUU Y] Da ghi xong C:\\PhotocopyCounterAgent\\config.json.',
      '  echo Hay chep PhotocopyAgent.exe (hoac bo agent) vao C:\\PhotocopyCounterAgent roi chay lai file nay.',
      ')',
      '',
      'echo.',
      'echo [DONE] Cai dat thanh cong! Co the dong cua so nay.',
      'echo De go bo bat ky luc nao: xoa thu muc C:\\PhotocopyCounterAgent va chay:',
      'echo   schtasks /Delete /TN "PhotocopyCounterAgent" /F',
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
