import type { DatabaseSync } from 'node:sqlite'
import type { TicketStatus } from '../../contract/ticket.ts'
import { reject } from '../rejection.ts'
import type { Rejection } from '../rejection.ts'

type SentLineRow = { station: 'kitchen' | 'bar'; status: TicketStatus | null }

export function rejectIfStarted(db: DatabaseSync, lineId: number): Rejection | null {
  const line = db
    .prepare(
      `SELECT categories.station, tickets.status
       FROM lines
       JOIN dishes ON dishes.id = lines.dish_id
       JOIN categories ON categories.name = dishes.category
       LEFT JOIN tickets ON tickets.dispatch_number = lines.dispatch
       WHERE lines.id = ? AND lines.dispatch IS NOT NULL`,
    )
    .get(lineId) as SentLineRow | undefined
  if (line === undefined || line.station === 'bar') return null
  if (line.status === null || line.status === 'todo') return null
  return reject(409, 'Déjà lancé en cuisine')
}

export function changeMark(cancelled: boolean, modified: boolean): string | null {
  if (cancelled) return 'Annulé'
  return modified ? 'Modifié' : null
}
