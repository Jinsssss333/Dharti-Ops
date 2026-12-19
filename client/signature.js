// Use a fixed backing resolution so the stored signature is independent of screen density.
export function signaturePad(canvas) {
  const pen = canvas.getContext('2d')
  pen.lineWidth = 3
  pen.lineCap = 'round'
  pen.strokeStyle = '#153e2e'
  const point = event => {
    const rect = canvas.getBoundingClientRect()
    return [(event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height]
  }
  canvas.onpointerdown = event => {
    if (!event.isPrimary) return
    canvas.setPointerCapture(event.pointerId)
    pen.beginPath()
    pen.moveTo(...point(event))
  }
  canvas.onpointermove = event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return
    pen.lineTo(...point(event))
    pen.stroke()
    canvas.dataset.signed = 'yes'
  }
  canvas.nextElementSibling.onclick = () => {
    pen.clearRect(0,0,canvas.width,canvas.height)
    delete canvas.dataset.signed
  }
}
