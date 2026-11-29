import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import type { Ticket } from '../contract/ticket.ts'
import { nextStatus } from '../src/domain/tickets.ts'
import { serviceApp, emptyApp, call } from '../test-utils/app.ts'

type ErrorBody = { error: string }

async function open(app: Hono, table: number): Promise<void> {
  await call(app, 'POST', '/api/orders', { table })
}

async function add(app: Hono, orderId: number, dishId: number, quantity = 1, note: string | null = null): Promise<void> {
  await call(app, 'POST', `/api/orders/${orderId}/lines`, { dishId, quantity, note })
}

async function send(app: Hono, orderId: number): Promise<void> {
  await call(app, 'POST', `/api/orders/${orderId}/send`)
}

async function tickets(app: Hono): Promise<Ticket[]> {
  const { status, body } = await call<Ticket[]>(app, 'GET', '/api/kitchen/tickets')
  assert.equal(status, 200)
  return body
}

test('nextStatus', () => {
  assert.equal(nextStatus('todo'), 'in-progress')
  assert.equal(nextStatus('in-progress'), 'ready')
  assert.equal(nextStatus('ready'), 'served')
  assert.equal(nextStatus('served'), null)
})

test('drafts make no ticket', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  assert.deepEqual(await tickets(app), [])
})

test('a dispatch of drinks only makes no ticket', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 15)
  await add(app, 1, 16)
  await send(app, 1)
  assert.deepEqual(await tickets(app), [])
})

test('a dish and a carafe: one todo ticket, without the carafe', async () => {
  const app = emptyApp()
  await open(app, 8)
  await add(app, 1, 5, 2, 'sans oignon')
  await add(app, 1, 13)
  await send(app, 1)
  assert.deepEqual(await tickets(app), [
    {
      id: 1,
      number: 1,
      table: 8,
      status: 'todo',
      lines: [
        { id: 1, dish: 'Entrecôte-frites « hors budget »', quantity: 2, note: 'sans oignon', struck: false, mark: null },
      ],
      banner: null,
    },
  ])
})

test('a second dispatch from the same table makes a second ticket', async () => {
  const app = emptyApp()
  await open(app, 2)
  await add(app, 1, 7)
  await send(app, 1)
  const before = await tickets(app)
  await add(app, 1, 10)
  await send(app, 1)
  const after = await tickets(app)
  assert.deepEqual(after.map((ticket) => ticket.number), [1, 2])
  assert.deepEqual(after[0], before[0])
  assert.deepEqual(after[1]?.lines.map((line) => line.dish), ['Tarte Tatin « best-seller »'])
})

test('advance: one status per call, then the ticket leaves the list', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await send(app, 1)
  for (const status of ['in-progress', 'ready', 'served']) {
    const response = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/advance')
    assert.equal(response.status, 200)
    assert.equal(response.body.status, status)
    assert.equal(response.body.id, 1)
    assert.equal(response.body.lines.length, 1)
    if (status !== 'served') assert.equal((await tickets(app))[0]?.status, status)
  }
  assert.deepEqual(await tickets(app), [])
  const rejected = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(rejected.status, 409)
  assert.deepEqual(rejected.body, { error: 'Ticket déjà servi' })
})

test('unknown ticket or « abc »: 404', async () => {
  const app = emptyApp()
  for (const id of ['99', 'abc']) {
    const { status, body } = await call<ErrorBody>(app, 'POST', `/api/kitchen/tickets/${id}/advance`)
    assert.equal(status, 404)
    assert.deepEqual(body, { error: 'Ticket inconnu' })
  }
})

test('reading twice gives the same list', async () => {
  const app = serviceApp()
  assert.deepEqual(await tickets(app), await tickets(app))
})

