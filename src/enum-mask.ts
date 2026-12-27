import type {Entry} from "./associated-impl-syntax";
import type {Notes} from "./enum-lookup";
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {need} from "./traversal-model";

// Arithmetic on the mask is limited to non-negative u128 bit masks.
// Each shift count is an enum discriminant checked against the width below.
export function mask(t:Row,set:string):string {
  for(const op of ["=","==","!=","|","&"]) {
    const i=top(t,op);
    if(i===t.length) continue;
    const lhs=mask(t.slice(0,i),set),rhs=mask(t.slice(i+1),set);
    if(op==="==" || op==="!=")
      return (t.slice(0,i).some(s=>s==="&" || s==="|")?"("+lhs+")":lhs)+" "+op+"= "+rhs;
    return lhs+" "+op+" "+rhs;
  }
  if(t.join("")==="self.0") return "self._0";
  if(t.length===1 && /^\d+$/.test(t[0])) return t[0]+"n";
  if(t[0]===set && t[1]==="(" && groupEnd(t,1)===t.length)
    return "new "+set+"("+mask(t.slice(2,-1),set)+")";
  need(t.length===8 && t[0]==="(" && /^\d+u128$/.test(t[1]) && t.slice(2,4).join("")==="<<" &&
    t.slice(5).join("")==="asu32)","unsupported mask expression");
  return "("+t[1].slice(0,-4)+"n << BigInt("+t[4]+"))";
}

function methods(row:Row,set:string,it:string,kind:string,notes:Notes,start:number){
  const lines:Row=[];
  need(shape(row.slice(0,3),`impl ${set} {`),"expected mask methods");
  for(let i=3;i<row.length-1;){
    const end=itemEnd(row,i+4),source=row.slice(i,end),brace=source.indexOf("{");
    need(end>i&&brace>0&&source.at(-1)==="}","invalid set method");
    const head=source.slice(0,brace),body=source.slice(brace+1,-1);
    const factory=shape(head,`pub(super) const fn @id()->${set}`);
    const snapshot=shape(head,`pub(super) fn @id(&self)->${it}`);
    const arg=`,@arg:${kind}`,read="pub(super) fn @id(&self",write="pub(super) fn @id(&mut self";
    const check=shape(head,read+")->bool")??shape(head,read+arg+")->bool");
    const update=shape(head,write+")")??shape(head,write+arg+")");
    const m=factory??snapshot??check??update;
    need(m,"invalid bitset signature");
    if(factory)need(shape(body,`${set}(0)`),"unsupported set constructor");
    if(snapshot)need(shape(body,`${it}(*self)`),"expected by-value set copy");
    if(check)need(shape(body,m.arg?"self.0 & (1u128 << @arg as u32) != 0":"self.0 == 0",{...m}),"set predicate");
    if(update)need(shape(body,m.arg?"self.0 = self.0 | (1u128 << @arg as u32)":"self.0 = 0",{...m}),"set update");
    const value=snapshot?`new ${it}(new ${set}(self._0))`:mask(body,set);
    const result=factory?set:snapshot?it:check?"boolean":"";
    lines.push(...notes(start+end),`    public ${factory?"static ":""}${memberName(m.id)}(${m.arg?typeName(m.arg)+": "+kind:""})${result?": "+result:""} {`,
      ...factory?[]:["        const self = this;"],"        "+(result?"return ":"")+value+";","    }");
    i=end;
  }
  return lines;
}

// The iterator owns a copy of the mask. It clears each bit before the
// potentially panicking conversion, exactly once per successful bit scan.
export function enumMask(kind:string,storage:Entry,impl:Entry,cursor:Entry,iterator:Entry,notes:Notes){
  const s=shape(storage.d.row,"#[derive(Clone,Copy)] pub(super) struct @id(u128);");
  need(s,"expected copyable u128 mask");
  const set=typeName(s.id),c=shape(cursor.d.row,`pub(super) struct @id(${set});`);
  need(c,"expected a snapshot iterator");
  const it=typeName(c.id),scan=shape(iterator.d.row,`impl Iterator for ${it} {
    type Item = ${kind};
    fn next(&mut self)->Option<${kind}> {
      let @bits:u32 = (size_of_val(&self.0.0)*8) as u32;
      assert_eq!(@bits,128);
      let @z = self.0.0.trailing_zeros();
      if @z == @bits {None} else {self.0.0 &= !(1 << @z); Some(${kind}::from_u32(@z))}
    }
  }`);
  need(scan&&scan.bits!==scan.z,"unverified scan order");
  const bits=typeName(scan.bits),z=typeName(scan.z);
  return [...notes(impl.at),`export class ${set} {
    constructor(public _0: u128) {}`,
    ...methods(impl.d.row,set,it,kind,notes,impl.at),"}",...notes(iterator.at),
    `export class ${it} {
    constructor(private _0: ${set}) {}
    next(): Option<${kind}> {
        const self = this;
        const ${bits} = u128.bytes * 8;
        assert_eq(${bits}, 128);
        const ${z} = u128.trailing_zeros(self._0._0);
        if (${z} === ${bits}) return None;
        self._0._0 &= ~(1n << BigInt(${z}));`,...notes(Infinity),
    `        return Some(from_u32(${z}));
    }
}`].join("\n");
}
