import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import type { BoardLine } from '../contract/ticket.ts'
import type { Dispatch } from '../src/types.ts'
import { serviceApp, emptyApp, call } from '../test-utils/app.ts'
import { add, order, send, open, tickets } from '../test-utils/actions.ts'
import type { ErrorBody } from '../test-utils/actions.ts'

const POISSON = 'Poisson du jour « sous réserve de livraison »'
const TARTE = 'Tarte Tatin « best-seller »'
const FREE_TABLE = 8
const ORDER = 8

async function board(app: Hono): Promise<BoardLine[]> {
  const { status, body } = await call<BoardLine[]>(app, 'GET', '/api/kitchen/board')
  assert.equal(status, 200)
  return body
}

async function remaining(app: Hono, dishId: number): Promise<number | undefined> {
  return (await board(app)).find((line) => line.dishId === dishId)?.remaining
}

async function serviceWithTable8(): Promise<Hono> {
  const app = serviceApp()
  await open(app, FREE_TABLE)
  return app
}

async function dispatchCount(app: Hono): Promise<number> {
  return (await call<Dispatch[]>(app, 'GET', '/api/dispatches')).body.length
}

test('ongoing service: the board lists the fish (4 remaining) and the tarte Tatin (2 remaining), nothing else', async () => {
  assert.deepEqual(await board(serviceApp()), [
    { dishId: 8, dish: POISSON, remaining: 4, soldOut: false },
    { dishId: 10, dish: TARTE, remaining: 2, soldOut: false },
  ])
})

test('entering a tarte without sending it counts nothing; sending it counts one portion', async () => {
  const app = await serviceWithTable8()
  await add(app, ORDER, 10)
  assert.equal(await remaining(app, 10), 2)
  await send(app, ORDER)
  assert.equal(await remaining(app, 10), 1)
})

test('2 tartes and a coffee when 1 remains: 409, nothing goes out', async () => {
  const app = await serviceWithTable8()
  await add(app, ORDER, 10)
  await send(app, ORDER)
  const dispatchesBefore = await dispatchCount(app)
  const ticketsBefore = await tickets(app)
  await add(app, ORDER, 10, 2)
  await add(app, ORDER, 16)
  const { status, body } = await call<ErrorBody>(app, 'POST', `/api/orders/${ORDER}/send`)
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'Rupture : Tarte Tatin « best-seller », il en reste 1' })
  assert.equal(await dispatchCount(app), dispatchesBefore)
  assert.deepEqual((await order(app, ORDER)).lines.map((line) => line.status), ['sent', 'draft', 'draft'])
  assert.equal(await remaining(app, 10), 1)
  assert.deepEqual(await tickets(app), ticketsBefore)
})

test('two lines of the same dish add up: 1 tarte + 2 tartes, 2 remaining: 409', async () => {
  const app = await serviceWithTable8()
  await add(app, ORDER, 10, 1)
  await add(app, ORDER, 10, 2)
  const { status, body } = await call<ErrorBody>(app, 'POST', `/api/orders/${ORDER}/send`)
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'Rupture : Tarte Tatin « best-seller », il en reste 2' })
})

test('remaining never goes negative: 99 fish: 409, remaining unchanged', async () => {
  const app = await serviceWithTable8()
  await add(app, ORDER, 8, 99)
  const { status, body } = await call<ErrorBody>(app, 'POST', `/api/orders/${ORDER}/send`)
  assert.equal(status, 409)
  assert.deepEqual(body, { error: `Rupture : ${POISSON}, il en reste 4` })
  assert.equal(await remaining(app, 8), 4)
})

test('cancelling the tarte, todo ticket: the portion comes back', async () => {
  const app = await serviceWithTable8()
  await add(app, ORDER, 10)
  await send(app, ORDER)
  assert.equal(await remaining(app, 10), 1)
  const lineId = (await order(app, ORDER)).lines[0]?.id
  const { status } = await call(app, 'DELETE', `/api/orders/${ORDER}/lines/${lineId}`)
  assert.equal(status, 200)
  assert.equal(await remaining(app, 10), 2)
})

test('20 entrecôtes: accepted, the board does not change', async () => {
  const app = await serviceWithTable8()
  const before = await board(app)
  await add(app, ORDER, 5, 20)
  await send(app, ORDER)
  assert.deepEqual(await board(app), before)
})

test('selling out the fish: 0 remaining, soldOut true, sending a fish is rejected « est épuisé »', async () => {
  const app = await serviceWithTable8()
  const { status, body } = await call<BoardLine[]>(app, 'POST', '/api/kitchen/board/8/sell-out')
  assert.equal(status, 200)
  assert.deepEqual(body, [
    { dishId: 8, dish: POISSON, remaining: 0, soldOut: true },
    { dishId: 10, dish: TARTE, remaining: 2, soldOut: false },
  ])
  assert.deepEqual(await board(app), body)
  await add(app, ORDER, 8)
  const rejected = await call<ErrorBody>(app, 'POST', `/api/orders/${ORDER}/send`)
  assert.equal(rejected.status, 409)
  assert.deepEqual(rejected.body, { error: `Rupture : ${POISSON} est épuisé` })
})

test('selling out does not change tickets already sent', async () => {
  const app = serviceApp()
  const before = await tickets(app)
  await call(app, 'POST', '/api/kitchen/board/8/sell-out')
  assert.deepEqual(await tickets(app), before)
})

test('selling out twice: 200, no effect', async () => {
  const app = serviceApp()
  const first = await call<BoardLine[]>(app, 'POST', '/api/kitchen/board/10/sell-out')
  const second = await call<BoardLine[]>(app, 'POST', '/api/kitchen/board/10/sell-out')
  assert.equal(second.status, 200)
  assert.deepEqual(second.body, first.body)
})

test('selling out a dish without counter: 409; an unknown dish or « abc »: 404', async () => {
  const app = serviceApp()
  const noCounter = await call<ErrorBody>(app, 'POST', '/api/kitchen/board/5/sell-out')
  assert.equal(noCounter.status, 409)
  assert.deepEqual(noCounter.body, { error: "Ce plat n'a pas de compteur" })
  for (const id of ['99', 'abc']) {
    const { status, body } = await call<ErrorBody>(app, 'POST', `/api/kitchen/board/${id}/sell-out`)
    assert.equal(status, 404)
    assert.deepEqual(body, { error: 'Plat inconnu' })
  }
})

test('DATA=empty: fish 5 remaining, tarte 6 remaining', async () => {
  assert.deepEqual((await board(emptyApp())).map((line) => [line.dishId, line.remaining]), [[8, 5], [10, 6]])
})

test('two sold-out dishes in one dispatch: the message names the first in id order', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 10, 7)
  await add(app, 1, 8, 1)
  const soldOut = await call(app, 'POST', '/api/kitchen/board/8/sell-out')
  assert.equal(soldOut.status, 200)
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/orders/1/send')
  assert.equal(status, 409)
  assert.deepEqual(body, { error: `Rupture : ${POISSON} est épuisé` })
})
