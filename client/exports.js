function csvCell(value) {
  let text = String(value ?? '')
  // Keep user-entered names and labels from running as spreadsheet formulas.
  if (typeof value === 'string' && /^[\s\uFEFF]*[=+@-]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}

function download(name, headings, rows) {
  if (!rows.length) return
  const csv = [headings, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n')
  const file = new Blob(['\uFEFF', csv, '\r\n'], { type: 'text/csv;charset=utf-8' })
  saveFile(file, name + '.csv')
}

export function saveFile(file, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = 'dharti-' + name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

const rupees = amount => (amount / 100).toFixed(2)

export function exportRecords(kind, data) {
  switch (kind) {
    case 'villages':
      return download('villages', ['Village','District','Zone','Acres per bigha','Latitude','Longitude'],
        data.villages.map(v => [v.name, v.district, v.zone, v.factor, v.latitude, v.longitude]))
    case 'bookings':
      return download('bookings', ['Ticket','Request ID','Farmer ID','Field ID','Service','Status','Rate (INR)','Unit','From','Until'],
        data.requests.flatMap(r => r.bookings.map(b => [
          b.ticket, r.id, b.farmer_id, b.field_id, b.service, b.status,
          b.rate_p == null ? '' : rupees(b.rate_p), b.unit, b.window_start_at, b.window_end_at,
        ])))
    case 'dues':
      return download('dues-' + data.report.to, ['As of','Village','Farmer','Invoice','Due date','Days overdue','Balance (INR)'],
        data.dues.map(d => [data.report.to, data.report.by_village.find(v => v.village_id === d.village_id)?.name,
          d.name, d.number, d.due_on, d.overdue_days, rupees(d.due_p)]))
    case 'invoices':
      return download('invoices', ['Invoice','Issued','Due date','Status','Total (INR)','Paid (INR)','Balance (INR)'],
        data.invoices.map(i => [i.number, i.issued_at, i.due_on, i.status, rupees(i.total_p), rupees(i.paid_p), rupees(i.due_p)]))
  }
}
