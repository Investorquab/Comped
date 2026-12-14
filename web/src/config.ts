// Build-time settings (see .env.example).
const env = import.meta.env;

export const config = {
  rpc: env.VITE_RPC_URL ?? "https://rpc.gno.land:443",
  network: env.VITE_NETWORK ?? "gnoland-1",
  relayer: env.VITE_RELAYER_URL ?? "",
  sponsorPath: env.VITE_SPONSOR_PATH ?? "gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/sponsor",
  bookPath: env.VITE_BOOK_PATH ?? "gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/tavernbook",
  gnoweb: env.VITE_GNOWEB ?? "https://gno.land",
  txUrl: env.VITE_TX_URL ?? "",
  repo: "https://github.com/Investorquab/Comped",
};

export function realmUrl(path: string): string {
  return config.gnoweb.replace(/\/+$/, "") + "/" + path.replace(/^gno\.land\//, "");
}

export function txLink(hash: string): string | null {
  return config.txUrl ? config.txUrl + encodeURIComponent(hash) : null;
}
