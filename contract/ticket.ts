export type Line = {
  id: number
  dish: string
  quantity: number
  note: string | null
  struck?: boolean
  mark?: string | null // texte court affiché à côté de la ligne
}

export type Banner = { level: 'alert' | 'info'; text: string }

export type TicketStatus = 'todo' | 'in-progress' | 'ready' | 'served'

export type Ticket = {
  id: number
  number: number // numéro d'envoi
  table: number
  status: TicketStatus
  lines: Line[]
  banner?: Banner | null
}

export type BoardLine = { dishId: number; dish: string; remaining: number; soldOut: boolean }

// GET  /api/kitchen/tickets                   → Ticket[], dans l'ordre d'affichage ; jamais de ticket « served »
// POST /api/kitchen/tickets/:id/advance       → Ticket, ou 404 / 409 { error: string } ; corps facultatif { expected: 'advance' | 'remove' } : le bouton lu à l'écran
// POST /api/kitchen/tickets/:id/seen          → Ticket, ou 404 / 409 { error: string } ; corps facultatif { text } : le bandeau lu à l'écran
// GET  /api/kitchen/board                     → BoardLine[]
// POST /api/kitchen/board/:dishId/sell-out    → BoardLine[], ou 404 / 409 { error: string }
