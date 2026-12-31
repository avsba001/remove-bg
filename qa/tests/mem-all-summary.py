import csv, os
for f in ['qa/results/mem-detail-9334.csv','qa/results/mem-detail-9337.csv']:
    rows=[]
    with open(f, encoding='utf-8-sig') as fh:
        for r in csv.DictReader(fh):
            if r['timestamp_ms'].isdigit(): rows.append((int(r['timestamp_ms'])/1000, float(r['ws_mb']), float(r['private_mb']), int(r['chrome_processes']), r['top_process'], float(r['top_mb'])))
    if not rows: continue
    print('===', f)
    print('initial', rows[0]); print('peak private', max(rows, key=lambda x:x[2])); print('last', rows[-1])
    buckets={}
    for t,ws,pr,c,top,tm in rows:
        b=int(t//10)*10; buckets[b]=max(buckets.get(b,0),pr)
    print('private MB per 10s:', {k: round(v,1) for k,v in sorted(buckets.items())})