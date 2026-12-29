// ZP-1673: looks shared by the server and client parts of the Technology design. Not in a "use client" file: a server
// component cannot read plain values from one.

/** Keeps a size on one line: "8 GB". */
export const unbroken = (name: string) => name.replace(/(\d) (GB|TB)\b/g, "$1\u00a0$2");
/** A whole product on white, never cut off at the edges. */
export const wholePhoto = "bg-white p-2";
export const productGrid = "m-0 grid list-none grid-cols-2 gap-x-3 gap-y-6 p-0 sm:grid-cols-3 sm:gap-x-5";
