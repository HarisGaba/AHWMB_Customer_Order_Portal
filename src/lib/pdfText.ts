import type { jsPDF } from 'jspdf'

/**
 * Text drawn filled AND outlined in the same colour, so printed amounts come out thick and dark
 * (plain PDF "bold" prints thin on many printers). `weight` = outline width in mm.
 * The next normal doc.text() is plain again; line width and draw colour are restored.
 */
export function heavyText(doc: jsPDF, text: string | string[], x: number, y: number, options: Parameters<jsPDF['text']>[3] = {}, weight = 0.12, color: 0 | 255 = 0) {
  const lineWidth = doc.getLineWidth(), drawColor = doc.getDrawColor()
  doc.setLineWidth(weight); doc.setDrawColor(color)
  doc.text(text, x, y, { ...options, renderingMode: 'fillThenStroke' })
  doc.setLineWidth(lineWidth); doc.setDrawColor(drawColor)
}
