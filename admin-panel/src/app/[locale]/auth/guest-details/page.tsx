import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getGuestDetails } from '@/lib/services/guest-details'
import { resolveSafeRedirectPath } from '@/lib/validations/redirect'
import GuestDetailsCard from '@/components/guest-details/GuestDetailsCard'

export default async function GuestDetailsPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next: requested } = await searchParams
  const next = (typeof requested === 'string' && resolveSafeRedirectPath(requested)) || '/my-products'
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const proposal = await getGuestDetails(supabase)
  if (!proposal) redirect(next)

  return (
    <main className="min-h-screen flex items-center justify-center bg-sf-deep px-4 py-8">
      <div className="w-full max-w-md">
        <GuestDetailsCard proposal={proposal} next={next} />
      </div>
    </main>
  )
}
