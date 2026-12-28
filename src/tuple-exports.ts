import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";

// Public tuple structs whose data interface and callable constructor have
// the same Rust name. Verify both halves before forwarding a field type.
export function tupleExports(owner:RecordScope,name:string){
  const d=owner.source().items.get(name);
  if(!d||d.vis!=="pub")return;
  const row=d.row.slice(d.start);
  if(shape(row,"struct @name(pub usize);",{name})&&owner.primitive("usize"))return {
    lifetimes:0,headers:["export type "+name+" = Self\n","export const "+name+" = impl."+name+"({"]
  };
  const borrowed=shape(row,"struct @name<'@l>(pub &'@l dyn fmt::Display);",{name});
  if(borrowed&&owner.find(["fmt","Display"])?.external==="core::fmt::Display")return {
    lifetimes:1,headers:["export interface "+name+"<$"+borrowed.l+" = unknown> {\n    readonly inner: fmt.Display;",
      "export function "+name+"(inner: fmt.Display): "+name+" {"]
  };
}
