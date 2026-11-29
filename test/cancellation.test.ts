import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Ticket } from '../contract/ticket.ts'
import type { Order } from '../src/types.ts'
import { emptyApp, call } from '../test-utils/app.ts'
import { bill, add, advance, order, send, open, tickets } from '../test-utils/actions.ts'
import type { ErrorBody } from '../test-utils/actions.ts'

const ENTRECOTE = 'Entrecôte-frites « hors budget »'
const BLANQUETTE = 'Blanquette de veau « legacy »'
const ALREADY_STARTED = { error: 'Déjà lancé en cuisine' }

async function entrecoteAndBlanquetteSent() {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await add(app, 1, 7)
  await send(app, 1)
  return app
}

test('cancelling a line never sent changes no ticket', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await add(app, 1, 9)
  const before = await tickets(app)
  const { status } = await call(app, 'DELETE', '/api/orders/1/lines/3')
  assert.equal(status, 200)
  assert.deepEqual(await tickets(app), before)
})

test('todo ticket: the cancelled line is struck and marked « Annulé », the other does not change', async () => {
  const app = await entrecoteAndBlanquetteSent()
  const { status } = await call(app, 'DELETE', '/api/orders/1/lines/1')
  assert.equal(status, 200)
  const [ticket] = await tickets(app)
  assert.deepEqual(ticket?.lines, [
    { id: 1, dish: ENTRECOTE, quantity: 1, note: null, struck: true, mark: 'Annulé' },
    { id: 2, dish: BLANQUETTE, quantity: 1, note: null, struck: false, mark: null },
  ])
  assert.equal(ticket?.status, 'todo')
})

test('the cancelled line is not on the bill', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await call(app, 'DELETE', '/api/orders/1/lines/1')
  assert.deepEqual(await bill(app, 1), {
    lines: [{ label: BLANQUETTE, quantity: 1, amount: 1600 }],
    total: 1600,
  })
})

test('in-progress ticket: 409 « Déjà lancé en cuisine », nothing changes', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await advance(app, 1)
  const ticketsBefore = await tickets(app)
  const billBefore = await bill(app, 1)
  const { status, body } = await call<ErrorBody>(app, 'DELETE', '/api/orders/1/lines/1')
  assert.equal(status, 409)
  assert.deepEqual(body, ALREADY_STARTED)
  assert.deepEqual(await tickets(app), ticketsBefore)
  assert.deepEqual(await bill(app, 1), billBefore)
})

test('ready then served ticket: 409', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await advance(app, 1)
  for (const ticketStatus of ['ready', 'served']) {
    assert.equal((await advance(app, 1)).status, ticketStatus)
    const { status, body } = await call<ErrorBody>(app, 'DELETE', '/api/orders/1/lines/1')
    assert.equal(status, 409)
    assert.deepEqual(body, ALREADY_STARTED)
  }
  assert.equal((await order(app, 1)).lines[0]?.status, 'sent')
})

test('changing the note, todo ticket: mark « Modifié » and new note on the ticket', async () => {
  const app = await entrecoteAndBlanquetteSent()
  const { status } = await call(app, 'PATCH', '/api/orders/1/lines/1', { note: 'bien cuite' })
  assert.equal(status, 200)
  const [ticket] = await tickets(app)
  assert.deepEqual(ticket?.lines[0], { id: 1, dish: ENTRECOTE, quantity: 1, note: 'bien cuite', struck: false, mark: 'Modifié' })
  assert.equal(ticket?.lines[1]?.mark, null)
})

test('changing the note, in-progress ticket: 409, the note does not change', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await advance(app, 1)
  const { status, body } = await call<ErrorBody>(app, 'PATCH', '/api/orders/1/lines/1', { note: 'bien cuite' })
  assert.equal(status, 409)
  assert.deepEqual(body, ALREADY_STARTED)
  const [ticket] = await tickets(app)
  assert.equal(ticket?.lines[0]?.note, null)
  assert.equal(ticket?.lines[0]?.mark, null)
})

test('setting the same note again does not mark the line', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5, 1, 'saignante')
  await add(app, 1, 7)
  await send(app, 1)
  await call(app, 'PATCH', '/api/orders/1/lines/1', { note: ' saignante ' })
  await call(app, 'PATCH', '/api/orders/1/lines/2', { note: null })
  const [ticket] = await tickets(app)
  assert.deepEqual(ticket?.lines.map((line) => line.mark), [null, null])
})

test('a drink can be changed and cancelled even when its dispatch ticket is in progress', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await add(app, 1, 16)
  await send(app, 1)
  await advance(app, 1)
  const note = await call<Order>(app, 'PATCH', '/api/orders/1/lines/2', { note: 'allongé' })
  assert.equal(note.status, 200)
  assert.equal(note.body.lines[1]?.note, 'allongé')
  const cancellation = await call<Order>(app, 'DELETE', '/api/orders/1/lines/2')
  assert.equal(cancellation.status, 200)
  assert.equal(cancellation.body.lines[1]?.status, 'cancelled')
})

test('fully cancelled ticket: it stays listed, struck; advance removes it in one call', async () => {
  const app = await entrecoteAndBlanquetteSent()
  await call(app, 'DELETE', '/api/orders/1/lines/1')
  await call(app, 'DELETE', '/api/orders/1/lines/2')
  const list = await tickets(app)
  assert.equal(list.length, 1)
  assert.deepEqual(list[0]?.lines.map((line) => line.struck), [true, true])
  const removed = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(removed.status, 200)
  assert.equal(removed.body.status, 'served')
  assert.deepEqual(await tickets(app), [])
  const again = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(again.status, 409)
  assert.deepEqual(again.body, { error: 'Ticket déjà servi' })
})

test('cancelling the same line twice: 200, no effect', async () => {
  const app = await entrecoteAndBlanquetteSent()
  const first = await call<Order>(app, 'DELETE', '/api/orders/1/lines/1')
  const second = await call<Order>(app, 'DELETE', '/api/orders/1/lines/1')
  assert.equal(second.status, 200)
  assert.deepEqual(second.body, first.body)
})

test('PATCH without note field: 400, the note is kept', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5, 1, 'saignante')
  const { status, body } = await call<ErrorBody>(app, 'PATCH', '/api/orders/1/lines/1', {})
  assert.equal(status, 400)
  assert.deepEqual(body, { error: 'Requête mal formée' })
  assert.equal((await order(app, 1)).lines[0]?.note, 'saignante')
})

test('a note changed on a draft, then sent: no « Modifié » mark', async () => {
  const app = emptyApp()
  await open(app, 1)
  await add(app, 1, 5)
  await call(app, 'PATCH', '/api/orders/1/lines/1', { note: 'bien cuite' })
  await send(app, 1)
  const [ticket] = await tickets(app)
  assert.deepEqual(ticket?.lines[0], { id: 1, dish: ENTRECOTE, quantity: 1, note: 'bien cuite', struck: false, mark: null })
})
