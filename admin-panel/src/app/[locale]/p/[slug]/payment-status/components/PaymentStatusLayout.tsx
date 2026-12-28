import SkipToContent from '@/components/ui/SkipToContent';
import { Product } from '../types';

interface PaymentStatusLayoutProps {
  product: Product;
  children: React.ReactNode;
  statusInfo?: {
    emoji: string;
    title: string;
    color: string;
    bgColor: string;
  };
}

export default function PaymentStatusLayout({ 
  product, 
  children, 
  statusInfo
}: PaymentStatusLayoutProps) {
  return (
    <div className="flex justify-center items-center min-h-screen bg-sf-deep overflow-hidden relative font-sans">
      <SkipToContent />
      {/* Aurora background effect */}
      <div
        className="absolute inset-0 z-0 bg-[radial-gradient(circle_at_20%_20%,var(--sf-accent-glow)_0%,transparent_40%),radial-gradient(circle_at_80%_70%,var(--sf-accent-glow)_0%,transparent_40%)]"
        style={{ animation: 'aurora 20s infinite linear' }}
      />

      <style jsx>{`
        @keyframes aurora {
          0% { background-position: 0% 50%; }
          50% { background-position: 100% 50%; }
          100% { background-position: 0% 50%; }
        }
      `}</style>

      {/* Main Content */}
      <main id="main-content" tabIndex={-1} className={`max-w-4xl mx-auto p-8 bg-sf-raised/80 backdrop-blur-md border border-sf-border rounded-xl shadow-[var(--sf-shadow-accent)] z-10 text-center`}>
        {statusInfo && (
          <>
            <div className="text-5xl mb-4">{statusInfo.emoji}</div>
            <h2 className={`text-3xl font-bold ${statusInfo.color} mb-2`}>
              {statusInfo.title}
            </h2>
          </>
        )}

        {children}

        {/* Product Info Footer */}
        <div className="mt-8 flex items-center justify-center gap-4">
          <div className="text-3xl">{product.icon}</div>
          <div>
            <h3 className="text-xl font-semibold text-sf-heading">{product.name}</h3>
            <p className="text-sf-body">{product.description}</p>
          </div>
        </div>
      </main>
    </div>
  );
}
