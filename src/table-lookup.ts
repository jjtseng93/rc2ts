// Translate a checked pair of forward/reverse indexes with a typed,
// macro-generated lookup table and ordered static slices. No per-path
// registration. A getter closes over its slot once, never its receiver.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {parts,type Row} from "./item-syntax";
import {numericEnum} from "./unit-enum";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {tableEnum} from "./table-enum";
import {requirement,tableValues,validateInputs} from "./table-values";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Notes=(end:number)=>Row;
function collection(records:Entry,impl:Entry,storage:string,kind:string){
  need(shape(records.d.row,`#[derive(StableHash,Debug)]
    pub struct ${storage} {
      items:[Option<DefId>;std::mem::variant_count::<${kind}>()],
      reverse_items:FxIndexMap<DefId,${kind}>,
      pub missing:Vec<${kind}>,
    }`),"unverified table storage");
  const methods=impl.d.row.slice(),at=methods.findIndex(t=>t.startsWith('"'));
  need(at>=0,"missing duplicate diagnostic");
  const message=stringToken(methods[at]);
  methods[at]="diagnostic";
  need(shape(methods,`impl ${storage}{
    pub fn new()->Self{
      Self{items:[None;std::mem::variant_count::<${kind}>()],reverse_items:FxIndexMap::default(),missing:Vec::new(),}
    }
    pub fn get(&self,@id:${kind})->Option<DefId>{self.items[@id as usize]}
    pub fn set(&mut self,item:${kind},@def:DefId){
      self.items[item as usize]=Some(@def);
      let preexisting=self.reverse_items.insert(@def,item);
      if let Some(preexisting)=preexisting{panic!(diagnostic);}
    }
    pub fn from_def_id(&self,@d:DefId)->Option<${kind}>{self.reverse_items.get(&@d).copied()}
    pub fn iter(&self)->impl Iterator<Item=(${kind},DefId)>{
      self.items.iter().enumerate().filter_map(|(@i,@v)|@v.map(|@v|(${kind}::from_u32(@i as u32).unwrap(),@v)))
    }
    pub fn trim_missing(&mut self){self.missing.retain(|&@key|self.items[@key as usize].is_none());}
  }`),"unverified reverse lookup operations");
  need(message!==undefined,"expected a format string");
  const pieces=message.split(/(\{(?:item|preexisting):\?\})/);
  return pieces.map((s,i)=>{
    if(i%2)return kind+".variant_name("+s.slice(1,-3)+")";
    need(!/[{}]/.test(s),"invalid variant diagnostic");
    return JSON.stringify(s);
  }).join(" + ");
}

function arrays(entries:Entry[],known:Set<string>,notes:Notes,kind:string,storage:string,bound:string,macro:string){
  const ids=new Set(["Symbol","DefId","Target","MethodKind",
    "AssocCtxt","K","kw","sym","get","at","lookup","targets","requirements","variants","symbols","StableHash","BlobDecodable","Encodable","PrintAttribute",
    "identity","ItemIter","Getters","Option","Object","Map","Error","RangeError","BigInt","Array","structuredClone"]);
  for(const name of [kind,storage,bound,macro]){
    need(!ids.has(name),"conflicting lookup type "+name);
    ids.add(name);
  }
  const output:Row=[];
  for(const {d,at} of entries){
    const p=new MethodSyntax(d.row);
    p.need("pub","static");
    const name=typeName(p.take());
    need(!ids.has(name),"conflicting table slice");ids.add(name);
    p.need(":","&","'","static","[",kind,"]","=","&");
    const rows=parts(p.group("["),true);
    p.need(";");p.done();
    output.push(...notes(at+1),"export const "+name+": readonly "+kind+"[] = [");
    let index=at+14;
    for(const row of rows){
      need(shape(row,"@kind::@id",{kind})&&known.has(row[2]),"unknown static member");
      output.push(...notes(index+1),"    "+kind+"."+row[2]+",");
      index+=4;
    }
    output.push("];","");
  }
  if(output.length)output.pop();
  return output;
}

