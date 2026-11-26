import { cn } from '@/lib/utils';

export function LeadScoreGauge({
  score,
  category,
  size = 'md',
}: {
  score: number;
  category?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score || 0)));
  const radius = size === 'lg' ? 38 : size === 'sm' ? 20 : 28;
  const stroke = size === 'lg' ? 7 : size === 'sm' ? 4 : 5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const color =
    clamped >= 80
      ? 'text-red-600'
      : clamped >= 60
        ? 'text-amber-500'
        : clamped >= 40
          ? 'text-blue-600'
          : 'text-slate-400';

  const box = radius * 2 + stroke * 2;

  return (
    <div className="inline-flex items-center gap-3">
      <div className="relative inline-flex items-center justify-center">
        <svg width={box} height={box} className="-rotate-90">
          <circle
            cx={box / 2}
            cy={box / 2}
            r={radius}
            stroke="currentColor"
            strokeWidth={stroke}
            fill="transparent"
            className="text-slate-200"
          />
          <circle
            cx={box / 2}
            cy={box / 2}
            r={radius}
            stroke="currentColor"
            strokeWidth={stroke}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            fill="transparent"
            className={cn('transition-all duration-300', color)}
          />
        </svg>
        <span
          className={cn(
            'absolute font-bold',
            size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-xs' : 'text-sm',
          )}
        >
          {clamped}
        </span>
      </div>
      {category && (
        <span
          className={cn(
            'rounded-full px-2.5 py-0.5 text-xs font-semibold',
            category === 'HOT'
              ? 'bg-red-100 text-red-700'
              : category === 'STRONG'
                ? 'bg-amber-100 text-amber-800'
                : category === 'POTENTIAL'
                  ? 'bg-blue-100 text-blue-700'
                  : 'bg-slate-100 text-slate-700',
          )}
        >
          {category}
        </span>
      )}
    </div>
  );
}