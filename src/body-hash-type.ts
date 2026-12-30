import type {RecordBinding} from "./record-index";

// Resolve std and its reexports by definition. Fx aliases carry a separate
// marker set by the registry resolver, verified before translation.
const standardMap=(b?:RecordBinding)=>b?.kind==="struct"&&b.external==="std::collections::hash::map::HashMap";
const standardSet=(b?:RecordBinding)=>b?.kind==="struct"&&b.external==="std::collections::hash::set::HashSet";
export const standardHash=(b?:RecordBinding)=>standardMap(b)||standardSet(b);
export const orderedMap=(b?:RecordBinding)=>b?.kind==="struct"&&b.external==="alloc::collections::btree::map::BTreeMap";
export const standardCollection=(b?:RecordBinding)=>standardHash(b)||orderedMap(b);
export const hashMap=(b?:RecordBinding)=>!!b?.hashMap||standardMap(b)||orderedMap(b);
export const hashCollection=(b?:RecordBinding)=>hashMap(b)||!!b?.hashSet||standardSet(b);
