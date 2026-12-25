/**
 * Preload for the candidate backend: only its database, the guard and itself can be reached (shared infrastructure).
 *
 * It runs inside the candidate's own process, so it stops and records accidental traffic. It is not a boundary
 * against hostile code. The boundary is that the candidate never holds a provider key or a Railway credential.
 */
import { appendFileSync } from 'node:fs';
import dgram from 'node:dgram';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';

const allowed = new Set((process.env.ARCANOS_VALIDATION_EGRESS_ALLOW ?? '').split(',').filter(Boolean));
const hosts = new Set(['localhost', '127.0.0.1', '::1', ...[...allowed].map(item => item.slice(0, item.lastIndexOf(':')))]);
const log = process.env.ARCANOS_VALIDATION_EGRESS_LOG;
const ownPort = Number(process.env.PORT);

function deny(kind) {
  try { appendFileSync(log, kind + '\n'); } catch { /* The refusal itself must not depend on the record. */ }
  throw Object.assign(new Error('Destination is not part of this validation run'), { code: 'EGRESS_DENIED' });
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]; // net.connect() passes already normalized arguments.
  const options = first !== null && typeof first === 'object' ? first : { port: first, host: args[1] };
  const host = options.host ?? 'localhost';
  const port = Number(options.port);
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(host);
  if (options.path) return deny('pipe');
  if (!allowed.has(`${host}:${port}`) && !(loopback && port === ownPort)) return deny('socket');
  return connect.apply(this, args);
};
dgram.createSocket = () => deny('datagram');
// The modules' functions, and the methods of the Resolver objects that a program can create for itself.
for (const api of [dns, dnsPromises, dns.Resolver.prototype, dnsPromises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(api)) {
    if (typeof api[name] !== 'function' || !/^(?:lookup|lookupService|reverse|resolve.*)$/u.test(name)) continue;
    const original = api[name];
    // Node.js also "looks up" the literal address on which a server listens. That never leaves the process.
    const local = host => hosts.has(host) || name === 'lookup' && net.isIP(host) !== 0;
    api[name] = function guardedLookup(host, ...rest) { return local(host) ? original.call(this, host, ...rest) : deny('name'); };
  }
}
syncBuiltinESMExports();
