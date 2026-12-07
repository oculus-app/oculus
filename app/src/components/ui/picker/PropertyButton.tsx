import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The trigger of a property's {@link PropertyMenu}: a borderless button, no
 * chevron, filled with `surface` on hover, focus and while its menu is open.
 * `compact` fits a 38px table row or the bulk bar; `row` is a properties
 * column line with its `label` on the left. An `empty` button shows its muted
 * `placeholder` only on hover, focus or while open. A plain `<button>`, so
 * it sits beside a row's link, never inside it.
 */
export function PropertyButton({
  size = "compact",
  label,
  icon,
  empty = false,
  placeholder,
  className,
  children,
  ...rest
}: ComponentProps<"button"> & {
  size?: "compact" | "row";
  /** The row size's left label, e.g. "Status". */
  label?: ReactNode;
  icon?: ReactNode;
  empty?: boolean;
  /** What an empty button says when shown: "+ Tag", "Set due". */
  placeholder?: ReactNode;
}) {
  const value = empty ? (
    <span className="invisible min-w-0 truncate text-muted-foreground group-hover/property:visible group-focus-visible/property:visible group-data-[state=open]/property:visible">
      {placeholder}
    </span>
  ) : (
    <>
      {icon != null && <span className="flex shrink-0 items-center">{icon}</span>}
      <span className="min-w-0 truncate">{children}</span>
    </>
  );

  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "group/property flex min-w-0 max-w-full cursor-pointer items-center text-left text-foreground outline-none",
        "hover:bg-surface focus-visible:bg-surface data-[state=open]:bg-surface",
        "disabled:cursor-default disabled:bg-transparent",
        size === "compact"
          ? "h-7 gap-1.5 rounded-md px-1.5 text-[12.5px]"
          : "grid h-8 w-full grid-cols-[62px_minmax(0,1fr)] rounded-lg px-1.5 text-[13px]",
        className,
      )}
    >
      {size === "row" ? (
        <>
          <span className="truncate text-[12px] text-muted-foreground">{label}</span>
          <span className={cn("flex min-w-0 items-center gap-[7px]", rest.disabled && "text-muted-foreground")}>{value}</span>
        </>
      ) : (
        value
      )}
    </button>
  );
}
