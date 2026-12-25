export default function CounterPrinterDetailLoading() {
  return (
    <div className="space-y-2 animate-pulse">
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
        <div className="h-5 w-64 rounded bg-slate-200" />
        <div className="h-3.5 w-96 max-w-full rounded bg-slate-100" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white rounded-xl border border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 overflow-hidden">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="p-3.5 space-y-2">
            <div className="h-3 w-24 rounded bg-slate-100" />
            <div className="h-6 w-20 rounded bg-slate-200" />
            <div className="h-3 w-32 rounded bg-slate-100" />
          </div>
        ))}
      </div>
      <div className="bg-white rounded-xl border border-slate-200 p-4 h-36" />
      <div className="bg-white rounded-xl border border-slate-200 p-4 h-48" />
    </div>
  )
}
