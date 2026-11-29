import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import type { Ticket } from '../contract/ticket.ts'
import { allergyBanner, allergyMark } from '../src/domain/allergy.ts'
import type { Order } from '../src/types.ts'
import { serviceApp, emptyApp, call } from '../test-utils/app.ts'
import { add, advance, send, open, tickets } from '../test-utils/actions.ts'
import type { ErrorBody } from '../test-utils/actions.ts'

const ALERT = { level: 'alert', text: 'Allergie : arachide' }
const SEEN = { level: 'info', text: 'Allergie : arachide (vu)' }
const TO_ACKNOWLEDGE = { error: 'Allergie à acquitter : cliquer sur « Vu »' }

async function declare(app: Hono, orderId: number, allergies: string[]): Promise<Order> {
  const { status, body } = await call<Order>(app, 'PUT', `/api/orders/${orderId}/allergies`, { allergies })
  assert.equal(status, 200)
  return body
}

async function seen(app: Hono, ticketId: number): Promise<Ticket> {
  const { status, body } = await call<Ticket>(app, 'POST', `/api/kitchen/tickets/${ticketId}/seen`)
  assert.equal(status, 200)
  return body
}

async function ticketOfTable(app: Hono, table: number): Promise<Ticket> {
  const ticket = (await tickets(app)).find((candidate) => candidate.table === table)
  assert.ok(ticket)
  return ticket
}

async function table4Sent(): Promise<{ app: Hono; ticket: Ticket }> {
  const app = serviceApp()
  await send(app, 7)
  return { app, ticket: await ticketOfTable(app, 4) }
}

async function padThaiSent(allergies: string[]): Promise<Hono> {
  const app = emptyApp()
  await open(app, 1)
  await declare(app, 1, allergies)
  await add(app, 1, 6)
  await add(app, 1, 11)
  await send(app, 1)
  return app
}

test('allergyBanner and allergyMark', () => {
  assert.equal(allergyBanner([], false), null)
  assert.deepEqual(allergyBanner(['arachide', 'lait'], false), { level: 'alert', text: 'Allergie : arachide, lait' })
  assert.deepEqual(allergyBanner(['arachide', 'lait'], true), { level: 'info', text: 'Allergie : arachide, lait (vu)' })
  assert.equal(allergyMark(['arachide'], ['arachide', 'œuf'], ['poisson']), 'Contient arachide')
  assert.equal(allergyMark(['arachide'], ['gluten'], ['arachide']), 'Traces arachide')
  assert.equal(allergyMark(['lait', 'arachide'], ['arachide'], ['lait']), 'Contient arachide · Traces lait')
  assert.equal(allergyMark(['arachide'], ['lait'], []), null)
  assert.equal(allergyMark([], ['arachide'], ['lait']), null)
})

test('service table 4: send, the ticket carries the alert and both marks', async () => {
  const { ticket } = await table4Sent()
  assert.deepEqual(ticket.banner, ALERT)
  assert.deepEqual(ticket.lines.map((line) => [line.dish, line.mark]), [
    ['Pad thaï « offshore »', 'Contient arachide'],
    ['Fondant au chocolat « livrable »', 'Traces arachide'],
  ])
})

test('advance without « Vu »: 409, the status does not change', async () => {
  const { app, ticket } = await table4Sent()
  const { status, body } = await call<ErrorBody>(app, 'POST', `/api/kitchen/tickets/${ticket.id}/advance`)
  assert.equal(status, 409)
  assert.deepEqual(body, TO_ACKNOWLEDGE)
  assert.equal((await ticketOfTable(app, 4)).status, 'todo')
})

test('« Vu », then the ticket advances up to ready; the banner stays, as info', async () => {
  const { app, ticket } = await table4Sent()
  assert.deepEqual((await seen(app, ticket.id)).banner, SEEN)
  for (const status of ['in-progress', 'ready']) {
    const advanced = await advance(app, ticket.id)
    assert.equal(advanced.status, status)
    assert.deepEqual(advanced.banner, SEEN)
    assert.deepEqual((await ticketOfTable(app, 4)).banner, SEEN)
  }
})

test('a blanquette alone for table 4: banner, no mark', async () => {
  const app = serviceApp()
  await call(app, 'DELETE', '/api/orders/7/lines/27')
  await call(app, 'DELETE', '/api/orders/7/lines/28')
  await add(app, 7, 7)
  await send(app, 7)
  const ticket = await ticketOfTable(app, 4)
  assert.deepEqual(ticket.banner, ALERT)
  assert.deepEqual(ticket.lines.map((line) => line.mark), [null])
})

test('tickets of the other tables: neither banner nor mark', async () => {
  const { app } = await table4Sent()
  const others = (await tickets(app)).filter((ticket) => ticket.table !== 4)
  assert.equal(others.length, 11)
  assert.ok(others.every((ticket) => ticket.banner === null))
  assert.ok(others.every((ticket) => ticket.lines.every((line) => line.mark === null)))
})

