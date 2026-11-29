import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import type { BoardLine, Ticket } from '../contract/ticket.ts'
import { serviceApp, emptyApp, call } from '../test-utils/app.ts'
import { bill, add, advance, send, open, tickets } from '../test-utils/actions.ts'
import type { ErrorBody } from '../test-utils/actions.ts'

async function ticketTable4(app: Hono): Promise<Ticket> {
  const ticket = (await tickets(app)).find((candidate) => candidate.table === 4)
  assert.ok(ticket)
  return ticket
}

async function tarteRemaining(app: Hono): Promise<number | undefined> {
  const { body } = await call<BoardLine[]>(app, 'GET', '/api/kitchen/board')
  return body.find((line) => line.dishId === 10)?.remaining
}

test('allergic table: cancelling the pad thaï (todo ticket) strikes it, marks « Annulé », the banner stays', async () => {
  const app = serviceApp()
  await send(app, 7)
  await call(app, 'DELETE', '/api/orders/7/lines/27')
  const ticket = await ticketTable4(app)
  assert.deepEqual(ticket.banner, { level: 'alert', text: 'Allergie : arachide' })
  assert.deepEqual(ticket.lines.map((line) => [line.struck, line.mark]), [
    [true, 'Annulé'],
    [false, 'Traces arachide'],
  ])
})

test('fully cancelled allergic ticket: « Retirer » goes through without « Vu »', async () => {
  const app = serviceApp()
  await send(app, 7)
  await call(app, 'DELETE', '/api/orders/7/lines/27')
  await call(app, 'DELETE', '/api/orders/7/lines/28')
  const ticket = await ticketTable4(app)
  assert.equal((await advance(app, ticket.id)).status, 'served')
  assert.ok((await tickets(app)).every((candidate) => candidate.table !== 4))
})

test('dispatch rejected as sold out on an allergic table: no ticket, the banner stays on alert', async () => {
  const app = serviceApp()
  await add(app, 7, 10, 3)
  const before = await tickets(app)
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/orders/7/send')
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'Rupture : Tarte Tatin « best-seller », il en reste 2' })
  assert.deepEqual(await tickets(app), before)
  await call(app, 'DELETE', '/api/orders/7/lines/29')
  await send(app, 7)
  assert.equal((await ticketTable4(app)).banner?.level, 'alert')
})

test('cancelling a tarte from a set menu: the portion comes back and the set menu no longer applies', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await add(app, 1, 7)
  await add(app, 1, 10)
  await send(app, 1)
  assert.equal((await bill(app, 1)).total, 2600 + 1900)
  assert.equal(await tarteRemaining(app), 5)
  await call(app, 'DELETE', '/api/orders/1/lines/3')
  assert.equal(await tarteRemaining(app), 6)
  assert.deepEqual((await bill(app, 1)).lines.map((line) => line.amount), [2600, 1600])
})

test('selling out a dish changes no bill', async () => {
  const app = serviceApp()
  const before = []
  for (let orderId = 1; orderId <= 7; orderId++) before.push(await bill(app, orderId))
  for (const dishId of [8, 10]) {
    assert.equal((await call(app, 'POST', `/api/kitchen/board/${dishId}/sell-out`)).status, 200)
  }
  for (let orderId = 1; orderId <= 7; orderId++) assert.deepEqual(await bill(app, orderId), before[orderId - 1])
})
