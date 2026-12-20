import { saveFile } from './exports.js'

export function lineDetail(line,money){
  const unit={HOUR:'h',ACRE:'ac',DAY:'day'}[line.unit]
  const units=unit==='day' && Number(line.qty)!==1?'days':unit
  const quantity=Number(line.qty).toLocaleString('en-IN',{maximumFractionDigits:8})
  return line.asset_code+' · '+quantity+' '+units+' × '+money(line.rate_p)
}

export function machineUsage(machine){
  if(machine.utilization_pct==null)return ''
  return ' · '+Number(machine.worked_hours)+' h · '+Number(machine.utilization_pct)+'% used'
}

// Draw with the browser's fonts so village and farmer names can use local scripts.
function drawPages(title, subtitle, rows) {
  const canvas = document.createElement('canvas')
  canvas.width = 1190
  canvas.height = 1684
  const ctx = canvas.getContext('2d')
  const pages = []
  let y
  function startPage() {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#164223'
    ctx.font = 'bold 44px sans-serif'
    ctx.fillText('Dharti Ops', 78, 108)
    ctx.font = 'bold 34px sans-serif'
    ctx.fillText(title, 78, 184, 1020)
    ctx.font = '28px sans-serif'
    ctx.fillText(subtitle, 78, 234, 1020)
    ctx.fillText('Page ' + (pages.length + 1), 960, 1600)
    y = 290
  }
  function finishPage() {
    const encoded = canvas.toDataURL('image/jpeg', 0.95).split(',')[1]
    pages.push(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)))
  }
  startPage()
  for (const [label, value] of rows) {
    const lines = []
    for (const paragraph of String(label).split('\n')) {
      lines.push('')
      for (const word of paragraph.split(/\s+/)) {
        const line = (lines.at(-1) + ' ' + word).trim()
        if (lines.at(-1) && ctx.measureText(line).width > 675) lines.push(word)
        else lines[lines.length - 1] = line
      }
    }
    if (y + lines.length * 40 + 35 > 1540) {
      finishPage()
      startPage()
    }
    ctx.fillStyle = '#c1c9be'
    ctx.fillRect(78, y, 1034, 2)
    ctx.fillStyle = '#1e1b15'
    ctx.textAlign = 'right'
    ctx.fillText(value, 1112, y + 46, 340)
    ctx.textAlign = 'left'
    for (const line of lines) {
      ctx.fillText(line, 78, y + 46, 675)
      y += 40
    }
    y += 35
  }
  finishPage()
  return pages
}

// Each A4 page has one JPEG and a short drawing command. Offsets count bytes.
export function pdfFile(pages) {
  const chunks = []
  const offsets = [0]
  const encoder = new TextEncoder()
  let size = 0
  function append(content) {
    const bytes = typeof content === 'string' ? encoder.encode(content) : content
    chunks.push(bytes)
    size += bytes.length
  }
  function object(body, stream) {
    offsets.push(size)
    append(offsets.length - 1 + ' 0 obj\n<< ' + body)
    if (stream) {
      append(' /Length ' + stream.length + ' >>\nstream\n')
      append(stream)
      append('\nendstream')
    } else append(' >>')
    append('\nendobj\n')
  }
  append('%PDF-1.4\n')
  object('/Type /Catalog /Pages 2 0 R')
  const refs = pages.map((_, index) => (3 + index * 3) + ' 0 R')
  object('/Type /Pages /Count ' + pages.length + ' /Kids [' + refs.join(' ') + ']')
  for (const image of pages) {
    const id = offsets.length
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Image ${id+1} 0 R >> >> /Contents ${id+2} 0 R`)
    object('/Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', image)
    object('', encoder.encode('q 595 0 0 842 0 0 cm /Image Do Q'))
  }
  const xref = size
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10,'0') + ' 00000 n \n')
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(chunks, {type:'application/pdf'})
}

export function saveReport(kind, {invoice, report}, money, time) {
  if (kind === 'receipt') {
    const rows = [
      ['Farmer', invoice.farmer],
      ...invoice.lines.map(line => [line.label + ' · ' + lineDetail(line,money), money(line.amount_p)]),
      ...invoice.lines.filter(l=>l.segment_id).map(l=>[Number(l.engine_hours)+' meter h, '+Number(l.acres)+' acres',l.stuck_min+' min excluded']),
      ['GST',invoice.tax_p?money(invoice.tax_p):money(0)+' (Exempt)'],
      ['Total', money(invoice.total_p)],
      ...invoice.payments.map(p => [p.method + ' · ' + time(p.paid_at), money(p.amount_p)]),
      ['Paid', money(invoice.paid_p)],
      ['Balance due · ' + invoice.due_on, money(invoice.due_p)],
    ]
    saveFile(pdfFile(drawPages('Receipt · ' + invoice.number, invoice.status + ' · ' + invoice.issued_at.slice(0,10), rows)), 'receipt-' + invoice.id + '.pdf')
    return
  }
  const net = report.by_machine.reduce((sum,m) => sum + m.revenue_less_diesel_repairs_p, 0)
  const rows = [
    ['Billed', money(report.billed_p)], ['Collected', money(report.collected_p)],
    ['Outstanding', money(report.outstanding_p)], ['Revenue less diesel and repairs', money(net)],
    ['Village balances at period end', ''],
    ...report.by_village.map(v => [v.name, money(v.due_p)]),
    ['Machine performance', 'After direct costs'],
    ...report.by_machine.map(m=>[
      m.code+machineUsage(m)+'\nBilled '+money(m.revenue_p)+' · Diesel '+money(m.diesel_p)+' · Repairs '+money(m.repair_p),
      money(m.revenue_less_diesel_repairs_p)
    ]),
  ]
  saveFile(pdfFile(drawPages('Owner report', report.from + ' to ' + report.to + ' (IST)', rows)), 'report-' + report.from + '-' + report.to + '.pdf')
}
