export const source = 'The proposed mechanism reduces memory use through selective recomputation. Experiments use a fixed training budget. This is synthetic test material, not a real research paper.';

export function pdfFixture(pages = 1) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const line = (text, x, y, size = 10) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`;
  const body = [
    'Memory is a practical constraint when training large',
    'models. This illustrative paper explores a simple',
    'question: which intermediate values should we keep,',
    'and which can be computed again when needed?',
    'We describe selective recomputation as a sequence',
    'of decisions over a fixed computational graph.',
    'The method makes the memory and compute tradeoff',
    'explicit while preserving the original objective.',
    '',
    'All content on this page is synthetic test material.',
    'The diagram demonstrates preservation of figures,',
    'rules, two-column text, and mathematical notation.'
  ];
  const stream = [
    line('PAPER LENS  /  READING STUDY', 54, 754, 8), '0.75 G 54 742 m 558 742 l S 0 G',
    line('Selective Recomputation for', 151, 700, 21), line('Memory-Efficient Learning', 163, 675, 21),
    line('Research Notes  /  A Synthetic Paper for Reader Verification', 155, 647, 9),
    line('Abstract', 54, 605, 11),
    line('We study the balance between saved activations and additional computation. This example', 54, 585, 10),
    line('demonstrates the original PDF layout, including columns, diagrams, and inline mathematics.', 54, 571, 10),
    line('Keywords: memory efficiency; selective recomputation; computational graphs', 54, 546, 9),
    line('1  Introduction', 54, 510, 12), line('2  Method', 318, 510, 12),
    ...body.map((text, i) => line(text, 54, 487 - i * 14)),
    ...body.map((text, i) => line(text, 318, 487 - i * 14)),
    '0.94 g 65 205 475 80 re f 0 g 0.65 G 65 205 475 80 re S 0 G',
    ...[85, 255, 425].map(x => `${x} 230 100 30 re S`),
    line('Input', 122, 242, 10), line('Recompute', 281, 242, 10), line('Output', 458, 242, 10),
    '185 245 m 255 245 l S 425 245 m 355 245 l S',
    line('Figure 1. An illustrative computation pipeline, rendered directly from the PDF.', 95, 185, 9),
    line('L = L_task + lambda * C_memory', 215, 141, 12),
    line(source, 20, 75, 5), line('Synthetic document - for interface verification only', 54, 39, 8),
    line('1', 300, 39, 9)
  ].join('\n');
  for (let i = 0; i < pages; i++) objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  let pdf = '%PDF-1.7\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf); pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(pdf + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
