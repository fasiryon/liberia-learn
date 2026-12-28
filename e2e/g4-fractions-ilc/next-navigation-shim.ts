/** Harness-only stand-in for next/navigation outside the Next app router (no navigation happens in the demo). */
const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
export const useRouter = () => router;
export const usePathname = () => "/";
export const useSearchParams = () => new URLSearchParams(window.location.search);
export const notFound = () => { throw new Error("notFound"); };
export const redirect = (to: string) => { throw new Error(`redirect:${to}`); };
