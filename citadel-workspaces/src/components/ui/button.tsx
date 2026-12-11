
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  // motion-safe:active:scale-[0.98] is the only press feedback in the product:
  // there were 421 hover: declarations and two active: ones, both in the theme
  // picker. On touch, where hover does not exist, that meant a tap produced no
  // acknowledgement at all until the async work returned.
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-[colors,transform] motion-safe:active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-control-border bg-background hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary-accent underline-offset-4 hover:underline",
      },
      // On a touch screen every size is at least --touch-target tall, and an icon button as wide
      // (index.css). `min-*`, so a call site's own `h-6 w-6` still holds on a desktop.
      size: {
        default: "h-10 px-4 py-2 coarse:min-h-[--touch-target]",
        sm: "h-9 rounded-md px-3 coarse:min-h-[--touch-target]",
        lg: "h-11 rounded-md px-8 coarse:min-h-[--touch-target]",
        icon: "h-10 w-10 coarse:min-h-[--touch-target] coarse:min-w-[--touch-target]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button: React.ForwardRefExoticComponent<ButtonProps & React.RefAttributes<HTMLButtonElement>> = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp: React.ElementType = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
