'use client'

import { useState, useRef, useEffect } from 'react'
import {
  Database,
  Download,
  RotateCcw,
  Clock,
  HardDrive,
  ShieldAlert,
  Copy,
  Check,
  Terminal,
  FlaskConical,
  type LucideIcon,
} from 'lucide-react'

// Hướng dẫn Sao lưu / Khôi phục CSDL (tĩnh, chỉ-đọc) — đồng bộ với scripts/BACKUP-README.md.
// Dùng String.raw để giữ nguyên dấu \ trong đường dẫn Windows & lệnh schtasks.
const APP = String.raw`D:\Claude Code\App So Cong tac`
const CMD = {
  checkVer: String.raw`& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --version`,
  conn: String.raw`postgresql://postgres.gdlsyktofnvmzajocfcs:[MẬT-KHẨU]@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres`,
  run: String.raw`powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Claude Code\App So Cong tac\scripts\backup-db.ps1"`,
  schedule: String.raw`schtasks /Create /TN "HAST Backup DB" /SC WEEKLY /D SUN /ST 20:00 /F /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"D:\Claude Code\App So Cong tac\scripts\backup-db.ps1\""`,
  runNow: String.raw`schtasks /Run /TN "HAST Backup DB"`,
  delSchedule: String.raw`schtasks /Delete /TN "HAST Backup DB" /F`,
  restore: String.raw`& "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" --dbname="postgresql://postgres.<REF-TEST>:[MẬT-KHẨU]@<host-test>:5432/postgres" --clean --if-exists --no-owner --no-privileges "D:\Claude Code\App So Cong tac\backups\soct_YYYYMMDD_HHmm.dump"`,
  stagingStart: String.raw`scripts\staging-local.ps1`,
  stagingMig: String.raw`scripts\staging-local.ps1 -Migration migrations\supabase_migration_121_bao_hanh_rls.sql`,
  stagingStop: String.raw`scripts\staging-local.ps1 -Stop`,
}

const SECRET_GROUPS: ReadonlyArray<{ label: string; keys: string }> = [
  {
    label: 'Lõi & phiên',
    keys: 'SESSION_SECRET, SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, CRON_SECRET, WEBHOOK_SECRET',
  },
  {
    label: 'Telegram & AI',
    keys: 'TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, TELEGRAM_GROUP_CHAT_ID, GEMINI_API_KEY',
  },
  {
    label: 'Web Push (VAPID)',
    keys: 'NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT',
  },
  {
    label: 'Google Sheets & Chấm công',
    keys: 'GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY, CHAMCONG_SUPABASE_URL, CHAMCONG_SERVICE_ROLE_KEY, CHAMCONG_SYNC_URL, CHAMCONG_SYNC_SECRET',
  },
]

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="relative group">
      <pre className="bg-slate-900 text-slate-100 rounded-lg p-3 pr-11 text-[12px] leading-relaxed overflow-x-auto font-mono whitespace-pre-wrap break-all">
        {code}
      </pre>
      <button
        type="button"
        onClick={copy}
        title="Copy lệnh"
        aria-label="Copy lệnh"
        className={`absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center rounded-md border transition ${
          copied
            ? 'bg-emerald-500 border-emerald-400 text-white'
            : 'bg-slate-700/80 border-slate-600 text-slate-200 hover:bg-slate-600'
        }`}
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  )
}

function Section({
  icon: Icon,
  title,
  tone = 'blue',
  children,
}: {
  icon: LucideIcon
  title: string
  tone?: 'blue' | 'emerald' | 'amber' | 'violet' | 'indigo'
  children: React.ReactNode
}) {
  const tones: Record<string, string> = {
    blue: 'text-blue-600 bg-blue-50',
    emerald: 'text-emerald-600 bg-emerald-50',
    amber: 'text-amber-600 bg-amber-50',
    violet: 'text-violet-600 bg-violet-50',
    indigo: 'text-indigo-600 bg-indigo-50',
  }
  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
      <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800">
        <span className={`inline-flex items-center justify-center w-8 h-8 rounded-lg ${tones[tone]}`}>
          <Icon className="w-4 h-4" />
        </span>
        {title}
      </h3>
      <div className="space-y-3 text-sm text-slate-600 leading-relaxed">{children}</div>
    </section>
  )
}

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="shrink-0 w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold inline-flex items-center justify-center mt-0.5">
        {n}
      </span>
      <div className="space-y-2 flex-1 min-w-0">
        <p className="font-semibold text-slate-700">{title}</p>
        {children}
      </div>
    </div>
  )
}

