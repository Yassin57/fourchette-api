import type { DatabaseSync } from 'node:sqlite'
import type { Line, Ticket, TicketStatus } from '../../contract/ticket.ts'
import { reject } from '../rejection.ts'
import type { Rejection } from '../rejection.ts'
import { allergyBanner, allergyMark } from './allergy.ts'
import { changeMark } from './cancellation.ts'

type TicketRow = {
  id: number
  dispatch_number: number
  table_number: number
  status: TicketStatus
  seen: number
  allergies: string
}

type LineRow = {
  id: number
  dish: string
  quantity: number
  note: string | null
  cancelled: number
  modified: number
  contains: string
  traces: string
}

const TICKET_SELECT = `
  SELECT tickets.id, tickets.dispatch_number, orders.table_number, tickets.status, tickets.seen, orders.allergies
  FROM tickets
  JOIN dispatches ON dispatches.number = tickets.dispatch_number
  JOIN orders ON orders.id = dispatches.order_id`

export function nextStatus(status: TicketStatus): TicketStatus | null {
  if (status === 'todo') return 'in-progress'
  if (status === 'in-progress') return 'ready'
  if (status === 'ready') return 'served'
  return null
}

function mark(line: LineRow, allergies: string[]): string | null {
  if (line.cancelled === 1) return changeMark(true, false)
  const marks = [
    changeMark(false, line.modified === 1),
    allergyMark(allergies, JSON.parse(line.contains) as string[], JSON.parse(line.traces) as string[]),
  ].filter((text) => text !== null)
  return marks.length === 0 ? null : marks.join(' · ')
}

function ticketLines(db: DatabaseSync, dispatchNumber: number, allergies: string[] = []): Line[] {
  const lines = db
    .prepare(
      `SELECT lines.id, dishes.name AS dish, lines.quantity, lines.note, lines.cancelled, lines.modified,
              dishes.contains, dishes.traces
       FROM lines
       JOIN dishes ON dishes.id = lines.dish_id
       JOIN categories ON categories.name = dishes.category
       WHERE lines.dispatch = ? AND categories.station = 'kitchen'
       ORDER BY lines.id`,
    )
    .all(dispatchNumber) as LineRow[]
  return lines.map((line) => ({
    id: line.id,
    dish: line.dish,
    quantity: line.quantity,
    note: line.note,
    struck: line.cancelled === 1,
    mark: mark(line, allergies),
  }))
}

function toTicket(db: DatabaseSync, row: TicketRow): Ticket {
  const allergies = JSON.parse(row.allergies) as string[]
  return {
    id: row.id,
    number: row.dispatch_number,
    table: row.table_number,
    status: row.status,
    lines: ticketLines(db, row.dispatch_number, allergies),
    banner: allergyBanner(allergies, row.seen === 1),
  }
}

export function createTicket(db: DatabaseSync, dispatchNumber: number): void {
  if (ticketLines(db, dispatchNumber).length === 0) return
  db.prepare('INSERT INTO tickets (dispatch_number) VALUES (?)').run(dispatchNumber)
}

export function createMissingTickets(db: DatabaseSync): void {
  const dispatches = db
    .prepare('SELECT number FROM dispatches WHERE number NOT IN (SELECT dispatch_number FROM tickets) ORDER BY number')
    .all() as { number: number }[]
  for (const dispatch of dispatches) createTicket(db, dispatch.number)
}

export function listTickets(db: DatabaseSync): Ticket[] {
  const rows = db
    .prepare(`${TICKET_SELECT} WHERE tickets.status <> 'served' ORDER BY tickets.dispatch_number`)
    .all() as TicketRow[]
  return rows.map((row) => toTicket(db, row))
}

export function readTicket(db: DatabaseSync, id: number): Ticket | Rejection {
  const row = db.prepare(`${TICKET_SELECT} WHERE tickets.id = ?`).get(id) as TicketRow | undefined
  return row === undefined ? reject(404, 'Ticket inconnu') : toTicket(db, row)
}

export type Expected = 'advance' | 'remove'

export function advanceTicket(db: DatabaseSync, id: number, expected: Expected | null = null): Ticket | Rejection {
  const row = db.prepare(`${TICKET_SELECT} WHERE tickets.id = ?`).get(id) as TicketRow | undefined
  if (row === undefined) return reject(404, 'Ticket inconnu')
  if (row.status === 'served') return reject(409, 'Ticket déjà servi')
  const ticket = toTicket(db, row)
  const allCancelled = ticket.lines.every((l) => l.struck === true)
  if (allCancelled && expected === 'advance') return reject(409, "Ticket annulé entre-temps : relire l'écran")
  if (!allCancelled && expected === 'remove') return reject(409, "Ce ticket n'est pas annulé")
  if (!allCancelled && ticket.banner?.level === 'alert') return reject(409, 'Allergie à acquitter : cliquer sur « Vu »')
  const next = allCancelled ? 'served' : nextStatus(row.status)
  if (next === null) return reject(409, 'Ticket déjà servi')
  db.prepare('UPDATE tickets SET status = ? WHERE id = ?').run(next, id)
  return { ...ticket, status: next }
}
