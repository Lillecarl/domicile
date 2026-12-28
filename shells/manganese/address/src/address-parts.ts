/** An address, cut where its site ends. */
export type AddressParts = {
  /** The scheme and host, or nothing for an address without a host. */
  site: string;
  /** What follows: the path, query and fragment, or the whole address. */
  rest: string;
};

/**
 * Splits `address`, as the browser reports it, after the site it is on.
 *
 * A view short of room cuts the site at its start and the rest at its end.
 */
export const addressParts = (address: string): AddressParts => {
  const site = SITE.exec(address)?.[0] ?? "";
  return { rest: address.slice(site.length), site };
};

/** A scheme with `//`, then everything up to the path, query or fragment. */
const SITE = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i;
