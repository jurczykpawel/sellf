'use server'

import { revalidatePath, revalidateTag } from 'next/cache'
import { withAdminClient } from '@/lib/actions/admin-auth'
import { cacheDel } from '@/lib/redis/cache'
import { publicCacheKey } from '@/lib/public-cache'
import { isShopLogoPng, SHOP_LOGO_MAX_BYTES } from '@/lib/shop-logo/shared'

/** Saves the logo the browser prepared (base64 PNG), or removes it (null). */
export async function saveShopLogo(png: string | null): Promise<{ success: boolean; logoUrl?: string | null }> {
  if (png !== null && (typeof png !== 'string' || png.length > SHOP_LOGO_MAX_BYTES * 2 || !isShopLogoPng(Buffer.from(png, 'base64')))) {
    return { success: false }
  }
  const result = await withAdminClient(async ({ user, dataClient }) => {
    const { data, error } = await dataClient.rpc('set_shop_logo', { p_png_base64: png, p_performed_by: user.id })
    if (error) {
      console.error('[saveShopLogo] Error:', error.message)
      return { success: false, error: error.message }
    }
    await cacheDel(publicCacheKey(['shop-config']))
    revalidateTag('shop-config', { expire: 0 })
    revalidatePath('/dashboard', 'layout')
    return { success: true, data: data as string | null }
  }, { mutating: true })
  return { success: result.success, logoUrl: result.data }
}
