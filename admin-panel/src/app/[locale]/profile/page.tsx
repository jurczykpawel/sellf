import { getProfile } from '@/lib/actions/profile'
import ProfileForm from '@/components/ProfileForm'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import DashboardLayout from '@/components/DashboardLayout'
import GuestDetailsCard from '@/components/guest-details/GuestDetailsCard'
import { getGuestDetails } from '@/lib/services/guest-details'

export default async function ProfilePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const t = await getTranslations('profile')

  if (!user) {
    redirect('/login')
  }

  const profile = await getProfile()
  const guestDetails = await getGuestDetails(supabase)

  return (
    <DashboardLayout user={{ id: user.id, email: user.email! }}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-sf-heading">
            {t('title')}
          </h1>
          <p className="mt-1 text-sm text-sf-muted">
            {t('subtitle')}
          </p>
        </div>

        {guestDetails && <GuestDetailsCard proposal={guestDetails} />}

        <ProfileForm 
          initialData={profile || {}} 
          userEmail={user.email || ''} 
        />
      </div>
    </DashboardLayout>
  )
}