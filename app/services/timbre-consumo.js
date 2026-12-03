'use strict';

const { sql } = require('../config/db');

// ── Control de timbres (Empresa2.ParamTimbre / ParamTimbreDeta) ───────────
//
// Cada timbrado o cancelación EXITOSA ante el PAC/SAT suma 1 a TIMBRESUTIL del
// lote vigente (TIMBRESDISP es columna calculada) y agrega una fila al detalle.
// En modo prueba (TESTFEL) no se verifica ni se registra nada.
//
// Tipo en el detalle: Factura, Pago, NotaCredito, NotaDebito, Traslado y, para
// cancelaciones, el mismo con prefijo "Can" (CanFactura, CanPago, ...).

// Estado del lote vigente: se consulta ANTES de timbrar o cancelar.
async function estadoTimbres(pool) {
  const r = await pool.request().query(`SELECT TOP 1 ID_TIMBRES, TIMBRESDISP, ISNULL(AVISOTIMBRES,0) AS AVISO
    FROM Empresa2.ParamTimbre WHERE VIGENTE=1 ORDER BY FECHA DESC, ID_TIMBRES DESC`);
  const lote = r.recordset[0];
  if (!lote) {
    return { bloqueado: true, aviso: false, disponibles: 0, mensaje: 'No hay un lote de timbres vigente. No se puede timbrar ni cancelar ante el SAT.' };
  }
  const disponibles = Number(lote.TIMBRESDISP);
  if (disponibles <= 0) {
    return { bloqueado: true, aviso: false, disponibles, mensaje: 'No quedan timbres disponibles. No se puede timbrar ni cancelar ante el SAT.' };
  }
  const aviso = disponibles <= Number(lote.AVISO);
  return { bloqueado: false, aviso, disponibles, mensaje: aviso ? `Aviso: ${disponibles === 1 ? 'queda 1 timbre disponible' : `quedan ${disponibles} timbres disponibles`}.` : '' };
}

// Suma el timbre y escribe el detalle dentro de la transacción recibida, para
// que TIMBRESUTIL y el número de filas del detalle no se separen.
async function registrarEnTx(tx, { tipo, serie, idFacVen, uuid }) {
  const pedido = () => new sql.Request(tx)
    .input('tipo', sql.VarChar(20), tipo)
    .input('uuid', sql.VarChar(255), uuid || '');

  const vigente = (await pedido().query(`SELECT TOP 1 ID_TIMBRES FROM Empresa2.ParamTimbre WITH (UPDLOCK, HOLDLOCK)
    WHERE VIGENTE=1 ORDER BY FECHA DESC, ID_TIMBRES DESC`)).recordset[0];
  if (!vigente) throw new Error('no hay lote de timbres vigente');

  // Un reenvío del PAC no debe contar dos veces el mismo documento.
  const repetido = await pedido().query(`SELECT TOP 1 1 AS x FROM Empresa2.ParamTimbreDeta WHERE Tipo=@tipo AND UUID=@uuid AND @uuid<>''`);
  if (repetido.recordset[0]) return false;

  await pedido()
    .input('id', sql.Decimal(7), vigente.ID_TIMBRES)
    .input('serie', sql.VarChar(10), (serie || '').slice(0, 10) || null)
    .input('doc', sql.VarChar(20), String(idFacVen || '').slice(0, 20))
    .query(`INSERT INTO Empresa2.ParamTimbreDeta(Id_Timbres, Id_NoTimbre, Tipo, Serie, Id_FacVen, UUID, CodigoError, DesError)
            SELECT @id, ISNULL(MAX(Id_NoTimbre),0)+1, @tipo, @serie, @doc, @uuid, '', ''
              FROM Empresa2.ParamTimbreDeta WITH (UPDLOCK, HOLDLOCK) WHERE Id_Timbres=@id;
            UPDATE Empresa2.ParamTimbre SET TIMBRESUTIL = ISNULL(TIMBRESUTIL,0) + 1 WHERE ID_TIMBRES=@id;`);
  return true;
}

// Se llama justo después de que el PAC confirma el éxito. Nunca lanza error: el
// CFDI ya está timbrado/cancelado ante el SAT pase lo que pase con la bitácora.
async function registrarTimbre(pool, datos) {
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin();
    await registrarEnTx(tx, datos);
    await tx.commit();
  } catch (err) {
    try { await tx.rollback(); } catch (_) { /* ya cerrada */ }
    console.error(`registrarTimbre: NO se registró el timbre (tipo=${datos.tipo}, documento=${datos.serie || ''}${datos.idFacVen}, uuid=${datos.uuid}): ${err.message}`);
  }
}

module.exports = { estadoTimbres, registrarTimbre, registrarEnTx };
