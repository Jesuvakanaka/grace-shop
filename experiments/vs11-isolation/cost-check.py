#!/usr/bin/env python3
"""ZP-976: checks docs/architecture/vyra-hosting-costs.xlsx without trusting its formulas, and writes its typed-in numbers as CSV.

  python3 experiments/vs11-isolation/cost-check.py            # check
  python3 experiments/vs11-isolation/cost-check.py --export   # check, then write docs/architecture/vyra-cost-inputs.csv

It reads the numbers a person typed in (Prices, Assumptions), works the hosting totals out again here in plain Python, and compares them
with what the workbook shows. It also counts the formulas and looks for any cell showing an error. Needs openpyxl. The workbook must have
been opened and saved by a spreadsheet program (or recalc.py), so that it holds its results."""
import csv, math, os, sys
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__)); BOOK = os.path.join(HERE, '../../docs/architecture/vyra-hosting-costs.xlsx'); OUT = os.path.join(HERE, '../../docs/architecture/vyra-cost-inputs.csv')
shown = openpyxl.load_workbook(BOOK, data_only=True); typed = openpyxl.load_workbook(BOOK)
bad = []

formulas = errors = empty = 0
for s in typed:
    for row in s.iter_rows():
        for c in row:
            if isinstance(c.value, str) and c.value.startswith('='):
                formulas += 1; v = shown[s.title][c.coordinate].value
                if v is None: empty += 1
                if isinstance(v, str) and v.startswith('#'): errors += 1; bad.append(f'{s.title}!{c.coordinate} shows {v}')
print(f'{formulas} formulas, {errors} showing an error, {empty} without a result')
if empty: bad.append('some formulas have no result: open and save the workbook in a spreadsheet program first')

P, A, H = shown['Prices'], shown['Assumptions'], shown['Hosting']
num = lambda v: v if isinstance(v, (int, float)) else 0.0
price = {col: {r: num(P[f'{col}{r}'].value) for r in range(4, 18)} for col in 'BCD'}
websites, visits, mb, photo_gb, db_gb, per_db, per_second, busiest, standby = (A[f'B{r}'].value for r in range(4, 13))

def hosting(col, n):
    p = price[col]; dbs = math.ceil(n / per_db); programs = max(1, math.ceil(n * websites * visits / 30 * busiest / 3600 / per_second)); gb = n * websites * visits * mb / 1024
    database = dbs * (p[14] if standby == 1 else p[4]) + max(10 * dbs, n * db_gb) * (p[5] * (1 + standby) + p[6])
    return database + programs * (p[7] + p[8] * p[9]) + p[10] + n * photo_gb * p[13] + max(0, gb - p[12]) * p[11]

for name, col, row in (('Google', 'B', 14), ('Amazon', 'C', 22), ('Microsoft', 'D', 30)):
    line = []
    for c in 'BCDEF':
        n = H[f'{c}4'].value; mine = hosting(col, n); theirs = H[f'{c}{row}'].value; line.append(f'{n}: {mine:,.2f}')
        if theirs is None or abs(mine - theirs) > 0.005: bad.append(f'{name}, {n} businesses: worked out {mine:.2f}, the workbook shows {theirs}')
    print(f'{name:10} a month, by businesses  ' + '   '.join(line))

# The two ways the one Google server is prepared: sleeping when idle (the approved "about $72") and always running (the Hosting sheet).
T, tw = shown['Two Google set-ups'], {}
for col in 'BC':
    n, hours, core, memory, gb, per_visit, million = (num(T[f'{col}{r}'].value) for r in range(4, 11)); p = price['B']
    lines = [p[4], max(10, n * db_gb) * (p[5] + p[6]), hours * 3600 * 365 / 12 * (core + memory * gb), n * websites * visits * per_visit / 1e6 * million, n * photo_gb * p[13], max(0, n * websites * visits * mb / 1024 - p[12]) * p[11]]
    tw[col] = sum(lines)
    for r, mine in zip(range(13, 19), lines):
        if abs(mine - num(T[f'{col}{r}'].value)) > 0.005: bad.append(f'Two Google set-ups!{col}{r}: worked out {mine:.2f}, the workbook shows {T[f"{col}{r}"].value}')
    if abs(tw[col] - T[f'{col}19'].value) > 0.005: bad.append(f'Two Google set-ups!{col}19: worked out {tw[col]:.2f}, the workbook shows {T[f"{col}19"].value}')
if abs(tw['C'] - hosting('B', 1)) > 0.005: bad.append(f'always running here ({tw["C"]:.2f}) is not the Hosting sheet for one business ({hosting("B", 1):.2f})')
print(f'Google, one business: sleeping when idle {tw["B"]:,.2f} (busy {T["B5"].value} hours a day, not measured; the plan said {T["B20"].value}), always running {tw["C"]:,.2f}; the difference {tw["C"] - tw["B"]:,.2f} is the program server alone')

