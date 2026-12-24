// change-numbers.mts — the figures of the published report next to those of a draft (changereview.js), in a process of its own: unpacking two
// report files would hold up everybody else. Started by draftreview.js. In: the job as JSON on stdin. Out: the result as one line of JSON.

import type { Dict } from '../types/core.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const exportx = require('./exportx.js');
const review = require('./changereview.js');

let text = '';
for await (const part of process.stdin) text += part;
const job = JSON.parse(text);
const side = (s: Dict) => ({ spec: s.spec, readAt: s.readAt, sets: exportx.datasets(s.file) });
process.stdout.write('\n' + JSON.stringify(review.numbers(side(job.a), side(job.b), job.changes)) + '\n');
