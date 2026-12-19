"use client"
import { useEffect, useRef } from 'react'
import { supabase } from '@/lib/supabase'

// Hub ghép kênh theo topic (ref-counted):
// Trong @supabase/realtime-js, supabase.channel(topic) TRẢ LẠI CÙNG 1 instance nếu topic
// đã mở trong tab. Trước đây nhiều hook cùng gọi supabase.channel('soct_jobs') rồi khi 1
// màn con unmount gọi supabase.removeChannel(ch) -> VÔ TÌNH NGẮT KÊNH CHUNG của cả
// SharedDataProvider / AlertsProvider / BadgeProvider!
// Hub này giữ đúng 1 RealtimeChannel/topic, fan-out sự kiện tới mọi listener đang hoạt động,
// và CHỈ removeChannel khi listener cuối cùng rút khỏi topic.
type HubListener = {
  event: string
  onEvent: () => void
  onReconnect: () => void
}

type TopicHub = {
  channel: ReturnType<typeof supabase.channel>
  listeners: Set<HubListener>
  boundEvents: Set<string>
  isUp: boolean
  subscribedOnce: boolean
}

const topicHubs = new Map<string, TopicHub>()

function acquireTopic(topic: string, listener: HubListener): TopicHub {
  let hub = topicHubs.get(topic)
  const isNew = !hub
  if (!hub) {
    hub = {
      channel: supabase.channel(topic),
      listeners: new Set(),
      boundEvents: new Set(),
      isUp: false,
      subscribedOnce: false,
    }
    topicHubs.set(topic, hub)
  }

  // Đăng ký .on('broadcast') TRƯỚC khi subscribe() lần đầu để join payload đầy đủ.
  if (!hub.boundEvents.has(listener.event)) {
    hub.boundEvents.add(listener.event)
    const ref = hub
    const evt = listener.event
    hub.channel.on('broadcast', { event: evt }, () => {
      for (const l of ref.listeners) {
        if (l.event === evt) l.onEvent()
      }
    })
  }

  hub.listeners.add(listener)

  if (isNew) {
    const ref = hub
    hub.channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        ref.isUp = true
        if (ref.subscribedOnce) {
          for (const l of ref.listeners) l.onReconnect()
        }
        ref.subscribedOnce = true
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        ref.isUp = false
      }
    })
  }

  return hub
}

function releaseTopic(topic: string, listener: HubListener) {
  const hub = topicHubs.get(topic)
  if (!hub) return
  hub.listeners.delete(listener)
  if (hub.listeners.size === 0) {
    topicHubs.delete(topic)
    supabase.removeChannel(hub.channel)
  }
}

// Realtime "tự lành" cho các danh sách dùng Supabase Broadcast.
// Broadcast là fire-and-forget (KHÔNG phát lại): nếu WebSocket rớt đúng lúc server bắn tín
// hiệu, client mất tín hiệu và bị stale cho tới khi F5 (hay gặp trên tab nền / máy idle /
// mạng chợp chờn). Hook này bù bằng các mồi refetch:
//  1) nhận broadcast (tức thì <1s, gom debounce 600ms);
//  2) tab được focus lại (visibilitychange -> visible) nếu tab đã ẩn >= focusCooldownMs HOẶC
//     kênh WS không ở trạng thái SUBSCRIBED (tránh bão refetch khi Alt+Tab ngắn <45s);
//  3) mạng trở lại (sự kiện 'online');
//  4) kênh SUBSCRIBED lại sau khi nối lại (bỏ qua lần đầu vì component đã tự fetch lúc mount);
//  5) POLL DỰ PHÒNG (tùy chọn `pollMs`): chỉ chạy khi tab hiển thị & còn mạng.
export function useRealtimeRefetch(
  topics: string | string[],
  event: string,
  refetch: () => void,
  enabled: boolean = true,
  pollMs: number = 0,
  pollFn?: () => void,
  focusCooldownMs: number = 45_000,
) {
  // Luôn gọi bản refetch MỚI NHẤT mà không cần re-subscribe kênh.
  const fnRef = useRef(refetch)
  const pollRef = useRef(pollFn || refetch)
  useEffect(() => {
    fnRef.current = refetch
    pollRef.current = pollFn || refetch
  })

  const key = (Array.isArray(topics) ? topics : [topics]).join('|')

  useEffect(() => {
    if (!enabled) return
    const list = key.split('|').filter(Boolean)
    if (list.length === 0) return

    // GỘP (debounce ~600ms) các tín hiệu dồn dập thành 1 refetch -> giảm egress Supabase Free.
    let debTimer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      if (debTimer) clearTimeout(debTimer)
      debTimer = setTimeout(() => { try { fnRef.current() } catch { /* refetch tự nuốt lỗi */ } }, 600)
    }
    const runPoll = () => { try { pollRef.current() } catch { /* refetch tự nuốt lỗi */ } }

    const listener: HubListener = { event, onEvent: run, onReconnect: run }
    const hubs = list.map(topic => acquireTopic(topic, listener))

    let hiddenAt = 0
    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      if (document.visibilityState === 'visible') {
        const awayMs = hiddenAt > 0 ? Date.now() - hiddenAt : Infinity
        hiddenAt = 0
        const allUp = hubs.every(h => h.isUp)
        if (!allUp || focusCooldownMs <= 0 || awayMs >= focusCooldownMs) {
          run()
        }
      }
    }
    const onOnline = () => run()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)

    // Poll dự phòng: chỉ gọi khi tab hiển thị & còn mạng (tránh đánh thức tab nền / gọi offline).
    let timer: ReturnType<typeof setInterval> | undefined
    if (pollMs > 0) {
      timer = setInterval(() => {
        if (document.visibilityState !== 'visible') return
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return
        runPoll()
      }, pollMs)
    }

    return () => {
      list.forEach(topic => releaseTopic(topic, listener))
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      if (timer) clearInterval(timer)
      if (debTimer) clearTimeout(debTimer)
    }
  }, [key, event, enabled, pollMs, focusCooldownMs])
}