# Price scenarios (ZP-1671): infrastructure for 1, 2, 5, 10 and 20 customers on the sleeping server, and what five prices leave.
S = shown['Price scenarios']; fee, h1, hadd = S['B4'].value, S['B5'].value, S['B6'].value; p = price['B']
core, memory, gb, per_visit, million = (num(T[f'B{r}'].value) for r in range(6, 11)); core_on, memory_on = num(T['C6'].value), num(T['C7'].value)
def infra(n):
    month = 3600 * 365 / 12; dbs = math.ceil(n / per_db)
    program = min(min(24, h1 + (n - 1) * hadd) * month * (core + memory * gb), 24 * month * (core_on + memory_on * gb))
    return program + dbs * p[4] + max(10 * dbs, n * db_gb) * (p[5] + p[6]) + n * websites * visits * per_visit / 1e6 * million + n * photo_gb * p[13] + max(0, n * websites * visits * mb / 1024 - p[12]) * p[11]
monthly = [54, 60, 558 / 12, 90, infra(1) / (1 - fee)]
print('Customers                 ' + ''.join(f'{n:>10}' for n in (1, 2, 5, 10, 20)) + '   needed to pay the infrastructure')
print('Infrastructure a month    ' + ''.join(f'{infra(n):>10,.2f}' for n in (1, 2, 5, 10, 20)))
for c, n in zip('EFGHI', (1, 2, 5, 10, 20)):
    if abs(infra(n) - S[f'{c}12'].value) > 0.005: bad.append(f'Price scenarios!{c}12: worked out {infra(n):.2f}, the workbook shows {S[f"{c}12"].value}')
for i, m in enumerate(monthly):
    r = 16 + i; need = next((n for n in range(1, 24) if n * m * (1 - fee) >= infra(n) - 1e-9), 'more than 23'); line = []
    if abs(m - S[f'B{r}'].value) > 0.005: bad.append(f'Price scenarios!B{r}: expected {m:.2f}, the workbook shows {S[f"B{r}"].value}')
    if need != S[f'D{r}'].value: bad.append(f'Price scenarios!D{r}: worked out {need}, the workbook shows {S[f"D{r}"].value}')
    for c, n in zip('EFGHI', (1, 2, 5, 10, 20)):
        left = n * m * (1 - fee) - infra(n); line.append(f'{left:>10,.2f}')
        if abs(left - S[f'{c}{r}'].value) > 0.005: bad.append(f'Price scenarios!{c}{r}: worked out {left:.2f}, the workbook shows {S[f"{c}{r}"].value}')
    print(f'{"ABCDE"[i]} at {m:6.2f} a month: left ' + ''.join(line) + f'   {need}')

pilot = shown['Pilot']
for col, want in (('B', 12 * (30 + 30 * 0.8) + 100), ('C', 12 * 60 + 100)):
    if abs(pilot[f'{col}7'].value - want) > 0.005: bad.append(f'Pilot!{col}7 shows {pilot[f"{col}7"].value}, worked out {want}')
print(f'Pilot, money in over 12 months: {pilot["B7"].value:,.0f} and {pilot["C7"].value:,.0f}')

if '--export' in sys.argv and not bad:
    with open(OUT, 'w', newline='') as f:
        out = csv.writer(f); out.writerow(['sheet', 'cell', 'what', 'for', 'value', 'source or reason'])
        for r in range(4, P.max_row + 1):
            if P[f'A{r}'].value is None: continue
            for col in 'BCD': out.writerow(['Prices', f'{col}{r}', P[f'A{r}'].value, P[f'{col}3'].value, P[f'{col}{r}'].value, P[f'E{r}'].value])
        for r in range(4, A.max_row + 1):
            if A[f'A{r}'].value is not None: out.writerow(['Assumptions', f'B{r}', A[f'A{r}'].value, '', A[f'B{r}'].value, A[f'C{r}'].value])
        for r in range(4, 11):
            for col in 'BC': out.writerow(['Two Google set-ups', f'{col}{r}', T[f'A{r}'].value, T[f'{col}3'].value, typed['Two Google set-ups'][f'{col}{r}'].value, T[f'D{r}'].value])
        out.writerow(['Price scenarios', 'B6', S['A6'].value, '', typed['Price scenarios']['B6'].value, S['J6'].value])
        for r in range(16, 21): out.writerow(['Price scenarios', f'B{r} and C{r}', S[f'A{r}'].value, 'a month, and set-up once', f"{typed['Price scenarios'][f'B{r}'].value} and {typed['Price scenarios'][f'C{r}'].value}", S[f'J{r}'].value])
        for name in ('Pilot', 'AI'):
            s = shown[name]; t = typed[name]
            for r in range(4, s.max_row + 1):
                for col in 'BC':
                    v = t[f'{col}{r}'].value
                    if s[f'A{r}'].value is None or col == 'C' and name == 'AI': continue
                    if v is None or isinstance(v, (int, float)): out.writerow([name, f'{col}{r}', s[f'A{r}'].value, s[f'{col}3'].value if name == 'Pilot' else '', 'NOT KNOWN' if v is None else v, s[f'{"D" if name == "Pilot" else "C"}{r}'].value])
    print(f'written: {os.path.relpath(OUT)}')
for b in bad: print('NOT RIGHT:', b)
sys.exit(1 if bad else 0)
