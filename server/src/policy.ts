import type { User } from './auth.js'

// Match the HTTP method and the complete route. Unlisted endpoints stay owner-only.
const routes: Record<string,string[]> = {
  'farmers.view':['GET /farmers','GET /villages','GET /requests','GET /outbox'],
  'farmers.create':['POST /farmers'],
  'fields.create':['POST /fields'],
  'villages.manage':['POST /villages','PUT /villages/:id/location'],
  'calls.create':['POST /requests','POST /inbox/simulate-call'],
  'bookings.create':['POST /requests/:id/bookings'],
  'bookings.cancel':['POST /bookings/:id/cancel'],
  'dispatch.view':['GET /dispatch','GET /recovery'],
  'equipment.view':['GET /dispatch'],
  'dispatch.assign':['POST /dispatch/preview','POST /dispatch/auto-match','POST /dispatch/confirm'],
  'dispatch.rain':['POST /dispatch/rain','POST /dispatch/rain-shift'],
  'invoices.view':['GET /invoices','GET /invoices/:id','GET /upi-qr'],
  'payments.collect':['POST /invoices/:id/payments'],
  'khata.manage':['POST /invoices/:id/khata','POST /invoices/:id/reminder','PATCH /invoices/:id/due'],
  'disputes.view':['GET /disputes'],
  'disputes.accept':['POST /segments/:id/accept'],
  'insights.view':['GET /map','POST /copilot/query'],
  'jobs.view':['GET /jobs','GET /media/:id'],
  'jobs.all':['GET /jobs','GET /job-operators'],
  'jobs.start':['POST /assignments/:id/start'],
  'jobs.finish':['POST /segments/:id/finish'],
  'jobs.photos':['POST /media'],
  'jobs.fuel':['POST /segments/:id/diesel'],
  'jobs.breakdown':['POST /segments/:id/breakdown'],
  'inventory.view':['GET /store','GET /borrowers','GET /tools/:id/qr'],
  'parts.create':['POST /parts'],
  'parts.update':['PATCH /parts/:id'],
  'rentals.issue':['POST /rentals'],
  'rentals.return':['POST /rentals/:id/return'],
  'repairs.create':['POST /repairs'],
  'repairs.resolve':['POST /repairs/:id/resolve'],
  'equipment.create':['POST /assets'],
  'operators.create':['POST /operators'],
  'reports.view':['GET /reports/owner','GET /reports/dues'],
  'claims.manage':['POST /claims','PATCH /claims/:id'],
  'instalments.manage':['POST /emis','POST /emis/:id/pay'],
  'audit.view':['GET /audit'],
}

export function permits(user:User, route:string) {
  if (user.role==='OWNER') return true
  if (['GET /auth/me','POST /auth/logout','PATCH /auth/password','GET /access','POST /access/requests'].includes(route)) return true
  const normalized = route.replace(/\/\d+(?=\/|$)/g,'/:id')
  if (['GET /users','PUT /access/users/:id','POST /access/requests/:id/review'].includes(normalized))
    return user.role==='ADMIN'
  if (route==='POST /copilot/parse-booking')
    return user.permissions.includes('farmers.view') && user.permissions.includes('bookings.create')
  return user.permissions.some(code => routes[code]?.includes(normalized))
}
