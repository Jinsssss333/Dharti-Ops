import { zone } from '../../lib/validate.js'
import type { Booking, Calendar, Slot } from './repo.js'
import type { Proposal, RequestPlan } from './schemas.js'

const minute = 60_000
export const localDay = (ms: number) => new Date(ms + 330 * minute).toISOString().slice(0, 10)
export const shiftStart = (day: string) => Date.parse(day + 'T06:00:00+05:30')
const live = (s: Slot) => s.state === 'RESERVED' || s.state === 'ACTIVE'

export function availability(data: Calendar, day: string, now: number) {
  const open = shiftStart(day)
  const close = open + 720 * minute
  const scheduleFrom = Math.max(open, Math.ceil(now / minute) * minute)
  // Match the conservative start-job fallback for unconfigured zone pairs.
  const travel = (from: string, to: string) => data.travel.get(from + ':' + to) ?? 45

  function resource<T extends { id: number; home_zone: string }>(
    item: T,
    operator: boolean,
    reason?: string,
  ) {
    const history = data.slots.filter((s) =>
      operator ? s.operator_id === item.id : s.power_id === item.id || s.implement_id === item.id,
    )
    let last: Slot | undefined
    let next: Slot | undefined
    for (const s of history) {
      if (s.state === 'ACTIVE' && +s.end_at <= now) reason = 'Active job overrun'
      if (+s.start_at >= close) {
        next ??= s
      } else if (!last || s.end_at > last.end_at) last = s
    }
    function arrival(zone: string) {
      const home = travel(item.home_zone, zone)
      const prior = last ? travel(last.zone, zone) : 0
      const homeArrival = !last || +last.end_at < open ? open + home * minute : 0
      const priorArrival = last ? +last.end_at + prior * minute : 0
      return {
        start: Math.max(scheduleFrom, homeArrival, priorArrival),
        minutes: homeArrival >= priorArrival ? home : prior,
        limit: next ? Math.min(close, +next.start_at - travel(zone, next.zone) * minute) : close,
      }
    }
    // The shortest valid job is one minute. Use the same travel bounds for the
    // directory and the planner, even when no booking has been selected yet.
    if (scheduleFrom >= close || (last && +last.end_at >= close)) reason ??= 'No shift time left'
    if (
      !reason &&
      !zone.options.some((destination) => {
        const { start, limit } = arrival(destination)
        return start + minute <= limit
      })
    )
      reason = 'No reachable zone before shift end or next assignment'
    return { ...item, reason, arrival }
  }
  const assets = data.assets.map((a) => resource(a, false, a.condition === 'READY' ? undefined : a.condition))
  const operators = data.operators.map((o) => resource(o, true, o.available ? undefined : 'Unavailable'))
  return { assets, operators, open, close }
}

export function board(data: Calendar, day: string, now: number) {
  const { assets, operators, open } = availability(data, day, now)
  const free_counts: Record<string, number> = { TRACTOR: 0, ROTAVATOR: 0, DRILL: 0, COMBINE: 0, operators: 0 }
  const unavailable_reasons = []
  for (const r of [...assets, ...operators]) {
    if (r.reason) unavailable_reasons.push({ code: r.code, reason: r.reason })
    else free_counts['kind' in r ? r.kind : 'operators']++
  }
  const midnight = open - 360 * minute
  return {
    day,
    queue: data.queue,
    assets: data.assets,
    operators: data.operators,
    free_counts,
    unavailable_reasons,
    reservations: data.slots.filter(
      (s) => live(s) && +s.start_at < midnight + 1440 * minute && +s.end_at > midnight,
    ),
  }
}

export function plan(data: Calendar, input: RequestPlan, now: number) {
  const earliest = Date.parse(input.earliest_at)
  const { assets, operators } = availability(data, localDay(earliest), now)
  const duration = input.minutes * minute
  const proposals: Proposal[] = []
  const waiting: { booking_id: number; reason: string }[] = []
  const used = new Set<number>()
  const drivers = new Set<number>()
  let wave: number | undefined
  let skipped: string | undefined

  function choose(b: Booking, rank: number) {
    const harvest = b.service === 'HARVEST'
    const free = assets.filter((a) => !a.reason && !used.has(a.id))
    const powers = free.filter((a) => a.kind === (harvest ? 'COMBINE' : 'TRACTOR'))
    const tools = harvest ? [null] : free.filter((a) => a.kind === b.service)
    const available = operators.filter((o) => !o.reason && !drivers.has(o.id))
    let best: Proposal | undefined
    let bestTime = Infinity
    for (const power of powers)
      for (const tool of tools)
        for (const driver of available) {
          const legs = [power, driver, ...(tool ? [tool] : [])].map((r) => r.arrival(b.zone))
          const start = Math.max(earliest, +b.window_start_at, ...legs.map((l) => l.start))
          const time = wave ?? start
          const travel = Math.max(...legs.map((l) => l.minutes))
          if (
            time < start ||
            time > bestTime || (time === bestTime && travel >= (best?.travel_min ?? Infinity)) ||
            time + duration > Math.min(+b.window_end_at, ...legs.map((l) => l.limit))
          )
            continue
          bestTime = time
          best = {
            booking_id: b.id,
            power_id: power.id,
            implement_id: tool?.id ?? null,
            operator_id: driver.id,
            start_at: new Date(time).toISOString(),
            end_at: new Date(time + duration).toISOString(),
            travel_min: travel,
            allocation_reason: `FIFO #${rank} · ${power.code}${tool ? ' + ' + tool.code : ''} · ${driver.code} · ${travel} min travel`,
          }
        }
    return best
  }

  const selected = new Set(input.booking_ids)
  for (const [index, b] of data.queue.entries()) {
    if (!selected.size) break
    const wanted = selected.delete(b.id)
    if (!wanted && (input.override_actor || skipped)) continue
    const p = choose(b, index + 1)
    if (!wanted) {
      if (p) skipped = b.ticket
      continue
    }
    if (!p || skipped) {
      waiting.push({
        booking_id: b.id,
        reason: skipped
          ? 'Earlier eligible ticket ' + skipped + ' requires an override'
          : 'No distinct crew fits this wave, travel and shift within the requested window.',
      })
      continue
    }
    proposals.push(p)
    wave = Date.parse(p.start_at)
    used.add(p.power_id)
    if (p.implement_id) used.add(p.implement_id)
    drivers.add(p.operator_id)
  }
  for (const booking_id of selected)
    waiting.push({ booking_id, reason: 'Booking is no longer in the queue.' })
  return { proposals, waiting }
}
