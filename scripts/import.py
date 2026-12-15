"""Run from worker/ after migrations. Imports into an empty DB only."""
import sqlite3, subprocess, tempfile, sys, json
from pathlib import Path

tables = 'households members items shopping inv_log events messages chores menus week_plans'.split()
def counts():
    query = 'SELECT '+','.join(f'(SELECT count(*) FROM {t}) AS {t}' for t in tables)
    result = subprocess.check_output(['npx','wrangler','d1','execute','DB','--remote','--json','--command',query])
    return json.loads(result)[0]['results'][0]

def export(db, out):
    expected = {}
    db.execute('BEGIN')
    for t in tables:
        cols = [r[1] for r in db.execute(f'PRAGMA table_info({t})')]
        if not cols:
            expected[t]=0
            continue
        names = ','.join(f'"{c}"' for c in cols)
        expected[t]=0
        for row in db.execute(f'SELECT {names} FROM {t}'):
            # Hex preserves newlines, quotes, semicolons and NUL in SMS text.
            values = ','.join("CAST(X'%s' AS TEXT)" % v.encode().hex() if isinstance(v,str)
                              else 'NULL' if v is None else str(v) for v in row)
            out.write(f'INSERT INTO {t} ({names}) VALUES ({values});\n')
            expected[t]+=1
    db.rollback()
    return expected

if __name__ == '__main__':
    path=Path(sys.argv[1] if len(sys.argv)>1 else '../data/household.db').resolve()
    if any(counts().values()):
        sys.exit('Refusing to overwrite nonempty D1')
    with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as db, tempfile.NamedTemporaryFile('w',suffix='.sql') as out:
        expected=export(db,out)
        out.flush()
        result=subprocess.run(['npx','wrangler','d1','execute','DB','--remote','--yes','--file',out.name],capture_output=True)
        if result.returncode: sys.exit('D1 import failed')
    actual=counts()
    print('D1 row counts:', actual)
    if expected!=actual: sys.exit('Source counts differ')
    print('All source counts match')