export function BackupGuideTool() {
  return (
    <div className="max-w-4xl mx-auto space-y-4">
      {/* Giới thiệu */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-800 mb-1">
          <Database className="w-5 h-5 text-blue-600" /> Sao lưu &amp; Khôi phục CSDL
        </h2>
        <p className="text-sm text-slate-500 leading-relaxed">
          App dùng Supabase gói <b>Free</b> (backup máy chủ hạn chế) nên ta <b>tự sao lưu về PC</b> bằng{' '}
          <code className="font-mono text-blue-700">pg_dump -Fc -n public</code>. App{' '}
          <b>không dùng Supabase Storage</b> → toàn bộ ~59 bảng <code className="font-mono text-slate-700">soct_*</code>{' '}
          nằm trọn trong schema <code className="font-mono text-slate-700">public</code> của Postgres. Backup lưu ở{' '}
          <code className="font-mono text-slate-700">{APP}\backups\</code> (đã gitignore). Tài liệu chi tiết:{' '}
          <code className="font-mono text-slate-700">scripts\BACKUP-README.md</code>.
        </p>
      </div>

      {/* Thiết lập lần đầu */}
      <Section icon={Download} title="Thiết lập lần đầu (chỉ làm 1 lần)" tone="blue">
        <Step n={1} title="Cài PostgreSQL client (pg_dump / pg_restore)">
          <p>
            Tải <b>PostgreSQL 17 trở lên (khuyên dùng bản 18)</b> cho Windows tại{' '}
            <span className="font-mono text-blue-700">postgresql.org/download/windows</span>. Khi cài chỉ cần tick{' '}
            <b>“Command Line Tools”</b> (có thể bỏ “PostgreSQL Server” để khỏi bị hỏi Port/mật khẩu). Script tự dò bản
            mới nhất trong <span className="font-mono">C:\Program Files\PostgreSQL\…\bin</span> nên không cần thêm PATH.
          </p>
          <p className="text-xs text-slate-400">Kiểm tra (đổi 18 thành phiên bản đã cài nếu khác):</p>
          <CodeBlock code={CMD.checkVer} />
          <p className="text-xs text-slate-400">
            Client phải ≥ server (Supabase PG 15/17) — bản 17 hoặc 18 đều đạt.
          </p>
        </Step>
        <Step n={2} title="Tạo file chuỗi kết nối scripts\.backup-conn">
          <p>
            Supabase Dashboard → nút <b>Connect</b> → <b>Connection string</b> → kiểu <b>Session pooler</b> (cổng 5432,
            hỗ trợ IPv4 — đừng dùng Transaction pooler 6543) → copy URI. Dán <b>đúng 1 dòng</b> vào file{' '}
            <span className="font-mono">scripts\.backup-conn</span> (đã gitignore), thay{' '}
            <span className="font-mono">[MẬT-KHẨU]</span> bằng Database password:
          </p>
          <CodeBlock code={CMD.conn} />
          <p className="text-xs text-slate-400">
            Quên mật khẩu? Project Settings → Database → Reset database password (KHÔNG ảnh hưởng app vì app dùng
            service-role key, không dùng mật khẩu Postgres).
          </p>
        </Step>
        <Step n={3} title="Chạy thử">
          <CodeBlock code={CMD.run} />
          <p className="text-xs text-slate-400">
            Script ghi ra file tạm <span className="font-mono">.tmp</span>, kiểm tra dung lượng &gt; 0 rồi mới đổi tên
            thành <span className="font-mono text-emerald-600">soct_YYYYMMDD_HHmm.dump</span> (tránh lưu file lỗi 0
            byte).
          </p>
        </Step>
        <Step n={4} title="Đặt lịch tự động HÀNG TUẦN (PowerShell quyền Admin)">
          <p>Chủ nhật 20:00 (đổi tùy ý):</p>
          <CodeBlock code={CMD.schedule} />
        </Step>
      </Section>

      {/* Backup định kỳ */}
      <Section icon={Clock} title="Sao lưu định kỳ & chạy tay" tone="emerald">
        <p>
          Sau khi đặt lịch, backup <b>tự chạy hàng tuần</b>, file đổ về{' '}
          <span className="font-mono text-slate-700">{APP}\backups\</span>. Xoay vòng tự động: giữ{' '}
          <b>8 bản gần nhất</b> + <b>1 bản/tháng cho 6 tháng</b>, bản cũ hơn tự xóa.
        </p>
        <p className="font-semibold text-slate-700">Muốn backup ngay lúc nào (vd trước khi chạy migration lớn):</p>
        <CodeBlock code={CMD.run} />
        <p className="font-semibold text-slate-700 pt-1">Lệnh tiện ích cho lịch:</p>
        <p className="text-xs text-slate-400">Chạy lịch ngay bây giờ:</p>
        <CodeBlock code={CMD.runNow} />
        <p className="text-xs text-slate-400">Gỡ lịch:</p>
        <CodeBlock code={CMD.delSchedule} />
        <p className="text-xs text-amber-600">
          ⚠ PC phải đang bật vào giờ hẹn. Hay tắt máy thì chọn giờ chắc chắn mở, hoặc trong Task Scheduler tick “Run
          task as soon as possible after a scheduled start is missed”.
        </p>
      </Section>

      {/* Restore */}
      <Section icon={RotateCcw} title="Khôi phục (restore)" tone="violet">
        <p>
          Khôi phục vào <b>1 project Supabase TEST</b> (hoặc Postgres local) —{' '}
          <b className="text-rose-600">đừng restore đè lên DB đang chạy</b> trừ khi thực sự cần. Vì file dump chỉ chứa
          schema <span className="font-mono">public</span> (<span className="font-mono">-n public</span>), lệnh nạp sẽ
          sạch và không vướng phân quyền schema nội bộ Supabase. Thay{' '}
          <span className="font-mono">&lt;REF-TEST&gt;</span>, <span className="font-mono">&lt;host-test&gt;</span>,{' '}
          <span className="font-mono">[MẬT-KHẨU]</span> và tên file <span className="font-mono">.dump</span> (đổi{' '}
          <span className="font-mono">18</span> nếu cài bản 17):
        </p>
        <CodeBlock code={CMD.restore} />
        <p className="text-xs text-slate-400">
          <span className="font-mono">--clean --if-exists</span> xóa đối tượng cũ trước khi nạp;{' '}
          <span className="font-mono">--no-owner --no-privileges</span> bỏ phân quyền của bản gốc.
        </p>
      </Section>

      {/* Staging local */}
      <Section icon={FlaskConical} title="Staging local — thử migration trên PC (Docker)" tone="indigo">
        <p>
          Muốn kiểm tra migration hoặc thử khôi phục mà không tốn slot Supabase cloud? Chạy{' '}
          <span className="font-mono">scripts\staging-local.ps1</span> (cần Docker Desktop + Supabase CLI + pg_dump):
        </p>
        <p className="text-xs text-slate-400">Khởi động stack local &amp; nạp schema prod (không dữ liệu):</p>
        <CodeBlock code={CMD.stagingStart} />
        <p className="text-xs text-slate-400">Chạy thử một file migration trên local trước khi chạy lên prod:</p>
        <CodeBlock code={CMD.stagingMig} />
        <p className="text-xs text-slate-400">Tắt stack để giải phóng RAM/Docker:</p>
        <CodeBlock code={CMD.stagingStop} />
      </Section>

      {/* Nhắc quan trọng */}
      <Section icon={ShieldAlert} title="Phải nhớ" tone="amber">
        <ul className="space-y-3 list-none">
          <li className="flex gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <div>
                <b>Secrets ở Vercel KHÔNG nằm trong dump.</b> Tự lưu riêng vào trình quản lý mật khẩu:
              </div>
              <div className="space-y-1 rounded-lg bg-amber-50/60 border border-amber-200/80 p-2.5 text-xs">
                {SECRET_GROUPS.map((g) => (
                  <div key={g.label}>
                    <span className="font-semibold text-slate-700">{g.label}:</span>{' '}
                    <span className="font-mono text-slate-600 break-all">{g.keys}</span>
                  </div>
                ))}
              </div>
            </div>
          </li>
          <li className="flex gap-2">
            <HardDrive className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              <b>Quy tắc 3-2-1:</b> <span className="font-mono">backups\</span> chỉ nằm trên 1 ổ → hỏng ổ là mất. Copy
              định kỳ sang <b>Google Drive</b> / ổ cứng ngoài, hoặc trỏ Google Drive for Desktop đồng bộ thư mục này.
            </span>
          </li>
          <li className="flex gap-2">
            <Terminal className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              <b>Test khôi phục 1–2 lần/quý</b> vào project test hoặc staging local —{' '}
              <i>backup chưa test coi như chưa có</i>. Và kiểm tra file mới sinh ra hàng tuần (kích thước &gt; 0).
            </span>
          </li>
        </ul>
      </Section>

      <p className="text-center text-xs text-slate-400 pb-2">
        Project ref Supabase: <span className="font-mono">gdlsyktofnvmzajocfcs</span> · region Sydney (ap-southeast-2)
      </p>
    </div>
  )
}
