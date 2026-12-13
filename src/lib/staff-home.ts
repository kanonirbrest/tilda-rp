export const CASHIER_HOME = "/kassa";
export const SCANNER_HOME = "/staff/scan";

/** Куда вести после логина персонала. Кассир всегда на /kassa, сканер — не на кассу. */
export function destinationAfterStaffLogin(role: string, nextPath: string): string {
  if (role === "CASHIER") return CASHIER_HOME;
  if (nextPath.startsWith("/kassa")) return SCANNER_HOME;
  if (nextPath.startsWith("/") && !nextPath.startsWith("//")) return nextPath;
  return SCANNER_HOME;
}
