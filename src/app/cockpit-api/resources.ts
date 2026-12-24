// cockpit-api/resources.ts — server resources: memory, CPU, disk and what the kept periods take.
// /_health · /_fs

import type { Dict, Fn } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { books, ctx } from '../cockpit-core/books.js';
import { periodPath, listPeriods } from '../cockpit-core/periods.js';

export = () => {
  /** The process's OWN cgroup directory (cgroup v2, line «0::<path>» in /proc/self/cgroup).
   *  In a container it is the root /sys/fs/cgroup; under systemd it is
   *  /sys/fs/cgroup/system.slice/<name>.service — the root has NO memory.max, so before
   *  12.12.2026 the Usage page on the VPS did not see the RAM cap. If unreadable, fall back to the root as before. */
  const CG = (() => {
    try {
      const m = String(fs.readFileSync('/proc/self/cgroup', 'utf8')).match(/^0::(\S*)$/m);
      const d = path.join('/sys/fs/cgroup', m ? m[1] : '/');
      return fs.existsSync(path.join(d, 'memory.current')) ? d : '/sys/fs/cgroup';
    } catch (e) { return '/sys/fs/cgroup'; }
  })();
  /** Real pod RAM: cgroup is the number the platform uses to kill the app, rss is only the main process. */
  function measureMemory() {
    const out: Dict = { rssMb: Math.round(process.memoryUsage().rss / 1048576) };
    const readNumber = (f: any) => Number(String(fs.readFileSync(f, 'utf8')).trim());
    try {
      out.cgroupDungMb = Math.round(readNumber('/sys/fs/cgroup/memory/memory.usage_in_bytes') / 1048576);
      const limit = readNumber('/sys/fs/cgroup/memory/memory.limit_in_bytes');
      out.cgroupTranMb = limit > 1e15 ? null : Math.round(limit / 1048576);          // huge number = no cap set
    } catch (e) {
      try {
        out.cgroupDungMb = Math.round(readNumber(CG + '/memory.current') / 1048576);
        const limit = String(fs.readFileSync(CG + '/memory.max', 'utf8')).trim();   // «max» = no cap set
        out.cgroupTranMb = limit === 'max' ? null : Math.round(Number(limit) / 1048576);
      }
      catch (e2) { out.cgroup = 'unreadable'; }
    }
    return out;
  }
  /** Pod resources for the monitoring page. cgroup is the number the PLATFORM uses to kill the app; `rss` is only
   *  the main process so it is always smaller. Reads both cgroup v2 and v1 since we do not know which one the
   *  platform runs, and each keeps its numbers in different files. A missing file returns null, NEVER throws: a
   *  monitoring page must not be allowed to kill the app. */
  function measureResources() {
    const numberIn = (f: any) => Number(String(fs.readFileSync(f, 'utf8')).trim());
    const tryRead = (fn: Fn, md: any) => {
      try { const v = fn(); return (v === undefined || v === null || Number.isNaN(v)) ? md : v; }
      catch (e) { return md; }
    };
    const MB = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n / 1048576));
    const statField = (file: any, k: string) => tryRead(() => {
      const m = String(fs.readFileSync(file, 'utf8')).match(new RegExp('^' + k + ' (\\d+)', 'm'));
      return m ? Number(m[1]) : null;
    }, null);
    const mem = process.memoryUsage();
    const out: Dict = { luc: Date.now(), rssMb: MB(mem.rss), heapMb: MB(mem.heapUsed) };

    out.dungMb = tryRead(() => MB(numberIn(CG + '/memory.current')),
                    tryRead(() => MB(numberIn('/sys/fs/cgroup/memory/memory.usage_in_bytes')), null));
    const memMax = tryRead(() => numberIn(CG + '/memory.max'),
                     tryRead(() => numberIn('/sys/fs/cgroup/memory/memory.limit_in_bytes'), null));
    out.tranMb = (!memMax || memMax > 1e15) ? null : MB(memMax);      // huge number = no cap set
    out.dinhMb = tryRead(() => MB(numberIn(CG + '/memory.peak')),
                    tryRead(() => MB(numberIn('/sys/fs/cgroup/memory/memory.max_usage_in_bytes')), null));
    // The most valuable question on this page: HAS IT HIT THE CAP. cgroup v2 keeps it in `memory.events`,
    // v1 only has `failcnt`. Non-zero means the pod was at some point forced to reclaim memory — not dead, but close.
    out.chamTran = tryRead(() => statField(CG + '/memory.events', 'max'),
                      tryRead(() => numberIn('/sys/fs/cgroup/memory/memory.failcnt'), null));
    out.biGiet = statField(CG + '/memory.events', 'oom_kill');
    // CPU: the app has only 1 CPU, so "peak CPU" does NOT show as a high percentage — the percentage hits
    // the ceiling and stays there. The real signal is being throttled.
    out.cpu = {
      soLanBiBop: tryRead(() => statField(CG + '/cpu.stat', 'nr_throttled'),
                      tryRead(() => statField('/sys/fs/cgroup/cpu/cpu.stat', 'nr_throttled'), null)),
      bopMs: tryRead(() => { const u = statField(CG + '/cpu.stat', 'throttled_usec'); return u === null ? null : Math.round(u / 1000); },
                 tryRead(() => { const n = statField('/sys/fs/cgroup/cpu/cpu.stat', 'throttled_time'); return n === null ? null : Math.round(n / 1e6); }, null)),
      dungMs: tryRead(() => { const u = statField(CG + '/cpu.stat', 'usage_usec'); return u === null ? null : Math.round(u / 1000); }, null),
    };
    // This platform (measured 01.12.2026) allows reading `memory.current` and `memory.max` but NOT
    // `memory.events`, `memory.peak`, `cpu.stat` — i.e. the two most valuable numbers (has it hit the cap,
    // is the CPU throttled) cannot be had from the kernel. Record WHAT IS READABLE so the page can say plainly
    // "not readable" instead of showing a dash that viewers take for zero.
    out.docDuoc = {};
    ['memory.current', 'memory.max', 'memory.peak', 'memory.events', 'cpu.stat', 'cpu.max',
     'memory/memory.usage_in_bytes', 'memory/memory.limit_in_bytes', 'memory/memory.max_usage_in_bytes',
     'memory/memory.failcnt', 'cpu/cpu.stat'].forEach((f) => {
      out.docDuoc[f] = tryRead(() => { fs.readFileSync((f.includes('/') ? '/sys/fs/cgroup/' : CG + '/') + f, 'utf8'); return true; }, false);
    });
    return out;
  }

  // Background sampling: opening the page must show the TREND, and a peak that happens between two page
  // opens is not lost. 20 seconds × 180 samples = one hour, a few dozen KB.
  const SAMPLES: any = [];
  function takeSample() {
    try {
      const m = measureResources();
      const d = ctx.building ? ctx.building() : {};
      SAMPLES.push({ luc: m.luc, dungMb: m.dungMb, rssMb: m.rssMb,
                 soBuild: d.so || 0, datChoMb: d.mb || 0, bopMs: m.cpu.bopMs });
      if (SAMPLES.length > 180) SAMPLES.shift();
    } catch (e) { /* measurement failed: drop this sample, nothing else */ }
  }
  takeSample();
  const _memClock = setInterval(takeSample, 20000);
  if (_memClock && _memClock.unref) _memClock.unref();

  /** How much space the kept builds take — they live in WORK, i.e. RAM if WORK is on tmpfs. */
  function measureStore() {
    const out = { thuMuc: ctx.WORK, tongMb: 0, theoBaoCao: {} as Dict };
    for (const r of ctx.REPORTS) {
      let n = 0;
      for (const p of listPeriods(r.id)) {
        n += p.bytes;
        try { n += fs.statSync(`${periodPath(r.id, p.date)}.gz`).size; } catch (e) { /* not compressed yet */ }
      }
      if (n) out.theoBaoCao[r.id] = Math.round(n / 1048576) + ' MB';
      out.tongMb += n;
    }
    out.tongMb = Math.round(out.tongMb / 1048576);
    return out;
  }

  return ({ req, admin, json, p }: Dict) => {
    // Resource monitoring page: pod RAM, times the cap was hit, CPU throttling, build budget.
    if (req.method === 'GET' && p === '/_health') {
      if (!admin) { json(403, { error: 'No access.' }); return true; }
      const cutoff = ctx.BOOT_AT || Date.now();
      json(200, {
        bootLuc: ctx.vnStamp(cutoff),
        uptimePhut: Math.round((Date.now() - cutoff) / 60000),
        ram: measureResources(),
        // If the kernel does not allow reading `memory.peak`, compute the peak from the app's own samples. The difference:
        // this only sees what lands on the 20-second sampling beat, so it is a LOWER BOUND of the real
        // peak — a 5-second spike that drops back slips through. Named separately so it is not confused with the kernel's number.
        dinhMauMb: SAMPLES.reduce((a: number, x: Dict) => (x.dungMb > a ? x.dungMb : a), 0) || null,
        build: ctx.building ? ctx.building() : null,
        khoiDong: books.bootBook.dong.slice(-12),
        mau: SAMPLES,
        baoCao: ctx.REPORTS.map((r: Dict) => {
          const s = ctx.state[r.id] || {};
          return { id: r.id, phase: s.phase || '',
                   dinhMb: s.builtPeakMb || s.peakMb || null,
                   giay: s.buildSec || null, dataMb: s.dataMb || null };
        }),
      });
      return true;
    }

    // Disk diagnostics: does the pod have ANY persistent volume mounted? Read /proc/mounts, try writing to
    // the paths commonly used for volumes, and leave a marker with the boot id —
    // if the OLD marker is still there after the next deployment, that very place is persistent.
    if (req.method === 'GET' && p === '/_fs') {
      if (!admin) { json(403, { error: 'No access.' }); return true; }
      // When the PROCESS started, not when this command was called — mixing the two up makes
      // you think the pod just restarted. Same number as bootAt of /_reqlog.
      const bootAt = ctx.vnStamp(ctx.BOOT_AT || Date.now());
      const bootId = bootAt;
      const candidates = ['/data', '/var/data', '/var/lib/data', '/mnt', '/mnt/data', '/persist', '/srv', '/app/data', '/tmp', ctx.WORK];
      const seen: Dict = {};
      for (const dir of candidates) {
        if (seen[dir]) continue;
        const info: Dict = { exists: fs.existsSync(dir) };
        if (info.exists) {
          try { info.isDir = fs.statSync(dir).isDirectory(); } catch (e) { info.isDir = false; }
          try {
            const st = fs.statfsSync(dir);
            info.freeMb = Math.round((st.bavail * st.bsize) / 1048576);
            info.totalMb = Math.round((st.blocks * st.bsize) / 1048576);
          } catch (e) { info.space = 'unreadable'; }
        }
        const marker = path.join(dir, '.dixi-boot-marker');
        try { info.markerCu = fs.readFileSync(marker, 'utf8').trim().slice(0, 120); } catch (e) { info.markerCu = null; }
        try {
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(marker, `${info.markerCu ? info.markerCu + ' | ' : ''}boot ${bootId}`, 'utf8');
          info.ghiDuoc = true;
        } catch (e) { info.ghiDuoc = false; info.loi = String(e.code || e.message); }
        seen[dir] = info;
      }
      let mounts: any[] = [];
      try {
        mounts = fs.readFileSync('/proc/mounts', 'utf8').split('\n')
          .filter(l => l && !/^(proc|sysfs|devpts|tmpfs \/(dev|sys)|cgroup|mqueue|shm)/.test(l))
          .map(l => l.split(' ').slice(0, 3).join(' '))
          .slice(0, 40);
      } catch (e) { mounts = [`could not read /proc/mounts: ${e.message}`]; }
      json(200, {
        bootLuc: bootAt,
        bootId,                                      // same value, old name kept so older versions can read it
        uptimePhut: Math.round((Date.now() - (ctx.BOOT_AT || Date.now())) / 60000),
        workDir: ctx.WORK,
        dataDir: books.DATA,
        ephemeral: books.EPHEMERAL,
        huongDan: 'markerCu not null and carrying the PREVIOUS boot mark = that directory survives deployments.',
        ram: measureMemory(),
        khoKy: measureStore(),
        thuMuc: seen,
        mounts,
        envKeys: Object.keys(process.env).filter(k => /DIR|PATH|VOLUME|STORAGE|DATA|MOUNT/i.test(k)).sort(),
      });
      return true;
    }

    return false;
  };
};