test('allergy declared after sending: the existing ticket gets the banner and the marks', async () => {
  const app = await padThaiSent([])
  assert.equal((await ticketOfTable(app, 1)).banner, null)
  await declare(app, 1, ['arachide'])
  const ticket = await ticketOfTable(app, 1)
  assert.deepEqual(ticket.banner, ALERT)
  assert.deepEqual(ticket.lines.map((line) => line.mark), ['Contient arachide', 'Traces arachide'])
})

test('a new allergy asks for « Vu » again, even on an in-progress ticket', async () => {
  const app = await padThaiSent(['arachide'])
  await seen(app, 1)
  await advance(app, 1)
  await declare(app, 1, ['arachide', 'lait'])
  const ticket = await ticketOfTable(app, 1)
  assert.equal(ticket.status, 'in-progress')
  assert.deepEqual(ticket.banner, { level: 'alert', text: 'Allergie : arachide, lait' })
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(status, 409)
  assert.deepEqual(body, TO_ACKNOWLEDGE)
})

test('declaring the same list again does not ask for « Vu » again', async () => {
  const app = await padThaiSent(['arachide', 'lait'])
  await seen(app, 1)
  await declare(app, 1, ['Lait', 'arachide'])
  assert.equal((await ticketOfTable(app, 1)).banner?.level, 'info')
})

test('removing the allergy: no more banner, no more mark, the ticket advances', async () => {
  const app = await padThaiSent(['arachide'])
  await declare(app, 1, [])
  const ticket = await ticketOfTable(app, 1)
  assert.equal(ticket.banner, null)
  assert.deepEqual(ticket.lines.map((line) => line.mark), [null, null])
  assert.equal((await advance(app, 1)).status, 'in-progress')
})

test('a modified and affected line carries both marks', async () => {
  const app = await padThaiSent(['arachide'])
  await call(app, 'PATCH', '/api/orders/1/lines/1', { note: 'sans cacahuètes' })
  assert.equal((await ticketOfTable(app, 1)).lines[0]?.mark, 'Modifié · Contient arachide')
})

test('« Vu » on a ticket without alert: 200 with no effect; unknown ticket: 404', async () => {
  const app = await padThaiSent([])
  const before = await ticketOfTable(app, 1)
  assert.deepEqual(await seen(app, 1), before)
  await declare(app, 1, ['arachide'])
  assert.equal((await ticketOfTable(app, 1)).banner?.level, 'alert')
  for (const id of ['99', 'abc']) {
    const { status, body } = await call<ErrorBody>(app, 'POST', `/api/kitchen/tickets/${id}/seen`)
    assert.equal(status, 404)
    assert.deepEqual(body, { error: 'Ticket inconnu' })
  }
})

test('« Arachide », « OEUF »: stored « arachide », « œuf »', async () => {
  const app = emptyApp()
  await open(app, 1)
  assert.deepEqual((await declare(app, 1, ['Arachide', 'OEUF'])).allergies, ['arachide', 'œuf'])
})

test('a table without allergy is never blocked', async () => {
  const app = await padThaiSent([])
  for (const status of ['in-progress', 'ready', 'served']) assert.equal((await advance(app, 1)).status, status)
})

test('« Vu » on a banner that changed since display: 409, the alert stays', async () => {
  const app = await padThaiSent(['arachide'])
  await declare(app, 1, ['arachide', 'lait'])
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/seen', { text: 'Allergie : arachide' })
  assert.equal(status, 409)
  assert.deepEqual(body, { error: 'L’allergie a changé : relire le bandeau' })
  assert.deepEqual((await ticketOfTable(app, 1)).banner, { level: 'alert', text: 'Allergie : arachide, lait' })
})

test('« Vu » with the displayed text: accepted', async () => {
  const app = await padThaiSent(['arachide'])
  const { status, body } = await call<Ticket>(app, 'POST', '/api/kitchen/tickets/1/seen', { text: 'Allergie : arachide' })
  assert.equal(status, 200)
  assert.deepEqual(body.banner, SEEN)
})

test('one table’s allergy does not ask another table’s tickets for « Vu » again', async () => {
  const app = await padThaiSent(['arachide'])
  await seen(app, 1)
  await open(app, 2)
  await declare(app, 2, ['lait'])
  assert.deepEqual((await ticketOfTable(app, 1)).banner, SEEN)
})

test('« Vu », allergy removed, declared again: « Vu » is asked again', async () => {
  const app = await padThaiSent(['arachide'])
  await seen(app, 1)
  await declare(app, 1, [])
  assert.equal((await ticketOfTable(app, 1)).banner, null)
  await declare(app, 1, ['arachide'])
  assert.deepEqual((await ticketOfTable(app, 1)).banner, ALERT)
  const { status, body } = await call<ErrorBody>(app, 'POST', '/api/kitchen/tickets/1/advance')
  assert.equal(status, 409)
  assert.deepEqual(body, TO_ACKNOWLEDGE)
})
