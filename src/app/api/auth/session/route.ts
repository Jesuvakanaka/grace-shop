import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import prisma from '@/lib/db';
import { defaultShopKey, isShopKey } from '@/lib/shop-key';
import { isCatalogOnlyStore } from '@/lib/store-features';
import { membershipsOf } from '@/lib/stores';

/**
 * The signed-in person, for the back office. Multi-store: `role` is their role in the store this sign-in is for
 * (read fresh, so a changed role shows at once), `store` is that store and `stores` every store they work in (the
 * store switcher). A sign-in for a store they have since left is signed out (401).
 */
export async function GET(request: Request) {
  try {
    const session = await getSession(request);
    if (!session || !isShopKey(session.shop)) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, username: true, fullName: true, active: true, platformAdmin: true },
    });
    if (!user || !user.active) {
      return NextResponse.json({ error: 'User not found' }, { status: 401 });
    }

    const stores = await membershipsOf(user.id);
    const current = stores.find((m) => m.storeKey === session.shop);
    if (!current) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    return NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: current.role,
        platformAdmin: user.platformAdmin,
        store: {
          key: current.storeKey,
          name: current.storeName,
          status: current.storeStatus,
          catalogOnly: isCatalogOnlyStore(current.storeKey, defaultShopKey()),
        },
        stores: stores.map((m) => ({ key: m.storeKey, name: m.storeName, status: m.storeStatus, role: m.role })),
      },
    });
  } catch {
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
