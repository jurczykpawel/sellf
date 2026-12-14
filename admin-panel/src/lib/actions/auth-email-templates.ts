'use server';
/** Panel action: the admin confirms the Supabase Auth mail templates of this release. @see ../auth/auth-email-templates.ts */
import { revalidatePath } from 'next/cache';
import { withAdminClient } from '@/lib/actions/admin-auth';
import { confirmAuthEmailTemplates, needsAuthEmailTemplatesNotice, readConfirmedAuthEmailTemplatesVersion } from '@/lib/auth/auth-email-templates';
import type { ActionResponse } from '@/lib/actions/admin-auth';

/** True when the admin has not confirmed the templates of this release (custom_settings is admin-only). */
export async function isAuthEmailTemplatesNoticeNeeded(): Promise<boolean> {
  const result = await withAdminClient(async ({ dataClient }) => ({
    success: true as const,
    data: needsAuthEmailTemplatesNotice(await readConfirmedAuthEmailTemplatesVersion(dataClient)),
  }));
  return result.success ? result.data === true : false;
}

export async function confirmAuthEmailTemplatesUpdated(): Promise<ActionResponse<void>> {
  return withAdminClient(async ({ dataClient, user }) => {
    const saved = await confirmAuthEmailTemplates(dataClient, { performedBy: user.id, details: { auth: 'session' } });
    if (!saved.ok) {
      console.error('[confirmAuthEmailTemplatesUpdated] Error:', saved.error);
      return { success: false, error: 'Confirmation not saved', errorCode: 'DATABASE_ERROR' };
    }
    revalidatePath('/dashboard');
    return { success: true };
  }, { mutating: true });
}