export function tableLookup(tokens:Row,resolve:ResolveUse,compat:string){
  if(!resolve.recordIndex||!tokens.includes("variant_count")||!tokens.includes("macro_rules")||
    !tokens.includes("reverse_items")||!tokens.includes("from_u32"))return;
  const plan=implementationItems(tokens,["struct","impl","macro_rules","!","enum","static"]);
  if(!plan)return;
  const {notes,items,groups}=plan,[records,impl,definition,call,arity,...statics]=items;
  need(records?.kind==="struct"&&impl?.kind==="impl"&&definition?.kind==="macro_rules"&&call&&arity?.kind==="enum"&&
    statics.every(e=>e.kind==="static"),"unexpected table declarations");
  const storage=typeName(records.d.row[records.d.start+1]),bound=typeName(arity.d.row[arity.d.start+1]),macro=typeName(call.kind);
  need(shape(arity.d.row,"pub enum @bound{None,Minimum(usize),Exact(usize),}",{bound}),"unsupported arity enum");
  const ctx=resolve.recordIndex(),scope=ctx.scope;
  const {kind,rows}=tableEnum(scope,storage,bound,definition,call);
  const diagnostic=collection(records,impl,storage,kind);
  const {imports,index,krate}=validateInputs(scope,groups,resolve);
  const target=tableValues(ctx,kind);
  const header=notes(records.at+1),storageNotes=notes(impl.at+1),methods=notes(definition.at+1),macroNotes=notes(call.at+1);
  const table:Row=[],keys=new Set<string>(),names=new Set<string>();
  for(const row of rows){
    const {variant,ns,key,method,offset}=row;
    const name=scope.find([ns,key])?.symbolValue;
    need((ns==="kw"||ns==="sym")&&name!==undefined&&!keys.has(name),"unknown or duplicate symbol "+key);
    keys.add(name);names.add(variant);
    table.push(...notes(offset+1),variant+": "+ns+"(K."+variant+", "+JSON.stringify(name)+"),  "+
      method+": get("+target.render(row.target)+", "+requirement(row,bound)+"),");
  }
  const arityNotes=notes(arity.at+arity.d.row.length);
  const tail=arrays(statics,names,notes,kind,storage,bound,macro);
  const nominal=numericEnum(kind,rows.flatMap(row=>[row.variant,","]),scope.id+"::"+kind);
  const spec=ctx.provide(scope,kind,nominal.ts),targetImport=target.publish();
  return [...header,...imports,'import { type Symbol } from '+JSON.stringify(compat)+';',targetImport,
    'import { '+kind+' as K } from '+JSON.stringify(spec)+';',`
export type ${kind} = K;
type Option<T> = T | null;
export type DefId = { readonly index: number, readonly krate: number };

function identity(def_id: DefId) {
    const { krate, index } = def_id;
    if ((krate >>> 0) !== krate || krate > ${krate} || (index >>> 0) !== index || index > ${index}) throw RangeError();
    return (BigInt(krate) << 32n) | BigInt(index);
}
function at(values: Option<DefId>[], index: number) {
    const i = index >>> 0;
    if (i !== index || i >= values.length) throw RangeError("invalid variant");
    return values[i];
}
`,...storageNotes,`// #[derive(StableHash, Debug)]
export class ${storage} {
    private items = Array<Option<DefId>>(symbols.length).fill(null);
    private reverse_items = new Map<bigint, ${kind}>();
    missing: ${kind}[] = [];
    private constructor() { Object.assign(this, ${macro}); }
${indent(methods.join("\n"))}
    static new() { return new ${storage}(); }
    get(item: ${kind}): Option<DefId> {
        const id = at(this.items, item);
        return id === null ? null : { index: id.index, krate: id.krate };
    }
    set(item: ${kind}, def_id: DefId) {
        const key = identity(def_id), items = this.items;
        const i = item >>> 0;
        if (i !== item || i >= items.length) throw RangeError();
        items.fill({ index: def_id.index, krate: def_id.krate }, i, i+1);
        const preexisting = this.reverse_items.get(key);
        this.reverse_items.set(key, item);
        if (preexisting !== undefined) {
            throw Error(${diagnostic});
        }
    }
    from_def_id(def_id: DefId) { return this.reverse_items.get(identity(def_id)) ?? null; }
    iter() { return new ItemIter(this); }
    trim_missing() {
        const missing = this.missing;
        let keep = 0;
        for (let i = 0; i < missing.length; i++) {
            const item = missing[i];
            if (at(this.items, item) === null) {
                if (keep !== i) missing.copyWithin(keep, i, i+1);
                keep++;
            }
        }
        missing.splice(keep);
    }
}
class ItemIter {
    private i = 0;
    constructor(private owner: ${storage}) {}
    next(): Option<[${kind}, DefId]> {
        while (this.i < symbols.length) {
            const i = this.i++;
            const id = this.owner.get(i);
            if (id !== null) return [i, id];
        }
        return null;
    }
}
`,...arityNotes,`export type ${bound} = 0 | { Minimum: number } | { Exact: number };
export const ${bound} = {
    None: 0 as const,
    Minimum: (Minimum: number) => ({ Minimum }),
    Exact: (Exact: number) => ({ Exact }),
};
const symbols: Symbol[] = [], lookup = new Map<Symbol, ${kind}>();
const targets: Target[] = [], requirements: ${bound}[] = [];
function sym<Id extends K>(id: Id, name: Symbol) {
    if (id !== symbols.length) throw Error("inconsistent discriminant");
    symbols.push(name);
    lookup.set(name, id);
    return id;
}
const kw = sym;
function get(target: Target, generics: ${bound}) {
    const item = targets.length;
    targets.push(target);
    requirements.push(generics);
    return function(this: ${storage}) { return this.get(item); };
}
type Getters = {
    [Key in keyof typeof ${macro} as
        typeof ${macro}[Key] extends () => Option<DefId> ? Key : never]: typeof ${macro}[Key]
};
export interface ${storage} extends Getters {}
`,...macroNotes,`const ${macro} = {
${indent(table.join("\n"))}
    from_u32(u: number): Option<${kind}> { return (u >>> 0) === u && u < symbols.length ? u : null; },
    name(self: ${kind}): Symbol {
        const i = self >>> 0;
        if (i !== self || i >= symbols.length) throw RangeError();
        return symbols[i];
    },
    from_name(name: Symbol): Option<${kind}> { return lookup.get(name) ?? null; },
    variant_name(self: ${kind}): string {
        const i = self >>> 0;
        if (i !== self || i >= variants.length) throw RangeError();
        return variants[i];
    },
    target(self: ${kind}): Target {
        const i = self >>> 0;
        if (i !== self || i >= targets.length) throw RangeError();
        return structuredClone(targets[i]);
    },
    required_generics(self: ${kind}): ${bound} {
        const i = self >>> 0;
        if (i !== self || i >= requirements.length) throw RangeError();
        return structuredClone(requirements[i]);
    },
    should_render(self: ${kind}): boolean { return true; },
    print_attribute(self: ${kind}, p: { word(text: string): void }) { p.word(${kind}.variant_name(self)); },
} as const;
export const ${kind}: Omit<typeof ${macro}, keyof Getters> = ${macro};
const variants = Object.keys(${macro}).slice(0, symbols.length * 2).filter((_, i) => i % 2 === 0);
`,...tail,...notes(Infinity),""].join("\n");
}
