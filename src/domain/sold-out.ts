import type { DatabaseSync } from 'node:sqlite'
import type { BoardLine } from '../../contract/ticket.ts'
import { reject } from '../rejection.ts'
import type { Rejection } from '../rejection.ts'

type DishCount = { id: number; name: string; portions: number; sold_out: number; sent: number }
type Demand = { dish_id: number; quantity: number }

export function readBoard(db: DatabaseSync): BoardLine[] {
  const dishes = db
    .prepare(
      `SELECT dishes.id, dishes.name, dishes.portions, dishes.sold_out,
              COALESCE((SELECT SUM(lines.quantity) FROM lines
                        WHERE lines.dish_id = dishes.id AND lines.dispatch IS NOT NULL AND lines.cancelled = 0), 0) AS sent
       FROM dishes WHERE dishes.portions IS NOT NULL ORDER BY dishes.id`,
    )
    .all() as DishCount[]
  return dishes.map((dish) => ({
    dishId: dish.id,
    dish: dish.name,
    remaining: dish.sold_out === 1 ? 0 : Math.max(0, dish.portions - dish.sent),
    soldOut: dish.sold_out === 1,
  }))
}

export function sellOut(db: DatabaseSync, dishId: number): BoardLine[] | Rejection {
  const dish = db.prepare('SELECT portions FROM dishes WHERE id = ?').get(dishId) as { portions: number | null } | undefined
  if (dish === undefined) return reject(404, 'Plat inconnu')
  if (dish.portions === null) return reject(409, "Ce plat n'a pas de compteur")
  db.prepare('UPDATE dishes SET sold_out = 1 WHERE id = ?').run(dishId)
  return readBoard(db)
}

export function rejectIfSoldOut(db: DatabaseSync, orderId: number): Rejection | null {
  const demands = db
    .prepare(
      `SELECT dish_id, SUM(quantity) AS quantity FROM lines
       WHERE order_id = ? AND dispatch IS NULL GROUP BY dish_id`,
    )
    .all(orderId) as Demand[]
  for (const line of readBoard(db)) {
    const demand = demands.find((candidate) => candidate.dish_id === line.dishId)
    if (demand === undefined || demand.quantity <= line.remaining) continue
    return reject(
      409,
      line.remaining === 0 ? `Rupture : ${line.dish} est épuisé` : `Rupture : ${line.dish}, il en reste ${line.remaining}`,
    )
  }
  return null
}
