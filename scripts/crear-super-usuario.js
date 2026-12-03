// Define (o cambia) la contraseña del super usuario y la guarda cifrada en .env.
//   node scripts/crear-super-usuario.js
// Después hay que reiniciar el servidor.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { generarHash } = require('../app/config/super-usuario');

const USUARIO = 'R4Z13L';
const rutaEnv = path.join(__dirname, '..', '.env');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let oculto = false;
const escribir = rl._writeToOutput.bind(rl);
rl._writeToOutput = s => { if (!oculto) escribir(s); };

const preguntar = texto => new Promise(resolve => {
  rl.question(texto, r => { oculto = false; process.stdout.write('\n'); resolve(r); });
  oculto = true;
});

(async () => {
  const p1 = await preguntar(`Contraseña nueva para ${USUARIO}: `);
  const p2 = await preguntar('Repítela: ');
  rl.close();
  if (p1.length < 8) { console.error('Debe tener al menos 8 caracteres.'); process.exit(1); }
  if (p1 !== p2) { console.error('Las contraseñas no coinciden.'); process.exit(1); }

  const actual = fs.existsSync(rutaEnv) ? fs.readFileSync(rutaEnv, 'utf8') : '';
  const lineas = actual.split(/\r?\n/).filter(l => !/^\s*SUPER_(USUARIO|PASSWORD_HASH)\s*=/.test(l));
  while (lineas.length && !lineas[lineas.length - 1].trim()) lineas.pop();
  lineas.push(`SUPER_USUARIO=${USUARIO}`, `SUPER_PASSWORD_HASH=${generarHash(p1)}`);
  fs.writeFileSync(rutaEnv, lineas.join('\n') + '\n', 'utf8');
  console.log('Listo. Reinicia el servidor para que tome el cambio.');
})();
