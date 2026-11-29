#!/usr/bin/env python3
"""Summarise test/bench/conns.sh output: python3 test/bench/report.py OUT [OUT ...]

Per image, connection count N and active share r, for each variant against the
baseline (the base segments, application load only):
  p99      application P99 latency during the variant's runs (all rounds), change
           vs baseline, and the change in the worst round
  tput     application requests / s, change vs baseline
  cpu      server CPU above baseline, CPU-seconds per run
  rss      server RSS peak during the runs, minus the baseline average (MB)
  exec     mt.conns run time P50 / P95 / max (ms)
  bytes    reply size per run (median)
Load seconds count only when fully inside a window; histogram buckets are
0.1 ms * 1.25^k (upper bounds), so the P99 is accurate to 25 %.
"""
import json, os, sys
from collections import defaultdict


def pct(h, q):
    tot = sum(h)
    if not tot:
        return None
    need, acc = q * tot, 0
    for k, c in enumerate(h):
        acc += c
        if acc >= need:
            return 0.1 * 1.25 ** k
    return 0.1 * 1.25 ** (len(h) - 1)


def load_window(secs, wins):
    h, n, cnt = [0] * 64, 0, 0
    for s in secs:
        if any(s['s'] * 1000 >= a and (s['s'] + 1) * 1000 <= b for a, b in wins):
            h = [x + y for x, y in zip(h, s['h'])]
            n += s['n']
            cnt += 1
    return h, (n / cnt if cnt else None)


def samp_window(samp, wins):
    pts = [p for p in samp if any(a <= p[0] <= b for a, b in wins)]
    if len(pts) < 2:
        return None, None, None
    cpu, dt = 0, 0   # cores = cpu usec per ms over consecutive points in the same window
    for p, q in zip(pts, pts[1:]):
        if q[0] - p[0] < 2000:
            cpu += q[1] - p[1]
            dt += q[0] - p[0]
    return (cpu / dt / 1000 if dt else None), max(p[2] for p in pts), sum(p[2] for p in pts) / len(pts)


def chg(x, b):
    return '' if x is None or not b else '%+.1f%%' % ((x / b - 1) * 100)


def main(dirs):
    print(__doc__.split('\n\n')[1].strip().replace('\n', '  \n') + '\n')
    for d in dirs:
        evs = [json.loads(l) for l in open(os.path.join(d, 'events.jsonl'))]
        runs = defaultdict(list)
        for l in open(os.path.join(d, 'variants.jsonl')):
            r = json.loads(l)
            runs[(r['N'], r['r'], r['v'])].append(r)
        samp = []
        for l in open(os.path.join(d, 'samp.txt')):
            f = l.split()
            if len(f) == 3:
                samp.append((int(f[0]), int(f[1]), int(f[2]) / 1024))
        img = evs[0]['img']
        print('### %s\n' % img)
        print('| N | r | conns / active | variant | P99 ms | ΔP99 / worst round | req/s | Δtput | CPU s/run | ΔRSS MB | exec P50/P95/max ms | bytes/run |')
        print('|---|---|---|---|---|---|---|---|---|---|---|---|')
        combos = []
        for e in evs:
            if e['ev'] == 'setup':
                combos.append(e)
        for su in combos:
            N, r = su['N'], su['r']
            lf = os.path.join(d, 'load-%s-%s.jsonl' % (N, r))
            secs = list({d['s']: d for d in (json.loads(l) for l in open(lf))}.values()) if os.path.exists(lf) else []
            bw = [(e['start'], e['end']) for e in evs if e['N'] == N and e['r'] == r and e['ev'] in ('base', 'base1', 'base2')]
            bh, btp = load_window(secs, bw)
            bp99 = pct(bh, 0.99)
            bcpu, _, brss = samp_window(samp, bw)
            print('| %d | %s | %s / %s | base | %s | | %s | | | | | |' % (N, r, su.get('conns'), su.get('active'),
                  '%.2f' % bp99 if bp99 else '-', '%.0f' % btp if btp else '-'))
            for v in ('old', 'A', 'B', 'C'):
                rs = runs.get((N, r, v))
                if not rs:
                    continue
                byr = defaultdict(list)
                for x in rs:
                    byr[x.get('round', 0)].append(x)
                w = [(min(x['start'] for x in g), max(x['end'] for x in g)) for g in byr.values()]
                h, tp = load_window(secs, w)
                p99 = pct(h, 0.99)
                worst = max((pct(load_window(secs, [x])[0], 0.99) or 0) for x in w)
                cpu, rpk, _ = samp_window(samp, w)
                span = sum(b - a for a, b in w) / 1000
                cpr = (cpu - bcpu) * span / len(rs) if cpu is not None and bcpu is not None else None
                ms = sorted(x['ms'] for x in rs)
                p95 = ms[min(len(ms) - 1, int(0.95 * len(ms)))]
                by = sorted(x['bytes'] for x in rs)[len(rs) // 2]
                print('| | | | %s (%d) | %s | %s / %s | %s | %s | %s | %s | %d / %d / %d | %s |' % (
                    v, len(rs), '%.2f' % p99 if p99 else '-', chg(p99, bp99), chg(worst, bp99) or '-', '%.0f' % tp if tp else '-', chg(tp, btp),
                    '%.3f' % cpr if cpr is not None else '-', '%+.0f' % (rpk - brss) if rpk and brss else '-',
                    ms[len(ms) // 2], p95, ms[-1], '{:,}'.format(by)))
        print()


main(sys.argv[1:])
