import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import type { Ticket } from '../contract/ticket.ts'
import type { Bill, Order } from '../src/types.ts'
import { call } from './app.ts'

export type ErrorBody = { error: string }

export async function open(app: Hono, table: number): Promise<void> {
  const { status } = await call(app, 'POST', '/api/orders', { table })
  assert.equal(status, 201)
}

export async function add(app: Hono, orderId: number, dishId: number, quantity = 1, note: string | null = null): Promise<void> {
  const { status } = await call(app, 'POST', `/api/orders/${orderId}/lines`, { dishId, quantity, note })
  assert.equal(status, 201)
}

export async function send(app: Hono, orderId: number): Promise<void> {
  const { status } = await call(app, 'POST', `/api/orders/${orderId}/send`)
  assert.equal(status, 201)
}

export async function advance(app: Hono, ticketId: number): Promise<Ticket> {
  const { status, body } = await call<Ticket>(app, 'POST', `/api/kitchen/tickets/${ticketId}/advance`)
  assert.equal(status, 200)
  return body
}

export async function tickets(app: Hono): Promise<Ticket[]> {
  const { status, body } = await call<Ticket[]>(app, 'GET', '/api/kitchen/tickets')
  assert.equal(status, 200)
  return body
}

export async function bill(app: Hono, orderId: number): Promise<Bill> {
  const { status, body } = await call<Bill>(app, 'GET', `/api/orders/${orderId}/bill`)
  assert.equal(status, 200)
  return body
}

export async function order(app: Hono, orderId: number): Promise<Order> {
  const { status, body } = await call<Order>(app, 'GET', `/api/orders/${orderId}`)
  assert.equal(status, 200)
  return body
}
