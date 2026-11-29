import type { DatabaseSync } from 'node:sqlite'
import { isRejection } from '../rejection.ts'
import type { Rejection } from '../rejection.ts'
import type { Bill, Category } from '../types.ts'
import { readOrder } from './orders.ts'
import { computeSetMenus } from './set-menu.ts'
import type { SetMenuUnits } from './set-menu.ts'

export type SlipLine = { dish: string; quantity: number; priceCents: number; category: Category; setMenu: boolean }

type SlipRow = { dish: string; quantity: number; price_cents: number; category: Category; set_menu: number }

function setMenuUnits(lines: SlipLine[]): SetMenuUnits {
  const units: SetMenuUnits = { starters: [], mains: [], desserts: [] }
  for (const line of lines) {
    if (!line.setMenu) continue
    for (let i = 0; i < line.quantity; i++) {
      if (line.category === 'starter') units.starters.push(line.priceCents)
      if (line.category === 'main') units.mains.push(line.priceCents)
      if (line.category === 'dessert') units.desserts.push(line.priceCents)
    }
  }
  return units
}

export function computeSlip(lines: SlipLine[]): Bill {
  const slipLines = lines.map((line) => ({
    label: line.dish,
    quantity: line.quantity,
    amount: line.quantity * line.priceCents,
  }))
  slipLines.push(...computeSetMenus(setMenuUnits(lines)))
  let total = 0
  for (const line of slipLines) total += line.amount
  return { lines: slipLines, total }
}

export function readBill(db: DatabaseSync, orderId: number): Bill | Rejection {
  const order = readOrder(db, orderId)
  if (isRejection(order)) return order
  const lines = db
    .prepare(
      `SELECT dishes.name AS dish, lines.quantity, dishes.price_cents, dishes.category, dishes.set_menu
       FROM lines JOIN dishes ON dishes.id = lines.dish_id
       WHERE lines.order_id = ? AND lines.dispatch IS NOT NULL AND lines.cancelled = 0
       ORDER BY lines.id`,
    )
    .all(orderId) as SlipRow[]
  return computeSlip(
    lines.map((line) => ({
      dish: line.dish,
      quantity: line.quantity,
      priceCents: line.price_cents,
      category: line.category,
      setMenu: line.set_menu === 1,
    })),
  )
}
