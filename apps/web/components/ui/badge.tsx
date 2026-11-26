import * as React from 'react';
import { cn } from '@/lib/utils';

export function Badge({
  className,
  variant = 'default',
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: 'default' | 'secondary' | 'outline';
}) {
  const styles =
    variant === 'secondary'
      ? 'bg-secondary text-secondary-foreground'
      : variant === 'outline'
        ? 'border border-border text-foreground'
        : 'bg-primary/10 text-primary';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
        styles,
        className,
      )}
      {...props}
    />
  );
}
