export function locationValues(form) {
  const { district, pin } = form.elements
  const value = pin.value.trim()
  const point = value.split(',').map(n => n.trim())
  const valid = point.length === 2 && point.every(n => /^[-+]?\d+(\.\d+)?$/.test(n))
    && Math.abs(Number(point[0])) <= 90 && Math.abs(Number(point[1])) <= 180
  if (value && !valid) throw Error('Check the map pin. Paste latitude, longitude or leave it blank.')
  return {
    district: district.value.trim() || null,
    latitude: value ? Number(point[0]) : null,
    longitude: value ? Number(point[1]) : null,
  }
}

export function showMap(form) {
  const preview = form.querySelector('.preview')
  preview.replaceChildren()
  try {
    const { district, latitude, longitude } = locationValues(form)
    const name = form.elements.namedItem('name').value.trim()
    if (!name) throw Error('Enter a village name first.')
    const search = latitude == null ? [name, district, 'India'].filter(Boolean).join(', ') : [latitude, longitude].join(',')
    const query = encodeURIComponent(search)
    const map = document.createElement('iframe')
    map.title = 'Map of ' + name
    map.src = 'https://www.google.com/maps?q=' + query + '&output=embed'
    map.referrerPolicy = 'strict-origin-when-cross-origin'
    const link = document.createElement('a')
    link.href = 'https://www.google.com/maps/search/?api=1&query=' + query
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = 'Open in Google Maps ↗'
    const hint = document.createElement('p')
    hint.textContent = latitude == null
      ? 'Check the district. To save an exact spot, paste its coordinates in Map pin.'
      : 'This pin will be stored when you save.'
    preview.append(map, link, hint)
  } catch (error) {
    preview.textContent = error.message
  }
}
