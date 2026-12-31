import csv, sys
path = sys.argv[1]
rows = []
with open(path, encoding='utf-8-sig') as f:
    for r in csv.DictReader(f):
        if r['timestamp_ms'].isdigit():
            rows.append((int(r['timestamp_ms'])/1000, float(r['ws_mb']), float(r['private_mb']), int(r['chrome_processes']), r['top_process'], float(r['top_mb'])))
print('samples', len(rows))
if rows:
    print('initial', rows[0])
    print('peak private', max(rows, key=lambda x: x[2]))
    print('peak ws', max(rows, key=lambda x: x[1]))
    print('last', rows[-1])
    steps = {}
    for t, ws, pr, c, top, tm in rows:
        b = int(t // 5) * 5
        steps[b] = max(steps.get(b, 0), pr)
    print('private MB per 5s:', {k: round(v, 1) for k, v in sorted(steps.items())})