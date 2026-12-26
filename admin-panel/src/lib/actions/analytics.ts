'use server'

import { withAdminClient } from '@/lib/actions/admin-auth'
import { getMyDefaultCurrency } from '@/lib/actions/shop-config'
import { getDateInTimezone } from '@/lib/timezone'

export interface CurrencyAmount {
  [currency: string]: number
}

export interface RevenueStats {
  totalRevenue: CurrencyAmount
  todayRevenue: CurrencyAmount
  todayOrders: number
  lastOrderAt: string | null
}

export interface ChartDataPoint {
  date: string
  amount: CurrencyAmount
  orders: number
}

export async function getRevenueStats(productId?: string, goalStartDate?: Date, includeTest = false): Promise<RevenueStats | null> {
  const result = await withAdminClient(async ({ dataClient }) => {
    const { data, error } = await (dataClient as any).rpc('get_detailed_revenue_stats', {
      p_include_test: includeTest,
      p_product_id: productId || null,
      p_goal_start_date: goalStartDate ? goalStartDate.toISOString() : null
    })

    if (error) {
      console.error('Error fetching revenue stats:', error)
      return { success: true as const, data: null }
    }

    return { success: true as const, data: data as RevenueStats }
  })

  if (!result.success) return null
  return result.data ?? null
}

export async function getSalesChartData(days: number = 30, customStart?: Date, customEnd?: Date, productId?: string, timezone?: string, includeTest = false): Promise<ChartDataPoint[]> {
  const result = await withAdminClient(async ({ dataClient }) => {
    let startDate: Date
    let endDate: Date

    if (customStart && customEnd) {
      startDate = customStart
      endDate = customEnd
    } else {
      endDate = new Date()
      startDate = new Date()
      startDate.setDate(startDate.getDate() - days)
    }

    const { data, error } = await (dataClient as any).rpc('get_sales_chart_data', {
      p_include_test: includeTest,
      p_start_date: startDate.toISOString(),
      p_end_date: endDate.toISOString(),
      p_product_id: productId || null,
      p_timezone: timezone || 'UTC'
    })

    if (error) {
      console.error('Error fetching sales chart data:', error)
      return { success: true as const, data: [] as ChartDataPoint[] }
    }

    return {
      success: true as const,
      data: (data as any[]).map(item => ({
        date: item.date,
        amount: item.amount_by_currency as CurrencyAmount,
        orders: Number(item.orders)
      }))
    }
  })

  if (!result.success) return []
  return result.data!
}

export async function getHourlyRevenueStats(timezone?: string, productId?: string, includeTest = false): Promise<{ hour: number, amount: CurrencyAmount, orders: number }[]> {
  const result = await withAdminClient(async ({ dataClient }) => {
    const { data, error } = await (dataClient as any).rpc('get_hourly_revenue_stats', {
      p_include_test: includeTest,
      p_target_date: getDateInTimezone(timezone),
      p_product_id: productId || null,
      p_timezone: timezone || 'UTC'
    })

    if (error) {
      console.error('Error fetching hourly revenue stats:', error)
      return { success: true as const, data: [] as { hour: number, amount: CurrencyAmount, orders: number }[] }
    }

    return {
      success: true as const,
      data: (data as any[]).map(item => ({
        hour: item.hour,
        amount: item.amount_by_currency as CurrencyAmount,
        orders: Number(item.orders)
      }))
    }
  })

  if (!result.success) return []
  return result.data!
}

export async function getRevenueGoal(productId?: string): Promise<{ amount: number, startDate: string, currency: string } | null> {
  const result = await withAdminClient(async ({ dataClient }) => {
    const { data, error } = await (dataClient as any).rpc('get_revenue_goal', {
      p_product_id: productId || null
    }) as { data: any[] | null; error: any }

    if (error) {
      console.error('Error fetching revenue goal:', error)
      return { success: true as const, data: null }
    }

    if (data && data.length > 0) {
      return {
        success: true as const,
        data: {
          amount: Number(data[0].goal_amount),
          startDate: data[0].start_date as string,
          currency: data[0].currency ?? await getMyDefaultCurrency()
        }
      }
    }

    return { success: true as const, data: null }
  })

  if (!result.success) return null
  return result.data ?? null
}

export async function setRevenueGoal(amount: number, startDate: string, currency: string, productId?: string): Promise<{ success: boolean; error?: string }> {
  const result = await withAdminClient(async ({ dataClient }) => {
    const { error } = await (dataClient as any).rpc('set_revenue_goal', {
      p_goal_amount: amount,
      p_start_date: startDate,
      p_currency: currency,
      p_product_id: productId || null,
    })

    if (error) {
      console.error('[setRevenueGoal] Error:', error)
    }

    return {
      success: true as const,
      data: error ? { ok: false, msg: 'Failed to set revenue goal' } : { ok: true, msg: '' },
    }
  }, { mutating: true })

  if (!result.success) return { success: false, error: result.error || 'Unauthorized' }
  return { success: result.data!.ok, error: result.data!.ok ? undefined : result.data!.msg }
}
