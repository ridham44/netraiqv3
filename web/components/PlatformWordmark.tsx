/* eslint-disable @next/next/no-img-element */
/** "HANA PLATFORM" wordmark (official brand file from hanaplatform.com): the parent platform of NetraIQ.
 *  `white` for the purple sidebar / brand panel; `auto` follows the light / dark theme. */
export default function PlatformWordmark({ variant = "auto", className = "h-3 w-auto" }: { variant?: "auto" | "white"; className?: string }) {
  if (variant === "white") return <img src="/brand/hana-platform-white.png" alt="HANA Platform" width={1500} height={137} className={className} />;
  return (
    <>
      <img src="/brand/hana-platform.png" alt="HANA Platform" width={1500} height={137} className={`${className} only-light`} />
      <img src="/brand/hana-platform-white.png" alt="" width={1500} height={137} className={`${className} only-dark`} />
    </>
  );
}
