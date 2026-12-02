import * as React from "react"
import { DayPicker } from "react-day-picker"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"

import "react-day-picker/style.css"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("p-3", className)}
      style={
        {
          "--rdp-accent-color": "var(--primary)",
          "--rdp-accent-background-color": "var(--primary-soft)",
          "--rdp-day_button-border-radius": "0.5rem",
          "--rdp-nav_button-width": "2rem",
          "--rdp-nav_button-height": "2rem",
          "--rdp-months-gap": "0.75rem",
        } as React.CSSProperties
      }
      classNames={{
        months: "flex flex-col sm:flex-row gap-3",
        month: "flex flex-col gap-3",
        nav: "absolute inset-x-1 top-1 flex w-auto items-center justify-between px-1",
        button_previous: cn(
          buttonVariants({ variant: "outline" }),
          "size-7 bg-transparent p-0 opacity-60 hover:opacity-100",
        ),
        button_next: cn(
          buttonVariants({ variant: "outline" }),
          "size-7 bg-transparent p-0 opacity-60 hover:opacity-100",
        ),
        month_caption: "flex h-7 items-center justify-center",
        caption_label: "text-sm font-medium",
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday: "w-8 rounded-md text-[0.7rem] font-normal text-muted-foreground",
        week: "mt-1 flex w-full",
        day: "relative size-8 p-0 text-center text-xs",
        day_button:
          "size-8 rounded-md p-0 text-xs font-normal hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        range_start: "rounded-l-md bg-primary/15",
        range_end: "rounded-r-md bg-primary/15",
        range_middle: "bg-primary/10 text-foreground",
        selected: "bg-primary/15 font-medium text-foreground",
        today: "font-semibold text-primary",
        outside: "text-muted-foreground/50",
        disabled: "text-muted-foreground/30",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, ...chevronProps }) =>
          orientation === "left" ? (
            <ChevronLeftIcon className="size-4" {...chevronProps} />
          ) : (
            <ChevronRightIcon className="size-4" {...chevronProps} />
          ),
      }}
      {...props}
    />
  )
}

export { Calendar }
