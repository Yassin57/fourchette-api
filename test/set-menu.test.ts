import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Hono } from 'hono'
import { computeSetMenus } from '../src/domain/set-menu.ts'
import { serviceApp, emptyApp, call } from '../test-utils/app.ts'
import { bill, add, send, open } from '../test-utils/actions.ts'

const SOUPE = "Soupe à l'oignon « retour d'expérience »"
const BLANQUETTE = 'Blanquette de veau « legacy »'
const TARTE = 'Tarte Tatin « best-seller »'
const TWO = 'Formule entrée + plat'
const THREE = 'Formule entrée + plat + dessert'

async function tableWith(dishes: [number, number][]): Promise<Hono> {
  const app = emptyApp()
  await open(app, 1)
  for (const [dishId, quantity] of dishes) await add(app, 1, dishId, quantity)
  await send(app, 1)
  return app
}

test('soupe and blanquette: 19,00 €', async () => {
  const app = await tableWith([[1, 1], [7, 1]])
  assert.deepEqual(await bill(app, 1), {
    lines: [
      { label: SOUPE, quantity: 1, amount: 750 },
      { label: BLANQUETTE, quantity: 1, amount: 1600 },
      { label: TWO, quantity: 1, amount: -450 },
    ],
    total: 1900,
  })
})

test('with a tarte Tatin: 24,00 €, a single « Formule entrée + plat + dessert » line at -750', async () => {
  const app = await tableWith([[1, 1], [7, 1], [10, 1]])
  const { lines, total } = await bill(app, 1)
  assert.equal(total, 2400)
  assert.deepEqual(lines.slice(3), [{ label: THREE, quantity: 1, amount: -750 }])
})

test('œuf and croque: 16,00 €, no set menu line', async () => {
  const app = await tableWith([[2, 1], [9, 1]])
  const { lines, total } = await bill(app, 1)
  assert.equal(total, 1600)
  assert.equal(lines.length, 2)
})

test('œuf, croque and crème brûlée: 23,50 €, no set menu line', async () => {
  const app = await tableWith([[2, 1], [9, 1], [12, 1]])
  const { lines, total } = await bill(app, 1)
  assert.equal(total, 2350)
  assert.equal(lines.length, 3)
})

test('entrecôte and tarte Tatin: 34,00 €', async () => {
  const app = await tableWith([[5, 1], [10, 1]])
  const { lines, total } = await bill(app, 1)
  assert.equal(total, 3400)
  assert.equal(lines.length, 2)
})

test('service table 5: 63,50 €, the set menu takes the chèvre, not the soupe', async () => {
  const { lines, total } = await bill(serviceApp(), 5)
  assert.equal(total, 6350)
  assert.deepEqual(lines.slice(6), [{ label: THREE, quantity: 1, amount: -900 }])
})

test('2 × soupe and 2 × blanquette: 38,00 €, two set menu lines at -450', async () => {
  const app = await tableWith([[1, 2], [7, 2]])
  const { lines, total } = await bill(app, 1)
  assert.equal(total, 3800)
  assert.deepEqual(lines.slice(2), [
    { label: TWO, quantity: 1, amount: -450 },
    { label: TWO, quantity: 1, amount: -450 },
  ])
})

test('3 × soupe and 2 × blanquette: two set menus, total 45,50 €, four lines including two à la carte', async () => {
  const app = await tableWith([[1, 3], [7, 2]])
  assert.deepEqual(await bill(app, 1), {
    lines: [
      { label: SOUPE, quantity: 3, amount: 2250 },
      { label: BLANQUETTE, quantity: 2, amount: 3200 },
      { label: TWO, quantity: 1, amount: -450 },
      { label: TWO, quantity: 1, amount: -450 },
    ],
    total: 4550,
  })
})

test('a drink, a draft, a cancelled line enter no set menu', async () => {
  const app = await tableWith([[1, 1], [7, 1], [16, 1]])
  await call(app, 'DELETE', '/api/orders/1/lines/2')
  await add(app, 1, 9)
  assert.deepEqual(await bill(app, 1), {
    lines: [
      { label: SOUPE, quantity: 1, amount: 750 },
      { label: 'Café « daily »', quantity: 1, amount: 250 },
    ],
    total: 1000,
  })
})

test('the total is always the sum of the lines, in whole cents', async () => {
  const app = serviceApp()
  for (let orderId = 1; orderId <= 7; orderId++) {
    const { lines, total } = await bill(app, orderId)
    assert.equal(total, lines.reduce((sum, line) => sum + line.amount, 0))
    assert.ok(Number.isInteger(total))
  }
})

test('a bill with no possible combination is unchanged', async () => {
  const app = await tableWith([[16, 2]])
  assert.deepEqual(await bill(app, 1), {
    lines: [{ label: 'Café « daily »', quantity: 2, amount: 500 }],
    total: 500,
  })
})

test('computeSetMenus: equal discount, the three-course set menu is not preferred without gain', () => {
  assert.deepEqual(computeSetMenus({ starters: [500], mains: [1900], desserts: [500] }), [
    { label: 'Formule plat + dessert', quantity: 1, amount: -500 },
  ])
})

test('computeSetMenus: three-course set menus first, then starter + main, then main + dessert', () => {
  assert.deepEqual(
    computeSetMenus({ starters: [750, 850], mains: [1600, 1700, 1550], desserts: [800, 850] }),
    [
      { label: THREE, quantity: 1, amount: -1000 },
      { label: TWO, quantity: 1, amount: -450 },
      { label: 'Formule plat + dessert', quantity: 1, amount: -450 },
    ],
  )
})

test('computeSetMenus: nothing to combine, no line', () => {
  assert.deepEqual(computeSetMenus({ starters: [], mains: [1600], desserts: [] }), [])
  assert.deepEqual(computeSetMenus({ starters: [500], mains: [1100], desserts: [] }), [])
})
