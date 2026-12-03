'use strict';

// Super usuario: vive FUERA de la base de datos (variables de entorno), para que
// ningún administrador pueda cambiarle la contraseña desde Usuarios ni asignarse
// su acceso desde Seguridad. Se configura con scripts/crear-super-usuario.js.
const crypto = require('crypto');

const nombre = () => (process.env.SUPER_USUARIO || '').trim();

function generarHash(password) {
  const sal = crypto.randomBytes(16);
  return `${sal.toString('hex')}:${crypto.scryptSync(password, sal, 64).toString('hex')}`;
}

// ¿El nombre capturado en el login es el del super usuario configurado?
function esNombreSuper(capturado) {
  const n = nombre();
  return !!n && !!process.env.SUPER_PASSWORD_HASH
    && String(capturado || '').trim().toUpperCase() === n.toUpperCase();
}

// La contraseña sí distingue mayúsculas y minúsculas.
function passwordValido(password) {
  const [sal, hash] = (process.env.SUPER_PASSWORD_HASH || '').trim().split(':');
  if (!sal || !hash) return false;
  const esperado = Buffer.from(hash, 'hex');
  const real = crypto.scryptSync(String(password || ''), Buffer.from(sal, 'hex'), 64);
  return esperado.length === real.length && crypto.timingSafeEqual(esperado, real);
}

// id 0: no existe en dbo.UsuariosWeb (los reales empiezan en 1).
const datosSesion = () => ({
  id: 0,
  nombre: nombre(),
  apellido: '',
  serie: 'CUA',
  isAdmin: true,
  isSuper: true,
  permisos: [],
});

module.exports = { generarHash, esNombreSuper, passwordValido, datosSesion };
