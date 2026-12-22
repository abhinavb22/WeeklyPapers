/** A PDF with a few lines of text, the same on every page, optionally rotated and cropped. info: entries for its metadata, "/Title (…)". */
export function makePdf(page = '/MediaBox [0 0 400 300]', pages = 1, lines = ['Hello brave world', 'Second line here'], info = ''): Uint8Array {
  const content = `BT /F1 20 Tf 50 200 Td ${lines.map((l) => `(${l}) Tj`).join(' 0 -40 Td ')} ET`
  const onePage = `<< /Type /Page /Parent 2 0 R ${page} /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${i ? 5 + i : 3} 0 R`).join(' ')}] /Count ${pages} >>`,
    onePage,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...Array<string>(pages - 1).fill(onePage),
    ...(info ? [`<< ${info} >>`] : []),
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((o, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${info && ` /Info ${objects.length} 0 R`} >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
