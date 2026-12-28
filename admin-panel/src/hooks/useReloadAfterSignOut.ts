'use client';

import { useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { createClient } from '@/lib/supabase/client';

/**
 * A buyer who signed out in another tab gets the guest view when they come back to this one: no other
 * person's address, no product content. A guest and a buyer still signed in keep the page as it is, and
 * `busy` (a payment on its way) is never interrupted.
 */
export function useReloadAfterSignOut(busy: () => boolean = () => false, renderedForAccount = false): void {
  const { user } = useAuth();
  const wasSignedIn = useRef(renderedForAccount);
  const busyRef = useRef(busy);

  useEffect(() => {
    busyRef.current = busy;
    if (user) wasSignedIn.current = true;
  });

  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== 'visible' || !wasSignedIn.current || busyRef.current()) return;
      const supabase = await createClient();
      const { data: { session }, error } = await supabase.auth.getSession();
      if (!error && !session && !busyRef.current()) window.location.reload();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
}
