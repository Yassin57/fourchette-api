import type { DatabaseSync } from 'node:sqlite'
import type { Banner } from '../../contract/ticket.ts'
import { reject } from '../rejection.ts'
import type { Rejection } from '../rejection.ts'

export function allergyBanner(allergies: string[], seen: boolean): Banner | null {
  if (allergies.length === 0) return null
  const text = `Allergie : ${allergies.join(', ')}`
  return seen ? { level: 'info', text: `${text} (vu)` } : { level: 'alert', text }
}

export function allergyMark(allergies: string[], contains: string[], traces: string[]): string | null {
  const marks: string[] = []
  for (const allergy of allergies) if (contains.includes(allergy)) marks.push(`Contient ${allergy}`)
  for (const allergy of allergies) if (traces.includes(allergy)) marks.push(`Traces ${allergy}`)
  return marks.length === 0 ? null : marks.join(' · ')
}

export function acknowledge(db: DatabaseSync, ticketId: number, seenText: string | null = null): Rejection | null {
  const ticket = db
    .prepare(
      `SELECT orders.allergies FROM tickets
       JOIN dispatches ON dispatches.number = tickets.dispatch_number
       JOIN orders ON orders.id = dispatches.order_id
       WHERE tickets.id = ?`,
    )
    .get(ticketId) as { allergies: string } | undefined
  if (ticket === undefined) return reject(404, 'Ticket inconnu')
  const alert = allergyBanner(JSON.parse(ticket.allergies) as string[], false)
  if (alert === null) return null
  if (seenText !== null && seenText !== alert.text) return reject(409, 'L’allergie a changé : relire le bandeau')
  db.prepare('UPDATE tickets SET seen = 1 WHERE id = ?').run(ticketId)
  return null
}

export function resetSeen(db: DatabaseSync, orderId: number): void {
  db
    .prepare(
      `UPDATE tickets SET seen = 0
       WHERE status <> 'served' AND dispatch_number IN (SELECT number FROM dispatches WHERE order_id = ?)`,
    )
    .run(orderId)
}
