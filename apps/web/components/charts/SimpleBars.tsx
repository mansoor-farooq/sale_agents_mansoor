export function SimpleBars({
  items,
  colorClass = 'bg-primary',
}: {
  items: Array<{ label: string; value: number; subtitle?: string }>;
  colorClass?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="space-y-3">
      {items.map((item) => {
        const width = Math.round((item.value / max) * 100);
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium truncate">
                {item.label}
                {item.subtitle ? (
                  <span className="ml-1.5 text-muted-foreground">
                    ({item.subtitle})
                  </span>
                ) : null}
              </span>
              <span className="font-semibold">{item.value}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className={`h-full rounded-full ${colorClass}`}
                style={{ width: `${width}%` }}
              />
            </div>
          </div>
        );
      })}
      {items.length === 0 && (
        <p className="text-xs text-muted-foreground">No data available yet.</p>
      )}
    </div>
  );
}