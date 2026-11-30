// Pickup time slots during store hours (9:00 AM – 6:00 PM, every 30 minutes)
export const PICKUP_SLOTS = Array.from({ length: 19 }, (_, i) => {
  const m = 9 * 60 + i * 30
  const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  return { value: v, label: fmtTime(v) }
})

// "14:00:00" -> "2:00 PM"
export function fmtTime(t) {
  if (!t) return ''
  const [h, m] = String(t).split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
