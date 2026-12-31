import csv
rows = []
with open('qa/results/mem-9334.csv', encoding='utf-8-sig') as f:
    for r in csv.DictReader(f):
        if r['timestamp_ms'].isdigit(): rows.append((int(r['timestamp_ms'])/1000, float(r['memory_mb']), int(r['process_count'])))
print('samples', len(rows))
if rows:
    mx = max(rows, key=lambda x: x[1])
    print('peak', round(mx[1],1), 'MB at', round(mx[0],1), 's, processes', mx[2])
    last = rows[-1]
    print('last', round(last[1],1), 'MB at', round(last[0],1), 's, processes', last[2])
    print('timeline (10s buckets max):')
    buckets = {}
    for t, m, c in rows:
        b = int(t // 10) * 10
        buckets[b] = max(buckets.get(b, 0), m)
    for b in sorted(buckets): print(f'  {b:4d}s  {buckets[b]:7.1f} MB')