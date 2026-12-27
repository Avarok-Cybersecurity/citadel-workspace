
import * as React from "react"

import { cn } from "@/lib/utils"
import { holdsSecret } from "@/lib/writing-assistants"
import { useWritingAssistantOptOut } from "@/hooks/use-writing-assistant-opt-out"

const Input: React.ForwardRefExoticComponent<Omit<React.DetailedHTMLProps<React.InputHTMLAttributes<HTMLInputElement>, HTMLInputElement>, "ref"> & React.RefAttributes<HTMLInputElement>> = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    const optOut: ReturnType<typeof useWritingAssistantOptOut> = useWritingAssistantOptOut({ secret: holdsSecret(type, props.autoComplete) });
    return (
      <input
        {...optOut}
        type={type}
        className={cn(
          "flex h-10 w-full coarse:min-h-[--touch-target] rounded-md border border-control-border bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
