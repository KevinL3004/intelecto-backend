import { SMTPServer } from 'smtp-server';
import fs from 'node:fs';
let n = 0;
const s = new SMTPServer({
  authOptional: false,
  disabledCommands: ['STARTTLS'],
  allowInsecureAuth: true,
  onAuth(auth, _s, cb) {
    auth.username === 'prueba' && auth.password === 'clave-prueba' ? cb(null, { user: 'prueba' }) : cb(new Error('auth'));
  },
  onRcptTo(addr, _s, cb) {
    if (addr.address.startsWith('rebota')) { const e = new Error('Buzón inexistente'); e.responseCode = 550; return cb(e); }
    cb();
  },
  onData(stream, sess, cb) {
    let raw = '';
    stream.on('data', (d) => (raw += d));
    stream.on('end', () => {
      fs.writeFileSync(`buzon/${++n}.eml`, raw);
      console.log('recibido', sess.envelope.rcptTo.map((r) => r.address).join(','));
      cb();
    });
  },
});
s.listen(2525, () => console.log('smtp en 2525'));
