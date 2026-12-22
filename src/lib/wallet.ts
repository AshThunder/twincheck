import { isAllowed, requestAccess, getAddress } from "@stellar/freighter-api";

export interface WalletConnection {
  readonly address: string;
  readonly provider: "freighter";
}

export async function connectFreighter(): Promise<WalletConnection> {
  const allowed = await isAllowed();
  if (!allowed.isAllowed) {
    const access = await requestAccess();
    if (access.error) {
      throw new Error(access.error);
    }
    return { address: access.address, provider: "freighter" };
  }
  const addr = await getAddress();
  if (addr.error || !addr.address) {
    throw new Error(addr.error || "Freighter returned no address");
  }
  return { address: addr.address, provider: "freighter" };
}
