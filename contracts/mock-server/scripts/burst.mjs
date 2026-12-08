#!/usr/bin/env node
// Fire N calls in S seconds to test that the display queues announcements without overlap.
//   node scripts/burst.mjs [count=20] [withinSec=5] [--branch br_central] [--url http://localhost:8080]
import { parseArgs } from 'node:util';
const { values, positionals } = parseArgs({ allowPositionals: true, options: { url: { type: 'string', default: 'http://localhost:8080' }, branch: { type: 'string', default: 'br_central' } } });
const [count = 20, withinSec = 5] = positionals.map(Number);
const r = await fetch(`${values.url}/api/v1/_mock/burst`, { method: 'POST', body: JSON.stringify({ count, withinSec, branchId: values.branch }) });
console.log(r.status, await r.text());
