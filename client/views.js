// Keep forms mounted across view changes so a lookup never discards a draft.
export function views(params, entries, preferred) {
  const available = entries.filter(([, , content]) => content)
  if (!available.length) return ''
  if (available.length === 1) return available[0][2]
  const selected = [params.get('view'), preferred].find(key =>
    available.some(([id]) => key === id)) || available[0][0]
  const buttons = available.map(([id, label, , count]) =>
    `<button type="button" data-view="${id}" aria-controls="panel-${id}" aria-pressed="${id === selected}">${label}${count == null ? '' : ' <span>'+count+'</span>'}</button>`).join('')
  const panels = available.map(([id, label, content]) =>
    `<div class="task-panel" id="panel-${id}" aria-label="${label}" role="region" ${id === selected ? '' : 'hidden'}>${content}</div>`).join('')
  return '<div class="view-picker" role="group" aria-label="Workspace views">'+buttons+'</div>'+panels
}

export function showView(params, key) {
  const controls = document.querySelectorAll('.view-picker button')
  if (![...controls].some(button => button.dataset.view === key)) return
  for (const button of controls) {
    const active = button.dataset.view === key
    button.setAttribute('aria-pressed', String(active))
    document.getElementById(button.getAttribute('aria-controls')).hidden = !active
  }
  params.set('view', key)
  const route = location.hash.split('?')[0] || document.querySelector('nav [aria-current]').hash
  history.replaceState(null, '', route+'?'+params)
}
