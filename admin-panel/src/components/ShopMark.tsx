import Image from 'next/image';
import { shopInitial } from '@/lib/shop-logo/shared';

/** The shop's logo next to its name in the panel; without one, the first letter of the name. */
export default function ShopMark({ logoUrl, name }: { logoUrl?: string | null; name: string }) {
  if (logoUrl) {
    return <Image unoptimized loading="eager" width={28} height={28} src={logoUrl} alt={name} className="w-7 h-7 object-contain flex-shrink-0" />;
  }
  return (
    <div aria-hidden="true" data-testid="shop-initial" className="w-7 h-7 flex items-center justify-center flex-shrink-0 bg-sf-accent-bg text-white text-[15px] font-bold">
      {shopInitial(name) ?? (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
        </svg>
      )}
    </div>
  );
}
