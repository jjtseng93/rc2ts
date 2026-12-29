// Host representation of byte counts and unit alignment shared by the
// ABI integer tables, layout calculator and byte-array global builder.
export type Size=number;
export const Size={from_bytes(bytes:number):Size{return bytes;}};
export const Align={ONE:1};
