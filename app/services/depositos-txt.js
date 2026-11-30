'use strict';

// ── TXT de Autorización de Depósitos del día ────────────────────────────────
// Texto listo para copiar y pegar: los títulos van entre asteriscos (*negritas*).
// Por cada operador: su nombre y, por cada solicitud autorizada, el monto con sus conceptos y la Carta Porte.

const dinero = v => Number(v || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const trim = v => (v == null ? '' : String(v).trim());

// filas: solicitudes autorizadas (con ID_OPERADOR, OPERADOR, Serie, CartaPorte, Total y un campo por concepto).
// fechaMx: 'dd/mm/yyyy'. Devuelve string.
function generarAutorizacionTXT(filas, conceptos, fechaMx) {
  const porOperador = new Map();
  for (const x of filas) {
    const k = `${x.ID_OPERADOR}|${trim(x.OPERADOR)}`;
    if (!porOperador.has(k)) porOperador.set(k, { nombre: trim(x.OPERADOR), filas: [] });
    porOperador.get(k).filas.push(x);
  }
  const grupos = [...porOperador.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

  const out = [`*Autorización de Depositos del día ${fechaMx}*`, ''];
  if (!grupos.length) out.push('No hay depósitos autorizados para esta fecha.');
  let total = 0;
  for (const g of grupos) {
    out.push(`*${g.nombre}*`);
    for (const x of g.filas) {
      const det = conceptos.filter(c => Number(x[c]) > 0).map(c => `${c} ${dinero(x[c])}`).join(', ');
      total += Number(x.Total) || 0;
      out.push(`${dinero(x.Total)}${det ? ` (${det})` : ''}`);
      out.push(`Carta Porte: ${trim(x.Serie)}-${trim(x.CartaPorte)}`);
    }
    out.push('');
  }
  if (grupos.length) out.push(`*Total autorizado: ${dinero(total)}*`);
  return out.join('\r\n') + '\r\n';
}

module.exports = { generarAutorizacionTXT };
