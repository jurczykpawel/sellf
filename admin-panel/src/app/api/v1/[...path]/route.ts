import type { NextRequest } from 'next/server';
import { apiError, handleCorsPreFlight } from '@/lib/api';

function unknownRoute(request: NextRequest) {
  return apiError(request, 'NOT_FOUND', 'API endpoint not found');
}

export const OPTIONS = handleCorsPreFlight;
export { unknownRoute as GET, unknownRoute as POST, unknownRoute as PUT, unknownRoute as PATCH, unknownRoute as DELETE };
