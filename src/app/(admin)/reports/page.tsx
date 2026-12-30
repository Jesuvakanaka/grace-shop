'use client';

import { varianceWords } from '@/lib/variance-words';
import { LiveMessage } from '@/components/LiveMessage';
import { saleTotals } from '@/lib/report-totals';
import React, { useState, useEffect } from 'react';
import { useShopDate } from '@/components/useShopDay';
import { formatShopDay } from '@/lib/shop-day';
import { useLatestRecord } from '@/components/useLatestRecord';
import { requestJson } from '@/lib/latest-request';
import { formatUsd } from '@/lib/day-records';
import { accountStatus, DATED_REPORTS, REPORT_TYPES, reportUrl, toReportResult, type ProductRow, type ReportResult, type ReportType } from '@/lib/report-records';

/** Load one report. `key` is JSON [report, day] or [report, productId] or [report], as built by the page. */
async function loadReport(key: string, signal: AbortSignal): Promise<ReportResult> {
  const [type, arg = ''] = JSON.parse(key) as [ReportType, string?];
  const body = await requestJson<unknown>(reportUrl(type, arg, arg), { signal, fallback: 'Failed to fetch report data' });
  return toReportResult(type, body);
}

export default function ReportsHubPage() {
  const [activeReport, setActiveReport] = useState<ReportType>('products');
  // ZP-1125: starts on the server's shop day, not the browser's date.
  const [date, setDate] = useShopDate();
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  
  // ZP-1153: the report shown and printed is always the one for the active report, day and product. A slow answer
  // for an earlier choice is dropped. Reports that do not depend on the day or product leave them out of the key.
  const key = !date ? null
    : activeReport === 'ledger' ? (selectedProductId ? JSON.stringify([activeReport, selectedProductId]) : null)
    : JSON.stringify(DATED_REPORTS.includes(activeReport) ? [activeReport, date] : [activeReport]);
  const report = useLatestRecord<ReportResult>(key, loadReport, 'Failed to fetch report data');
  const reportData = report.record;
  const loading = report.loading;
  const error = report.error;

  // Fetch product list for select options
  useEffect(() => {
    fetch('/api/products')
      .then(res => res.json())
      .then(data => {
        const productList = Array.isArray(data) ? data : [];
        setProducts(productList);
        if (productList.length > 0) {
          setSelectedProductId(String(productList[0].id));
        }
      })
      .catch(console.error);
  }, []);


  const handlePrint = () => {
    window.print();
  };

  const formatCurrency = formatUsd;

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-center no-print mb-4">
        <h1 className="text-2xl font-bold">Printable Reports Hub</h1>
        <button 
          onClick={handlePrint} 
          disabled={loading || !!error || !reportData}
          className="btn btn-primary"
          data-testid="print-report-button"
        >
          🖨️ Print Active Report
        </button>
      </div>

      {/* Selector Navigation */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-2 no-print" data-testid="reports-list">
        {REPORT_TYPES.map((type) => (
          <button
            key={type}
            onClick={() => setActiveReport(type)}
            className={`max-lg:min-h-11 px-3 py-2 rounded-lg text-xs font-semibold uppercase transition-colors text-center border ${
              activeReport === type 
                ? 'bg-brand-olive border-brand-olive text-white' 
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
            data-testid={`report-tab-${type}`}
          >
            {type}
          </button>
        ))}
      </div>

      {/* Date / Params Selector */}
      {(DATED_REPORTS.includes(activeReport) || activeReport === 'ledger') && <div className="card p-4 flex flex-wrap gap-4 items-center no-print">
        {DATED_REPORTS.includes(activeReport) && (
          <div className="w-full max-w-xs">
            <label htmlFor="report-date" className="label text-xs mb-1">Select Date</label>
            <input id="report-date" 
              type="date" 
              className="input text-sm" 
              value={date} 
              onChange={e => setDate(e.target.value)} 
            />
          </div>
        )}

        {activeReport === 'ledger' && (
          <div className="w-full max-w-xs">
            <label htmlFor="report-product" className="label text-xs mb-1">Select Product</label>
            <select id="report-product" 
              className="input text-sm" 
              value={selectedProductId} 
              onChange={e => setSelectedProductId(e.target.value)}
            >
              <option value="">-- Choose Product --</option>
              {products.map(p => (
                <option key={p.id} value={p.id}>{p.itemNumber} - {p.productName}</option>
              ))}
            </select>
          </div>
        )}
      </div>}

      <LiveMessage tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm no-print">{error}</LiveMessage>

      {/* Printable Area */}
      <div className="bg-white border border-slate-200 rounded-xl p-8 print:p-0 print:bg-white print:border-none" data-testid="report-printable-area">
        {loading ? (
          <div className="text-center p-8 text-slate-500 print:text-black">Generating print preview layout...</div>
        ) : !reportData ? (
          <div className="text-center p-8 text-slate-500 print:text-black">No report details found.</div>
        ) : (
          <div className="space-y-6">
            
            {/* Report Header */}
            <div className="border-b-2 border-slate-200 print:border-black pb-4 text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 print:text-black uppercase">
                {activeReport === 'products' && 'Product stock book / Stock Master'}
                {activeReport === 'sales' && `Daily Sales Log — ${date ? formatShopDay(date) : ""}`}
                {activeReport === 'expenses' && `Daily Expenses Log — ${date ? formatShopDay(date) : ""}`}
                {activeReport === 'cash' && `Daily Cash Position Audit — ${date ? formatShopDay(date) : ""}`}
                {activeReport === 'debtors' && 'Outstanding Debtors Ledger'}
                {activeReport === 'creditors' && 'Outstanding Creditors Ledger'}
                {activeReport === 'closing' && `End-of-Day Sign-off Report — ${date ? formatShopDay(date) : ""}`}
                {activeReport === 'ledger' && `Stock Ledger movements — ${products.find(p => p.id === Number(selectedProductId))?.productName}`}
              </h2>
              <p className="text-xs text-slate-500 print:text-slate-600 mt-1">
                Generated: {new Date().toLocaleString()} | Operating Currency: USD
              </p>
            </div>

            {/* Content Sections */}
            {reportData.type === 'products' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Item #</th>
                    <th className="p-2 text-left">Product Name</th>
                    <th className="p-2 text-right">Cost (RMB)</th>
                    <th className="p-2 text-right">Cost (USD)</th>
                    <th className="p-2 text-right">Selling (RMB)</th>
                    <th className="p-2 text-right">Selling (USD)</th>
                    <th className="p-2 text-right">Wholesale (USD)</th>
                    <th className="p-2 text-right">Wholesale Min Qty</th>
                    <th className="p-2 text-right">Opening Stock</th>
                    <th className="p-2 text-right">Stock On Hand</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((p) => (
                    <tr key={p.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 font-mono">{p.itemNumber}</td>
                      <td className="p-2">{p.productName}</td>
                      <td className="p-2 text-right font-mono">{p.unitCostRmb}</td>
                      <td className="p-2 text-right font-mono">{formatCurrency(p.unitCostUsd)}</td>
                      <td className="p-2 text-right font-mono">{p.sellingPriceRmb}</td>
                      <td className="p-2 text-right font-mono">{formatCurrency(p.sellingPriceUsd)}</td>
                      <td className="p-2 text-right font-mono">{p.wholesalePriceUsd == null ? '—' : formatCurrency(p.wholesalePriceUsd)}</td>
                      <td className="p-2 text-right font-mono">{p.wholesaleMinQuantity ?? '—'}</td>
                      <td className="p-2 text-right font-mono">{p.openingQuantity}</td>
                      <td className="p-2 text-right font-mono font-bold">{p.currentQuantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}

            {reportData.type === 'sales' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <p className="text-sm mb-3">Sales on this day, adjusted for refunds to date. Voided refunds are shown for history only.</p>
              <div className="flex flex-wrap gap-4 font-semibold mb-4">
                {Object.entries(saleTotals(reportData.rows)).map(([key, amount]) =>
                  <span key={key} className="capitalize">{key} {formatCurrency(amount)}</span>)}
              </div>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Time</th>
                    <th className="p-2 text-left">Customer</th>
                    <th className="p-2 text-left">Details</th>
                    <th className="p-2 text-center">Type</th>
                    <th className="p-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((s) => (
                    <tr key={s.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 text-slate-500 print:text-black">{new Date(s.saleDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="p-2 font-medium">{s.customerName || 'Walk-in'}</td>
                      <td className="p-2 text-xs">
                        {s.items?.map((i) => (
                          <div key={i.id}>• {i.product?.productName} x{i.quantity} ({formatCurrency(i.unitPrice)})</div>
                        ))}
                      </td>
                      <td className="p-2 text-center text-xs font-bold">{s.paymentType}{s.status === 'CANCELLED' && <strong> · CANCELLED</strong>}</td>
                      <td className="p-2 text-right font-bold font-mono">{s.status === 'CANCELLED' ? <s>{formatCurrency(s.totalAmount)}</s> : <>
                        <div>Gross {formatCurrency(s.totalAmount)}</div>
                        {s.refunds.length > 0 && <>
                          {s.refunds.map((r, index) => <div key={index}>{r.method} {r.voidedAt ? 'refund voided' : 'refund'} {formatCurrency(r.amount)}</div>)}
                          <div>Net {formatCurrency(saleTotals([s]).net)}</div>
                        </>}
                      </>}</td>
                    </tr>
                  ))}
                  {!reportData.rows.length && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-500">No sales transactions logged.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            )}

            {reportData.type === 'expenses' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Category</th>
                    <th className="p-2 text-left">Description</th>
                    <th className="p-2 text-left">Paid To</th>
                    <th className="p-2 text-center">Method</th>
                    <th className="p-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((e) => (
                    <tr key={e.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 font-bold">{e.category}</td>
                      <td className="p-2">{e.description}</td>
                      <td className="p-2 text-slate-500 print:text-black">{e.paidTo || 'N/A'}</td>
                      <td className="p-2 text-center text-xs font-mono">{e.paymentMethod}</td>
                      <td className="p-2 text-right font-mono font-bold text-rose-700 print:text-black">{formatCurrency(e.amount)}</td>
                    </tr>
                  ))}
                  {!reportData.rows.length && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-500">No expenses logged.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            )}

            {reportData.type === 'cash' && (
              <div className="max-w-md mx-auto space-y-4">
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2">
                  <span>Opening Cash Balance:</span>
                  <span className="font-mono font-bold">{formatCurrency(reportData.record.openingCash)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2 text-brand-olive print:text-black">
                  <span>(+) Cash Sales:</span>
                  <span className="font-mono font-bold">+{formatCurrency(reportData.record.cashSales)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2 text-brand-olive print:text-black">
                  <span>(+) Debtor Payments:</span>
                  <span className="font-mono font-bold">+{formatCurrency(reportData.record.debtorPaymentsReceived)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2 text-brand-olive print:text-black">
                  <span>(+) Other Cash In:</span>
                  <span className="font-mono font-bold">+{formatCurrency(reportData.record.otherCashIn)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2 text-rose-700 print:text-black">
                  <span>(-) Expenses Paid:</span>
                  <span className="font-mono font-bold">-{formatCurrency(reportData.record.expensesPaid)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2 text-rose-700 print:text-black">
                  <span>(-) Creditor Payments:</span>
                  <span className="font-mono font-bold">-{formatCurrency(reportData.record.creditorPaymentsMade)}</span>
                </div>
                <div className="flex justify-between"><span>Cash refunds paid</span><span className="font-mono">−{formatCurrency(reportData.record.refundOut)}</span></div>
                  <div className="flex justify-between"><span>Refunds voided</span><span className="font-mono">+{formatCurrency(reportData.record.refundRestored)}</span></div>
                  <div className="flex justify-between border-b-2 border-slate-200 print:border-black py-3 text-lg font-bold">
                  <span>Expected Closing Cash:</span>
                  <span className="font-mono">{formatCurrency(reportData.record.expectedClosingCash)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 print:border-black py-2">
                  <span>Actual Counted Cash:</span>
                  <span className="font-mono font-bold">{reportData.record.actualCountedCash == null ? 'Not counted' : formatCurrency(reportData.record.actualCountedCash)}</span>
                </div>
                <div className="flex justify-between py-2 text-lg font-bold">
                  <span>Variance:</span>
                  <span className={`font-mono ${(reportData.record.variance ?? 0) < 0 ? 'text-rose-700' : 'text-brand-olive'} print:text-black`}>
                    {reportData.record.variance == null ? 'Not counted' : formatCurrency(reportData.record.variance)}
                    {varianceWords(reportData.record.variance) && <span className="block text-right text-sm font-normal text-slate-600 print:text-black">{varianceWords(reportData.record.variance)}</span>}
                  </span>
                </div>
              </div>
            )}

            {reportData.type === 'debtors' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Customer Name</th>
                    <th className="p-2 text-left">Phone</th>
                    <th className="p-2 text-right">Owed Balance (USD)</th>
                    <th className="p-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((d) => (
                    <tr key={d.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 font-bold">{d.customerName}</td>
                      <td className="p-2 text-slate-500 print:text-black">{d.phoneNumber || 'No phone'}</td>
                      <td className="p-2 text-right font-mono font-bold text-amber-700 print:text-black">{formatCurrency(d.outstandingBalance)}</td>
                      <td className="p-2 text-center text-xs ">{accountStatus(d.status)}</td>
                    </tr>
                  ))}
                  {!reportData.rows.length && (
                    <tr>
                      <td colSpan={4} className="p-4 text-center text-slate-500">No debtor accounts.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            )}

            {reportData.type === 'creditors' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Supplier Name</th>
                    <th className="p-2 text-left">Phone</th>
                    <th className="p-2 text-left">Description</th>
                    <th className="p-2 text-right">Balance Owed (USD)</th>
                    <th className="p-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((c) => (
                    <tr key={c.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 font-bold">{c.creditorName}</td>
                      <td className="p-2 text-slate-500 print:text-black">{c.phoneNumber || 'N/A'}</td>
                      <td className="p-2 text-slate-500 print:text-black">{c.description || 'N/A'}</td>
                      <td className="p-2 text-right font-mono font-bold text-rose-700 print:text-black">{formatCurrency(c.outstandingBalance)}</td>
                      <td className="p-2 text-center text-xs ">{accountStatus(c.status)}</td>
                    </tr>
                  ))}
                  {!reportData.rows.length && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-500">No creditors logged.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            )}

            {reportData.type === 'closing' && (
              <div className="max-w-md mx-auto space-y-6">
                <div className="p-4 bg-brand-cream-100 print:bg-white rounded-lg border border-slate-200 print:border-black space-y-3">
                  <div className="flex justify-between border-b border-slate-200 print:border-black pb-2 text-sm">
                    <span>EOD Closing Status:</span>
                    <span className="font-bold">{reportData.record.status || 'DRAFT'}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-200 print:border-black pb-2 text-sm">
                    <span>Manager Sign-off Name:</span>
                    <span className="font-bold">{reportData.record.signOffName || 'Pending'}</span>
                  </div>
                  <div className="flex justify-between"><span>Opening cash</span><span className="font-mono">{formatCurrency(reportData.record.openingCash)}</span></div>
                  <div className="flex justify-between"><span>Cash sales</span><span className="font-mono">+{formatCurrency(reportData.record.totalCashSales)}</span></div>
                  <div className="flex justify-between"><span>Debtor payments</span><span className="font-mono">+{formatCurrency(reportData.record.debtorPaymentsReceived)}</span></div>
                  <div className="flex justify-between"><span>Other cash in</span><span className="font-mono">+{formatCurrency(reportData.record.otherCashIn)}</span></div>
                  <div className="flex justify-between"><span>Cash expenses</span><span className="font-mono">−{formatCurrency(reportData.record.cashExpenses)}</span></div>
                  <div className="flex justify-between"><span>Creditor payments</span><span className="font-mono">−{formatCurrency(reportData.record.creditorPaymentsMade)}</span></div>
                  <div className="flex justify-between"><span>Cash refunds paid</span><span className="font-mono">−{formatCurrency(reportData.record.refundOut)}</span></div>
                  <div className="flex justify-between"><span>Refunds voided</span><span className="font-mono">+{formatCurrency(reportData.record.refundRestored)}</span></div>
                  <div className="flex justify-between border-b border-slate-200 print:border-black pb-2 text-sm">
                    <span>Expected Closing Cash:</span>
                    <span className="font-mono font-bold">{formatCurrency(reportData.record.expectedClosingCash)}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-200 print:border-black pb-2 text-sm">
                    <span>Counted Count:</span>
                    <span className="font-mono font-bold">{reportData.record.actualCountedCash == null ? 'Not counted' : formatCurrency(reportData.record.actualCountedCash)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>Cash Variance:</span>
                    <span className="font-mono font-bold">{reportData.record.cashVariance == null ? 'Not counted' : formatCurrency(reportData.record.cashVariance)}</span>
                  </div>
                </div>

                <div className="text-sm">
                  <h4 className="font-bold mb-1">Stock Verification Notes:</h4>
                  <p className="p-3 bg-brand-cream-100 print:bg-slate-100 rounded text-slate-700 print:text-black font-mono whitespace-pre-wrap">
                    {reportData.record.stockNotes || 'No stock notes logged.'}
                  </p>
                </div>

                <div className="text-sm">
                  <h4 className="font-bold mb-1">General Closing Remarks:</h4>
                  <p className="p-3 bg-brand-cream-100 print:bg-slate-100 rounded text-slate-700 print:text-black font-mono whitespace-pre-wrap">
                    {reportData.record.closingNotes || 'No closing remarks logged.'}
                  </p>
                </div>
              </div>
            )}

            {reportData.type === 'ledger' && (
              <div className="overflow-x-auto print:overflow-visible" role="region" aria-label="Report table" tabIndex={0}>
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 print:border-black">
                    <th className="p-2 text-left">Date</th>
                    <th className="p-2 text-left">Type</th>
                    <th className="p-2 text-right">Adjustment Qty</th>
                    <th className="p-2 text-right">New Balance</th>
                    <th className="p-2 text-left">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.rows.map((m) => (
                    <tr key={m.id} className="border-b border-slate-200 print:border-slate-300">
                      <td className="p-2 text-slate-500 print:text-black">{new Date(m.movementDate).toLocaleString()}</td>
                      <td className="p-2 uppercase text-xs font-mono">{m.movementType}</td>
                      <td className={`p-2 text-right font-mono font-bold ${m.quantity > 0 ? 'text-brand-olive' : 'text-rose-700'} print:text-black`}>
                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                      </td>
                      <td className="p-2 text-right font-mono font-bold">{m.closingBalance}</td>
                      <td className="p-2 text-slate-500 print:text-black text-xs">{m.notes}</td>
                    </tr>
                  ))}
                  {!reportData.rows.length && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-500">No stock movements registered.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
}
