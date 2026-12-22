import * as React from "react";
import { Label as RadixLabel } from "radix-ui";
import { cn } from "../../lib/utils";

export const Label = React.forwardRef<
  React.ElementRef<typeof RadixLabel.Root>,
  React.ComponentPropsWithoutRef<typeof RadixLabel.Root>
>(({ className, ...props }, ref) => (
  <RadixLabel.Root
    ref={ref}
    className={cn("block text-sm font-medium text-[var(--ink)] mb-1.5", className)}
    {...props}
  />
));
Label.displayName = "Label";
