//  every account may play. No eligibility check, no hidden accounts.
export const GATE_SWITCH_KEY = 'suikart.gate.switchTo';
export const shortAccount = (a: string) => (a.length > 20 ? a.slice(0, 10) + '…' + a.slice(-8) : a);
export async function eligibleAccounts(addresses: string[]): Promise<string[]> {
  return addresses;
}
export function gatedChooser(ask: (addresses: string[], hidden: string[]) => Promise<string | null>) {
  return async (addresses: string[]): Promise<string | null> => ask(addresses, []);
}
export function leftOutNote(_hidden: string[], walletName: string, again: string): string {
  return `Account missing? Switch to it in ${walletName}, then ${again}.`;
}