test('a paid order without dispatch makes no ticket; paying does not remove a ticket', async () => {
  const app = emptyApp()
  await open(app, 1)
  await call(app, 'POST', '/api/orders/1/pay')
  assert.deepEqual(await tickets(app), [])
  await open(app, 2)
  await add(app, 2, 5)
  await send(app, 2)
  await call(app, 'POST', '/api/orders/2/pay')
  assert.equal((await tickets(app)).length, 1)
})

test('no. 10 follows no. 9', async () => {
  const app = emptyApp()
  await open(app, 1)
  for (let i = 0; i < 11; i++) {
    await add(app, 1, 5)
    await send(app, 1)
  }
  assert.deepEqual((await tickets(app)).map((ticket) => ticket.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})

test('ongoing service: 11 tickets, none for tables 7, 3 and 4', async () => {
  const list = await tickets(serviceApp())
  assert.deepEqual(list.map((ticket) => ticket.number), [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12])
  assert.ok(list.every((ticket) => ticket.status === 'todo'))
  assert.ok(list.every((ticket) => ![7, 3, 4].includes(ticket.table)))
  assert.deepEqual(list[0]?.lines.map((line) => line.dish), ['Œuf mayonnaise « valeur sûre »', 'Foie gras « premium »'])
  const number6 = list.find((ticket) => ticket.number === 6)
  assert.deepEqual(number6?.lines[0], {
    id: 12,
    dish: 'Entrecôte-frites « hors budget »',
    quantity: 1,
    note: 'sans oignon',
    struck: false,
    mark: null,
  })
  assert.equal(number6?.table, 1)
  assert.deepEqual(list.find((ticket) => ticket.number === 12)?.lines.map((line) => line.dish), ['Tarte Tatin « best-seller »'])
  assert.deepEqual(list.filter((ticket) => ticket.table === 2).map((ticket) => ticket.number), [4, 9])
})

test('a ticket carries the three display fields, empty by default', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 7)
  await send(app, 1)
  const [ticket] = await tickets(app)
  assert.deepEqual(ticket?.lines[0], {
    id: 1,
    dish: 'Blanquette de veau « legacy »',
    quantity: 1,
    note: null,
    struck: false,
    mark: null,
  })
  assert.equal(ticket?.banner, null)
})

async function ticketCancelledMeanwhile(): Promise<Hono> {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await send(app, 1)
  await call(app, 'DELETE', '/api/orders/1/lines/1')
  return app
}

test('stale screen: « → » on a ticket cancelled meanwhile: 409, the ticket stays listed and todo', async () => {
  const app = await ticketCancelledMeanwhile()
  const before = await tickets(app)
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance', { expected: 'advance' })
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'Ticket annulé entre-temps : relire l\'écran' })
  assert.deepEqual(await tickets(app), before)
  assert.equal(before[0]?.status, 'todo')
})

test('expected « remove » on a fully cancelled ticket: it is removed', async () => {
  const app = await ticketCancelledMeanwhile()
  const { status, body } = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/advance', { expected: 'remove' })
  assert.equal(status, 200)
  assert.equal(body.status, 'served')
  assert.deepEqual(await tickets(app), [])
})

test('expected « remove » on a ticket that is not cancelled: 409, nothing changes', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await send(app, 1)
  const before = await tickets(app)
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance', { expected: 'remove' })
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'Ce ticket n\'est pas annulé' })
  assert.deepEqual(await tickets(app), before)
})

test('expected « advance » on a normal ticket, no body, body { expected: 3 }: the ticket advances', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await send(app, 1)
  const statuses = []
  for (const body of [{ expected: 'advance' }, undefined, { expected: 3 }]) {
    const response = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/advance', body)
    assert.equal(response.status, 200)
    statuses.push(response.body.status)
  }
  assert.deepEqual(statuses, ['in-progress', 'ready', 'served'])
})

test('without body, a fully cancelled ticket is removed as before', async () => {
  const app = await ticketCancelledMeanwhile()
  const { status, body } = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(status, 200)
  assert.equal(body.status, 'served')
})
