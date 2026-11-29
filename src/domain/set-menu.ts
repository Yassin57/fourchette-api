import type { BillLine } from '../types.ts'

export const SET_MENU_PRICE_TWO = 1900
export const SET_MENU_PRICE_THREE = 2400

export type SetMenuUnits = { starters: number[]; mains: number[]; desserts: number[] }

function descending(prices: number[]): number[] {
  return [...prices].sort((a, b) => b - a)
}

// À nombre de formules donné, servir les plus chers d'abord (à trois, puis entrée + plat, puis plat + dessert) remise le plus.
function discounts(s: number[], m: number[], d: number[], three: number, starterMain: number, mainDessert: number): number[] {
  const list: number[] = []
  for (let i = 0; i < three; i++) list.push(s[i]! + m[i]! + d[i]! - SET_MENU_PRICE_THREE)
  for (let i = 0; i < starterMain; i++) list.push(s[three + i]! + m[three + i]! - SET_MENU_PRICE_TWO)
  for (let i = 0; i < mainDessert; i++) list.push(m[three + starterMain + i]! + d[three + i]! - SET_MENU_PRICE_TWO)
  return list
}

export function computeSetMenus(units: SetMenuUnits): BillLine[] {
  const s = descending(units.starters)
  const m = descending(units.mains)
  const d = descending(units.desserts)
  let best = { total: 0, three: 0, starterMain: 0, mainDessert: 0 }
  for (let three = 0; three <= Math.min(s.length, m.length, d.length); three++) {
    for (let starterMain = 0; starterMain + three <= Math.min(s.length, m.length); starterMain++) {
      for (let mainDessert = 0; mainDessert + three <= d.length && starterMain + mainDessert + three <= m.length; mainDessert++) {
        let total = 0
        for (const discount of discounts(s, m, d, three, starterMain, mainDessert)) total += discount
        if (total > best.total) best = { total, three, starterMain, mainDessert }
      }
    }
  }
  const { three, starterMain, mainDessert } = best
  return discounts(s, m, d, three, starterMain, mainDessert).map((discount, rank) => ({
    label:
      rank < three
        ? 'Formule entrée + plat + dessert'
        : rank < three + starterMain
          ? 'Formule entrée + plat'
          : 'Formule plat + dessert',
    quantity: 1,
    amount: -discount,
  }))
}
