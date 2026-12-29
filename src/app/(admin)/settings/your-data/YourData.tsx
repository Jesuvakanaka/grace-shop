'use client';

import { useAuth } from '@/components/AuthProvider';

const INSIDE = [
  'Products, with prices, cost and stock',
  'Sales, refunds, expenses and cash',
  'Customers, and who owes whom',
  'What each website shows, reviews and shop details',
];

export function YourData() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 lg:p-6">
      <h1 className="text-xl font-bold text-slate-900 lg:text-2xl">Download your data</h1>
      {user.role !== 'OWNER' ? (
        <p className="text-sm text-slate-600">Only the owner can download this.</p>
      ) : (
        <>
          <p className="text-sm text-slate-600">Everything you saved here is yours. Keep a copy, or take it with you. Nothing is removed from your shop.</p>
          <div className="card space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">What is inside</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{INSIDE.map((t) => <li key={t}>{t}</li>)}</ul>
              <p className="mt-2 text-sm text-slate-600">The tables open in Excel or Google Sheets.</p>
            </div>
            <div>
              <a href="/api/business/export" download className="btn btn-primary min-h-12 w-full" data-testid="export-tables">Download the tables</a>
              <p className="mt-1.5 text-sm text-slate-600">A small file. Quick on mobile data.</p>
            </div>
            <div>
              <a href="/api/business/export?photos=1" download className="btn btn-secondary min-h-12 w-full" data-testid="export-everything">With photos and videos</a>
              <p className="mt-1.5 text-sm text-slate-600">The same tables too. This can be a big file. Use Wi-Fi, and keep this page open until it is finished.</p>
            </div>
          </div>
          <p className="text-sm text-slate-600">The file holds private details of your customers. Keep it safe and do not share it.</p>
        </>
      )}
    </div>
  );
}
