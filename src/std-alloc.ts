import {$String,Vec} from "./std-lines";
// alloc and std offer the same owned String and Vec. Keep the type
// namespace available for explicit alloc::string::String annotations.
export const alloc={string:{String:$String},vec:{Vec}};
export declare namespace alloc.string { type String=string; }
export declare namespace alloc.vec { type Vec<T>=T[]; }
