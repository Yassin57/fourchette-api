import { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { acknowledge } from '../domain/allergy.ts'
import { readBoard, sellOut } from '../domain/sold-out.ts'
import { advanceTicket, listTickets, readTicket } from '../domain/tickets.ts'
import { isRejection } from '../rejection.ts'
import { parseId, readBody } from './body.ts'

export function kitchenRoutes(db: DatabaseSync): Hono {
  const routes = new Hono()

  routes.get('/kitchen/tickets', (c) => c.json(listTickets(db)))

  routes.post('/kitchen/tickets/:id/advance', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'Ticket inconnu' }, 404)
    const read = (await readBody(c))?.expected
    const result = advanceTicket(db, id, read === 'advance' || read === 'remove' ? read : null)
    if (isRejection(result)) return c.json({ error: result.error }, result.status)
    return c.json(result)
  })

  routes.post('/kitchen/tickets/:id/seen', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'Ticket inconnu' }, 404)
    const body = await readBody(c)
    const seenText = typeof body?.text === 'string' ? body.text : null
    const result = acknowledge(db, id, seenText) ?? readTicket(db, id)
    if (isRejection(result)) return c.json({ error: result.error }, result.status)
    return c.json(result)
  })

  routes.get('/kitchen/board', (c) => c.json(readBoard(db)))

  routes.post('/kitchen/board/:dishId/sell-out', (c) => {
    const dishId = parseId(c.req.param('dishId'))
    if (dishId === null) return c.json({ error: 'Plat inconnu' }, 404)
    const result = sellOut(db, dishId)
    if (isRejection(result)) return c.json({ error: result.error }, result.status)
    return c.json(result)
  })

  return routes
}
