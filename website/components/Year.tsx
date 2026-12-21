"use client";

// The current year, taken in the browser so a static build does not go stale.
export default function Year() {
  return <span suppressHydrationWarning>{new Date().getFullYear()}</span>;
}
