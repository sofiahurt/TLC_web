'use strict';

const { getPool } = require('../config/db');

// Empresa2.ParamTimbre: TIMBRESUTIL son los timbres UTILIZADOS. Los disponibles
// se agregan como columna calculada, así no pueden descuadrarse.
let _esquema = null;
function asegurarEsquemaTimbres() {
  if (!_esquema) {
    _esquema = getPool().then(pool => pool.request().query(`
      IF COL_LENGTH('Empresa2.ParamTimbre', 'TIMBRESDISP') IS NULL
        ALTER TABLE Empresa2.ParamTimbre ADD TIMBRESDISP AS (ISNULL(NOTIMBRES,0) - ISNULL(TIMBRESUTIL,0))
    `)).catch(e => { _esquema = null; throw e; });
  }
  return _esquema;
}

module.exports = { asegurarEsquemaTimbres };
