import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import type { FamilyFinancialSummary } from '../types'
import { CURRENCY_SYMBOL } from '@/constants'
import { Landmark, Plus } from 'lucide-react'

interface MemberBalancesViewProps {
  summary: FamilyFinancialSummary
  onOpenSetBalances: () => void
  onAddIncomeForMember: (memberId: string) => void
  onAddExpenseForMember: (memberId: string) => void
}

function formatAmount(value: number): string {
  return `${CURRENCY_SYMBOL}${value.toLocaleString('en-IN')}`
}

export function MemberBalancesView({
  summary,
  onOpenSetBalances,
  onAddIncomeForMember,
  onAddExpenseForMember,
}: MemberBalancesViewProps) {
  const isFamilySurplus = summary.netFamilyBalance >= 0

  const treasuryMetrics = [
    {
      label: 'Net Balance',
      value: formatAmount(summary.netFamilyBalance),
      hint: isFamilySurplus ? 'Surplus' : 'Deficit',
      valueClass: isFamilySurplus
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-destructive',
    },
    {
      label: 'Total Inflow',
      value: `+${formatAmount(summary.totalIncome)}`,
      hint: 'Family earnings',
      valueClass: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Personal Spend',
      value: `-${formatAmount(summary.totalPersonalExpense)}`,
      hint: 'Food, bills & home',
      valueClass: 'text-foreground',
    },
    {
      label: 'Kitchen Spend',
      value: `-${formatAmount(summary.totalKitchenExpense)}`,
      hint: 'Stock, LPG & ops',
      valueClass: 'text-primary',
    },
  ]

  return (
    <div className="space-y-8">
      {/* 1. Minimal Family Treasury Overview */}
      <section className="rounded-2xl border border-border/60 bg-card/80 p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-border/50">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Family Treasury
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Consolidated balance across {summary.members.length} members
            </p>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenSetBalances}
            className="min-h-[44px] px-3 text-xs font-medium text-muted-foreground hover:text-foreground border border-border/60 self-start sm:self-auto gap-1.5"
          >
            <Landmark className="size-3.5 text-primary" />
            Opening Balances
          </Button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-5 gap-x-6 pt-5">
          {treasuryMetrics.map((metric) => (
            <div key={metric.label} className="space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground block">
                {metric.label}
              </span>
              <div
                className={`text-lg sm:text-xl font-bold tracking-tight tabular-nums ${metric.valueClass}`}
              >
                {metric.value}
              </div>
              <span className="text-[11px] text-muted-foreground/80 block">
                {metric.hint}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Member Wallets Grid */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Member Wallets ({summary.members.length})
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Individual reserves, inflows, and outflows
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
          {summary.members.map((member) => {
            const isPositive = member.currentBalance >= 0
            const initials = member.memberName
              .split(' ')
              .map((n) => n[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()

            return (
              <Card
                key={member.memberId}
                className="border-border/60 bg-card shadow-none hover:border-border transition-colors flex flex-col justify-between"
              >
                <CardContent className="p-5 flex-1 flex flex-col justify-between gap-5">
                  {/* Header: Avatar, Name & Status */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/80 font-semibold text-xs">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-foreground truncate">
                          {member.memberName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {member.role || 'Admin'}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        isPositive
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-destructive/10 text-destructive'
                      }`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          isPositive ? 'bg-emerald-500' : 'bg-destructive'
                        }`}
                      />
                      {isPositive ? 'Surplus' : 'Deficit'}
                    </span>
                  </div>

                  {/* Primary Balance (Clean, no heavy box) */}
                  <div className="space-y-0.5">
                    <span className="text-[11px] font-medium text-muted-foreground block">
                      Outstanding Balance
                    </span>
                    <div
                      className={`text-xl font-bold tracking-tight tabular-nums ${
                        isPositive
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-destructive'
                      }`}
                    >
                      {formatAmount(member.currentBalance)}
                    </div>
                  </div>

                  {/* Minimal Breakdown Ledger */}
                  <div className="space-y-2 text-xs border-t border-border/50 pt-3.5">
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Opening Reserve</span>
                      <span className="font-medium text-foreground tabular-nums">
                        {formatAmount(member.openingBalance)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Income Earned</span>
                      <span className="font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                        +{formatAmount(member.totalIncome)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-muted-foreground">
                      <span>Personal Spend</span>
                      <span className="font-medium text-foreground tabular-nums">
                        -{formatAmount(member.totalPersonalExpense)}
                      </span>
                    </div>

                    {member.totalKitchenExpense > 0 && (
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>Kitchen Spend</span>
                        <span className="font-medium text-primary tabular-nums">
                          -{formatAmount(member.totalKitchenExpense)}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between border-t border-border/50 pt-2 text-muted-foreground">
                      <span>Total Outflow</span>
                      <span className="font-semibold text-destructive tabular-nums">
                        -{formatAmount(member.totalExpense)}
                      </span>
                    </div>
                  </div>

                  {/* Lightweight Action Row (44px touch targets) */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onAddIncomeForMember(member.memberId)}
                      className="min-h-[44px] text-xs font-medium bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100/70 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50 gap-1"
                    >
                      <Plus className="size-3.5" />
                      Income
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onAddExpenseForMember(member.memberId)}
                      className="min-h-[44px] text-xs font-medium bg-muted/50 text-foreground hover:bg-muted gap-1"
                    >
                      <Plus className="size-3.5" />
                      Expense
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </section>
    </div>
  )
}
